/**
 * Stands in for the `gh` of `approve.ts`, from a state file: the calls the command makes and no other, so an argument it
 * should not pass is refused. `mode` says what goes wrong.
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, readFileSync } from 'node:fs'
import { readState, updateState } from '../../../work/tests/fixtures/ghstate.ts'

const file = process.env.GH_STATE!
const args = process.argv.slice(2)
const state = readState(file)
appendFileSync(`${file}.calls`, `${JSON.stringify(args)}\n`)

const fail = (why: string): never => { process.stderr.write(`${why}\n`); process.exit(1) }
const answer = (value: unknown): never => { process.stdout.write(JSON.stringify(value)); process.exit(0) }
const is = (...expected: (string | RegExp)[]) => args.length === expected.length && expected.every((one, at) => typeof one === 'string' ? args[at] === one : one.test(args[at]!))
const { pull } = state
// GitHub does not tell the cases of a name apart: the call is read with the case it was written in.
const all = args.join(' ')
const at = all.toLowerCase().indexOf(state.repository.toLowerCase())
const repository = at < 0 ? state.repository : all.slice(at, at + state.repository.length)
const number = String(pull.number)

const step = is('pr', 'view', number, '--repo', repository, '--json', 'number,title,url,state,isDraft,baseRefName,headRefOid,mergeCommit') ? 'view'
  : is('api', '--method', 'GET', `repos/${repository}/commits/heads/dev/check-runs?check_name=check&filter=all&per_page=100`) ? 'checks'
  : is('api', '--method', 'GET', `repos/${repository}/commits?sha=dev&per_page=20`, '--jq', '[.[].sha]') ? 'commits'
  : is('api', '--method', 'GET', new RegExp(`^repos/${repository}/commits/[0-9]{40}/check-runs\\?check_name=check&filter=all&per_page=100$`)) ? 'before'
  : is('pr', 'view', number, '--repo', repository, '--json', 'comments', '--jq', `[.comments[] | select(.viewerDidAuthor and (.body | contains("${state.approved}"))) | .body]`) ? 'own'
  : is('pr', 'ready', number, '--repo', repository) ? 'ready'
  : is('pr', 'ready', number, '--repo', repository, '--undo') ? 'undo'
  : is('pr', 'merge', number, '--repo', repository, '--squash', '--match-head-commit', /^[0-9a-f]{40}$/) ? 'merge'
  : is('pr', 'comment', number, '--repo', repository, '--body-file', '-') ? 'comment'
  : is('api', '--method', 'GET', new RegExp(`^repos/${repository}/issues/${number}/comments\\?per_page=100&since=[0-9TZ:.-]+$`)) ? 'comments'
  : fail(`unexpected gh ${args.join(' ')}`)

if (process.env.GH_PROMPT_DISABLED !== '1') fail('gh would ask a question')
if (state.hang === step) {
  // It leaves a process of its own, which holds its pipes.
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 600000)'], { stdio: 'inherit' })
  appendFileSync(`${file}.pids`, `${process.pid}\n${child.pid}\n`)
  await new Promise(done => setTimeout(done, 600_000))
}
if (state.fail === step) {
  // What someone else did while the call failed.
  if (state.onFail) updateState(file, now => { Object.assign(now.pull, now.onFail) })
  fail(state.error ?? `could not ${step}`)
}
// It is ended by a signal from outside, with nothing said.
if (state.dies === step) process.kill(process.pid, 'SIGKILL')

if (step === 'view') {
  if ((state.fail === 'view-after-merge' || state.unread) && pull.state === 'MERGED') {
    appendFileSync(`${file}.unread`, `${Date.now()}\n`)
    updateState(file, now => { if (now.unread) now.unread-- })
    fail('could not reach github.com')
  }
  answer(pull)
}
if (step === 'checks') {
  // What someone else did while the runs were read.
  updateState(file, now => { Object.assign(now.pull, now.onChecks) })
  answer({ total_count: state.checks.length, check_runs: state.checks })
}
// The commits of `dev`, the newest first: `older` has the runs of each one before it.
const older: object[][] = state.older ?? []
if (step === 'commits') answer([...Array(older.length + 1).keys()].slice(0, 20).map((n) => String(n).padStart(40, '0')))
if (step === 'before') {
  const check_runs = older[Number(/commits\/(\d+)/.exec(args.at(-1)!)![1]) - 1]
  answer({ total_count: check_runs!.length, check_runs })
}
if (step === 'own') answer(state.comments)
if (step === 'comments') {
  // Only those of since that time, as GitHub does. One that a test put there has no time, and is always given.
  const since = Date.parse(args.at(-1)!.split('since=')[1]!)
  answer(state.comments.flatMap((body: string, n: number) => ((state.commented?.[n] ?? Infinity) >= since ? [{ body }] : [])))
}
if (step === 'ready') {
  // As `gh` does: it succeeds, changes nothing and says so.
  if (!pull.isDraft) process.stderr.write(`! Pull request ${repository}#${number} is already "ready for review"\n`)
  updateState(file, now => { now.pull.isDraft = false; Object.assign(now.pull, now.onReady) })
}
if (step === 'undo') {
  // Whether the lock of the merges is held now: Linux lists an abstract socket with an `@` before its name.
  const lock = `@system-approve:${createHash('sha256').update(state.repository.toLowerCase()).digest('hex')}`
  updateState(file, now => { now.locked = readFileSync('/proc/net/unix', 'utf8').includes(lock) })
  if (pull.state !== 'OPEN') fail(`Pull request ${repository}#${number} is closed`)
  updateState(file, now => { now.pull.isDraft = true })
}
if (step === 'merge') {
  // What someone else did just before the call arrived.
  updateState(file, now => { Object.assign(now.pull, now.onMerge) })
  updateState(file, now => {
    if (now.pull.state !== 'OPEN') fail('Pull request is not mergeable: it is closed')
    if (now.pull.isDraft) fail('Pull request is still a draft')
    if (now.pull.headRefOid !== args.at(-1)) fail('Head branch was modified. Review and try the merge again.')
    if (!now.queued) now.pull.state = 'MERGED'
  })
}
if (step === 'comment') {
  const body = readFileSync(0, 'utf8')
  // What someone else did right after the comment arrived.
  updateState(file, now => { (now.commented ??= [])[now.comments.push(body) - 1] = Date.now(); Object.assign(now.pull, now.onComment) })
}
// The change was made, and the reply is lost.
if (state.lost === step) fail('the answer was lost')
