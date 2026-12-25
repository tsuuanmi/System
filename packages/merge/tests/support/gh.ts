/** Stands in for `gh`, from a state file of many pull requests: the calls the command makes and no other. */
import { appendFileSync, readFileSync } from 'node:fs'
import { readState, updateState } from '../../../work/tests/fixtures/ghstate.ts'

const file = process.env.GH_STATE!
const args = process.argv.slice(2)
const state = readState(file)
appendFileSync(`${file}.calls`, `${JSON.stringify(args)}\n`)

const fail = (why: string): never => { process.stderr.write(`${why}\n`); process.exit(1) }
/** A long answer is cut when the process exits before all of it is taken. */
const answer = (value: unknown): Promise<never> => new Promise(() => process.stdout.write(JSON.stringify(value), () => process.exit(0)))
const repository: string = state.repository
const calls: [string, RegExp][] = [
  ['list', RegExp(`^pr list --repo ${repository} --state open --limit 1000 --json number,isDraft,baseRefName,headRefName,headRefOid,isCrossRepository$`)],
  ['view', RegExp(`^pr view (\\d+) --repo ${repository} --json number,title,url,state,isDraft,baseRefName,headRefOid,mergeCommit$`)],
  ['comments', RegExp(`^pr view (\\d+) --repo ${repository} --json comments --jq \\[\\.comments\\[\\] \\| select\\(\\.body \\| startswith\\((".*")\\) and contains\\((".*")\\)\\) \\| {viewerDidAuthor, authorAssociation}\\] \\| unique$`)],
  ['dev', RegExp(`^api --method GET repos/${repository}/commits/heads/dev/check-runs\\?check_name=check&filter=all&per_page=100$`)],
  ['checks', RegExp(`^api --method GET repos/${repository}/commits/([0-9a-f]{40})/check-runs\\?check_name=check&filter=all&per_page=100$`)],
  ['commit', RegExp(`^api --method GET repos/${repository}/git/commits/([0-9a-f]{40})$`)],
  ['comment', RegExp(`^pr comment (\\d+) --repo ${repository} --body-file -$`)],
  ['merge', RegExp(`^pr merge (\\d+) --repo ${repository} --squash --match-head-commit ([0-9a-f]{40})$`)],
  ['join', RegExp(`^api --method PUT repos/${repository}/pulls/(\\d+)/update-branch -f expected_head_sha=([0-9a-f]{40})$`)],
]
const call = calls.find(([, one]) => one.test(args.join(' ')))
// What the real gate reads is answered as in its own tests, from a state file of theirs.
if (!call && state.real) {
  process.env.GH_STATE = state.real
  await import('../../../gate/tests/fixtures/gh.ts')
  process.exit(0)
}
const [step, form] = call ?? fail(`unexpected gh ${args.join(' ')}`)
const [, subject = '', head, words] = form.exec(args.join(' '))!
if (process.env.GH_PROMPT_DISABLED !== '1') fail('gh would ask a question')
if (state.hang === step) {
  appendFileSync(`${file}.pids`, `${process.pid}\n`)
  await new Promise(done => setTimeout(done, 600_000))
}
if (state.fail?.[step]) fail(state.fail[step])

const pulls: any[] = Object.values(state.pulls)
const at = () => pulls.find(one => one.headRefOid === subject) ?? fail('no such commit (HTTP 404)')
// The comments are not among the fields that these two calls ask for.
if (step === 'list') await answer(pulls.filter(one => one.state === 'OPEN').map(one => ({ ...one, ...one.listed, comments: undefined })).reverse())
if (step === 'view') await answer({ ...state.pulls[subject], comments: undefined })
// What the `--jq` of the call gives.
if (step === 'comments') {
  const authors = state.pulls[subject].comments.map((one: any) => typeof one === 'string' ? { body: one, viewerDidAuthor: true, authorAssociation: 'OWNER' } : one)
    .filter(({ body }: any) => body.startsWith(JSON.parse(head!)) && body.includes(JSON.parse(words!)))
    .map(({ viewerDidAuthor, authorAssociation }: any) => JSON.stringify({ viewerDidAuthor, authorAssociation }))
  await answer([...new Set<string>(authors)].map(one => JSON.parse(one)))
}
if (step === 'dev') await answer({ check_runs: state.dev })
if (step === 'checks') await answer({ check_runs: at().checks })
if (step === 'commit') await answer({ parents: at().parents })
if (step === 'comment') {
  const body = readFileSync(0, 'utf8')
  updateState(file, now => { now.pulls[subject].comments.push(body); Object.assign(now.pulls[subject], now.pulls[subject].onComment) })
}
if (step === 'merge') updateState(file, now => {
  const pull = now.pulls[subject]
  if (pull.isDraft) fail('Pull request is still a draft')
  if (pull.headRefOid !== head) fail('Head branch was modified. Review and try the merge again.')
  pull.state = 'MERGED'
  // The merge starts a new check.
  now.dev = []
})
if (step === 'join') updateState(file, now => {
  const pull = now.pulls[subject]
  if (pull.headRefOid !== head) fail('gh: expected head sha didn’t match current head ref. (HTTP 422)')
  if (pull.conflict) fail('gh: merge conflict between base and head (HTTP 422)')
  // The merge commit, on which CI has not begun.
  Object.assign(pull, { headRefOid: 'f'.repeat(38) + subject.padStart(2, '0'), parents: [{}, {}], checks: [] })
  pull.gate = { answer: 'not-yet', reasons: ['missing: the check `check` did not run on the head'] }
})
