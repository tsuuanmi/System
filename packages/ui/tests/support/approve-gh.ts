/**
 * Stands in for the `gh` of `approve.ts`, from a state file: the calls the command makes and no other, so an argument it
 * should not pass is refused. The state says what goes wrong. It is a program, and `approve-stand-ins.ts` answers from it
 * in the process of the test.
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, readFileSync } from 'node:fs'
import { readState, updateState } from '../../../work/tests/fixtures/ghstate.ts'

export interface Answer {
  status: number
  out: string
  err: string
}
const fail = (why: string): Answer => ({ status: 1, out: '', err: `${why}\n` })
const answer = (value: unknown): Answer => ({ status: 0, out: JSON.stringify(value), err: '' })

const log = (file: string, args: string[]) => appendFileSync(`${file}.calls`, `${JSON.stringify(args)}\n`)

/** The answer to one call, or `hang` or `dies` where the state wants what only a process shows: that one is not logged yet. */
export function answered(file: string, args: string[], input: () => string, prompts: string | undefined): Answer | 'hang' | 'dies' {
  const state = readState(file)
  const is = (...expected: (string | RegExp)[]) =>
    args.length === expected.length && expected.every((one, at) => (typeof one === 'string' ? args[at] === one : one.test(args[at]!)))
  const { pull } = state
  // GitHub does not tell the cases of a name apart: the call is read with the case it was written in.
  const all = args.join(' ')
  const at = all.toLowerCase().indexOf(state.repository.toLowerCase())
  const repository = at < 0 ? state.repository : all.slice(at, at + state.repository.length)
  const number = String(pull.number)

  const step = is('pr', 'view', number, '--repo', repository, '--json', 'number,title,url,state,isDraft,baseRefName,headRefOid,mergeCommit')
    ? 'view'
    : is('api', '--method', 'GET', `repos/${repository}/commits/heads/dev/check-runs?check_name=check&filter=all&per_page=100`)
      ? 'checks'
      : is('api', '--method', 'GET', `repos/${repository}/commits?sha=dev&per_page=20`, '--jq', '[.[].sha]')
        ? 'commits'
        : is('api', '--method', 'GET', new RegExp(`^repos/${repository}/commits/[0-9]{40}/check-runs\\?check_name=check&filter=all&per_page=100$`))
          ? 'before'
          : is(
                'pr',
                'view',
                number,
                '--repo',
                repository,
                '--json',
                'comments',
                '--jq',
                `[.comments[] | select(.viewerDidAuthor and (.body | contains("${state.approved}"))) | .body]`,
              )
            ? 'own'
            : is('pr', 'ready', number, '--repo', repository)
              ? 'ready'
              : is('pr', 'ready', number, '--repo', repository, '--undo')
                ? 'undo'
                : is('pr', 'merge', number, '--repo', repository, '--squash', '--match-head-commit', /^[0-9a-f]{40}$/)
                  ? 'merge'
                  : is('pr', 'comment', number, '--repo', repository, '--body-file', '-')
                    ? 'comment'
                    : is('api', '--method', 'GET', new RegExp(`^repos/${repository}/issues/${number}/comments\\?per_page=100&since=[0-9TZ:.-]+$`))
                      ? 'comments'
                      : undefined
  if (step && prompts === '1') for (const how of ['hang', 'dies'] as const) if (state[how] === step) return how
  log(file, args)
  if (!step) return fail(`unexpected gh ${all}`)
  if (prompts !== '1') return fail('gh would ask a question')
  if (state.fail === step) {
    // What someone else did while the call failed.
    if (state.onFail)
      updateState(file, (now) => {
        Object.assign(now.pull, now.onFail)
      })
    return fail(state.error ?? `could not ${step}`)
  }

  if (step === 'view') {
    if ((state.fail === 'view-after-merge' || state.unread) && pull.state === 'MERGED') {
      appendFileSync(`${file}.unread`, `${Date.now()}\n`)
      updateState(file, (now) => {
        if (now.unread) now.unread--
      })
      return fail('could not reach github.com')
    }
    return answer(pull)
  }
  if (step === 'checks') {
    // What someone else did while the runs were read.
    updateState(file, (now) => {
      Object.assign(now.pull, now.onChecks)
    })
    return answer({ total_count: state.checks.length, check_runs: state.checks })
  }
  // The commits of `dev`, the newest first: `older` has the runs of each one before it.
  const older: object[][] = state.older ?? []
  if (step === 'commits') return answer([...Array(older.length + 1).keys()].slice(0, 20).map((n) => String(n).padStart(40, '0')))
  if (step === 'before') {
    const check_runs = older[Number(/commits\/(\d+)/.exec(args.at(-1)!)![1]) - 1]
    return answer({ total_count: check_runs!.length, check_runs })
  }
  if (step === 'own') return answer(state.comments)
  if (step === 'comments') {
    // Only those of since that time, as GitHub does. One that a test put there has no time, and is always given.
    const since = Date.parse(args.at(-1)!.split('since=')[1]!)
    return answer(state.comments.flatMap((body: string, n: number) => ((state.commented?.[n] ?? Infinity) >= since ? [{ body }] : [])))
  }
  let note = ''
  if (step === 'ready') {
    // As `gh` does: it succeeds, changes nothing and says so.
    if (!pull.isDraft) note = `! Pull request ${repository}#${number} is already "ready for review"\n`
    updateState(file, (now) => {
      now.pull.isDraft = false
      Object.assign(now.pull, now.onReady)
    })
  }
  if (step === 'undo') {
    // Whether the lock of the merges is held now: Linux lists an abstract socket with an `@` before its name.
    const lock = `@system-approve:${createHash('sha256').update(state.repository.toLowerCase()).digest('hex')}`
    updateState(file, (now) => {
      now.locked = readFileSync('/proc/net/unix', 'utf8').includes(lock)
    })
    if (pull.state !== 'OPEN') return fail(`Pull request ${repository}#${number} is closed`)
    updateState(file, (now) => {
      now.pull.isDraft = true
    })
  }
  if (step === 'merge') {
    // What someone else did just before the call arrived.
    updateState(file, (now) => {
      Object.assign(now.pull, now.onMerge)
    })
    const now = readState(file)
    if (now.pull.state !== 'OPEN') return fail('Pull request is not mergeable: it is closed')
    if (now.pull.isDraft) return fail('Pull request is still a draft')
    if (now.pull.headRefOid !== args.at(-1)) return fail('Head branch was modified. Review and try the merge again.')
    if (!now.queued)
      updateState(file, (later) => {
        later.pull.state = 'MERGED'
      })
  }
  if (step === 'comment') {
    const body = input()
    // What someone else did right after the comment arrived.
    updateState(file, (now) => {
      ;(now.commented ??= [])[now.comments.push(body) - 1] = Date.now()
      Object.assign(now.pull, now.onComment)
    })
  }
  // The change was made, and the reply is lost.
  if (state.lost === step) return fail(`${note}the answer was lost`)
  return { status: 0, out: '', err: note }
}

if (import.meta.main) {
  const file = process.env.GH_STATE!
  const args = process.argv.slice(2)
  const found = answered(file, args, () => readFileSync(0, 'utf8'), process.env.GH_PROMPT_DISABLED)
  if (typeof found === 'string') log(file, args)
  if (found === 'hang') {
    // It leaves a process of its own, which holds its pipes.
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 600000)'], { stdio: 'inherit' })
    appendFileSync(`${file}.pids`, `${process.pid}\n${child.pid}\n`)
    await new Promise((done) => setTimeout(done, 600_000))
  } else if (found === 'dies') {
    // It is ended by a signal from outside, with nothing said.
    process.kill(process.pid, 'SIGKILL')
  } else {
    process.stderr.write(found.err)
    process.stdout.write(found.out)
    process.exitCode = found.status
  }
}
