/** The stand-in `gh api` of the gate: the reads the command makes, from a state and a bare repository. It refuses a write, as a test of a reader must. */
import { execFileSync } from 'node:child_process'
import { symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { answerCalls, writeGh } from '../../../reports/tests/support/calls.ts'
import { tipOf } from '../../../reports/tests/support/remote.ts'

interface Said {
  out?: string
  err?: string
  status: number
}

/** What `gh` says to one call and ends with. It throws at a call that no reader makes. */
export function gh(args: string[], input: () => string, state: any): Said {
  if (args[0] !== 'api' || args[1] !== '--method') throw new Error(`unexpected gh ${args.join(' ')}`)
  const [method, address] = [args[2]!, args[3]!]
  const answer = (value: unknown): Said => ({ out: JSON.stringify(value), status: 0 })
  const fail = (err: string): Said => ({ err, status: 1 })
  const missing = () => fail('gh: \u001b[31mNot Found (HTTP 404)\n')
  const allowed = args.includes('--allow-escape-sequences')
  if (allowed && !state.allows) return fail('unknown flag: --allow-escape-sequences\n')
  if (method === 'POST' && address === 'graphql') {
    const { query, variables } = JSON.parse(input())
    if (!/^\s*query\b/.test(query)) throw new Error('not a query')
    const from = Number(variables.after ?? 0)
    const nodes = state.threads.slice(from, from + 100)
    return answer({
      data: {
        repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: from + 100 < state.threads.length, endCursor: String(from + 100) }, nodes } } },
      },
    })
  }
  if (method !== 'GET') return fail(`gh: the stand-in writes nothing: ${method} ${address}\n`)
  const [path, query = ''] = address.split('?')
  /** One page of 100, as GitHub cuts a list. */
  const page = <T>(all: T[]): T[] => {
    const at = Number(new URLSearchParams(query).get('page') ?? 1)
    return all.slice((at - 1) * 100, at * 100)
  }
  if (state.refuses && address.includes(state.refuses)) return fail('gh: Bad Gateway (HTTP 502)\n')
  const under = `repos/${state.repository}/`
  if (!path!.startsWith(under)) return missing()
  const rest = path!.slice(under.length)
  if (rest === `pulls/${state.pull.number}`) return answer(state.pull)
  // As GitHub does, it lists the open ones unless the query says otherwise, and pull requests among the issues.
  if (rest === 'issues') {
    const asked = new URLSearchParams(query)
    const [wanted, label] = [asked.get('state') ?? 'open', asked.get('labels')]
    const some = state.issues.filter((one: any) => (wanted === 'all' || one.state === wanted) && (!label || one.labels.includes(label)))
    return answer(
      page<any>(some).map(({ number, state, labels, merged_at, html_url }) => ({
        number,
        state,
        labels: labels.map((name: string) => ({ name })),
        ...(html_url ? { pull_request: { html_url, merged_at } } : {}),
      })),
    )
  }
  const [, other, list] = /^pulls\/(\d+)(\/files)?$/.exec(rest) ?? []
  const pull = other && state.issues.find((one: any) => one.html_url && one.number === Number(other))
  if (pull) {
    const { files, labels, ...rest } = pull
    if (list) return answer(page(files))
    return answer({ changed_files: files.length, ...rest, labels: labels.map((name: string) => ({ name })) })
  }
  if (rest === 'git/ref/heads/dev') return answer({ object: { sha: state.dev ?? tipOf(state.remote, 'dev') } })
  if (rest === `commits/${state.pull.head.sha}/check-runs`) return answer({ total_count: state.checks.length, check_runs: page(state.checks) })
  if (rest === `commits/${state.pull.head.sha}/status`) return answer({ total_count: state.statuses.length, statuses: page(state.statuses) })
  // The log of a job is plain text, and the ID of a job is that of its check run.
  const job = /^actions\/jobs\/(\d+)\/logs$/.exec(rest)?.[1]
  if (!job || !(job in state.logs)) return missing()
  if (state.logs[job].includes('\u001b') && !allowed)
    return fail('the response contains terminal escape sequences; pass --allow-escape-sequences to output it anyway\n')
  return { out: state.logs[job], status: 0 }
}

/** What a `PATH` of `bin` alone has beside `gh`: what the command and that `gh` start. Looked for once, and not by the program. */
let programs: (readonly [string, string])[] | undefined
const found = () =>
  (programs ??= ['git', 'mkfifo', 'cat', 'rm'].map(
    (name) => [name, execFileSync('/bin/sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).trim()] as const,
  ))

/**
 * Makes `bin` a whole `PATH`, so that no run reaches the real `gh`, also one that goes on after `bin` is gone. Its `gh` hands
 * each call over to this process, so a call starts no Node program. While this process is held, no call is answered. A
 * call may change nothing of `state`; the test may, between two runs.
 */
export function standIn(bin: string, state: object) {
  for (const [name, path] of found()) symlinkSync(path, join(bin, name))
  const calls = join(bin, 'calls')
  writeGh(join(bin, 'gh'), calls)
  const made: string[] = []
  const heard = answerCalls(calls, ({ args, input }) => {
    // Written down before it is judged, so that one that is refused is known too.
    made.push(args.join(' '))
    return gh(args, input, state)
  })
  return { /** Every call, each with its arguments. */ made, close: () => heard.destroy() }
}
