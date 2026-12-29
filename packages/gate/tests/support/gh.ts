/** The stand-in `gh api` of the gate: the reads the command makes, from a state and a bare repository. It refuses a write, as a test of a reader must. */
import { execFileSync } from 'node:child_process'
import { closeSync, constants, mkdirSync, openSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { Socket } from 'node:net'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { tipOf } from '../../../reports/tests/support/remote.ts'

interface Answer {
  out?: string
  err?: string
  status: number
}

/** What `gh` says to one call and ends with. It throws at a call that no reader makes. */
export function gh(args: string[], input: () => string, state: any): Answer {
  if (args[0] !== 'api' || args[1] !== '--method') throw new Error(`unexpected gh ${args.join(' ')}`)
  const [method, address] = [args[2]!, args[3]!]
  const answer = (value: unknown): Answer => ({ out: JSON.stringify(value), status: 0 })
  const fail = (err: string): Answer => ({ err, status: 1 })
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
  const under = `repos/${state.repository}/`
  if (!path!.startsWith(under)) return missing()
  const rest = path!.slice(under.length)
  if (rest === `pulls/${state.pull.number}`) return answer(state.pull)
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
  mkdirSync(calls)
  execFileSync('mkfifo', [join(calls, 'new')])
  // The files of a call are named by its process, whose ID an earlier call may have had. Its pipe comes first, held open for both ends, so that no answer comes before its reader.
  writeFileSync(
    join(bin, 'gh'),
    `#!/bin/sh
call='${calls}'/$$
rm -f "$call" && mkfifo "$call" && exec 3<>"$call" || exit 1
printf '%s\\0' "$@" > "$call.args"
case " $* " in *' --input '*) cat > "$call.in";; esac
echo "$$" > '${calls}/new'
read -r status <&3
cat "$call.out"
cat "$call.err" >&2
exit "$status"
`,
    { mode: 0o755 },
  )
  const made: string[] = []
  // Open for both ends, so that it does not end between two calls.
  const heard = new Socket({ fd: openSync(join(calls, 'new'), constants.O_RDWR | constants.O_NONBLOCK), readable: true, writable: false })
  createInterface({ input: heard }).on('line', (pid) => {
    const call = join(calls, pid)
    let answer: Answer
    try {
      const args = readFileSync(`${call}.args`, 'utf8').split('\0').slice(0, -1)
      // Written down before it is judged, so that one that is refused is known too.
      made.push(args.join(' '))
      answer = gh(args, () => readFileSync(`${call}.in`, 'utf8'), state)
    } catch (error) {
      answer = { err: `${(error as Error).stack}\n`, status: 1 }
    }
    writeFileSync(`${call}.out`, answer.out ?? '')
    writeFileSync(`${call}.err`, answer.err ?? '')
    try {
      const reply = openSync(call, constants.O_WRONLY | constants.O_NONBLOCK)
      writeFileSync(reply, `${answer.status}\n`)
      closeSync(reply)
    } catch (error) {
      // The command ended this call: nobody reads.
      if ((error as NodeJS.ErrnoException).code !== 'ENXIO') throw error
    }
  })
  return { /** Every call, each with its arguments. */ made, close: () => heard.destroy() }
}
