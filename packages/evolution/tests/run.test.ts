import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkView } from '@system/api'
import { asksOf } from '../src/judge.ts'
import { forbidden, next, providerOfWork, stepOf, type Run, type Step } from '../src/run.ts'

const run: Run = { id: 'e-1', finding: 'loops/F3', project: 'repo', task: { title: 'Look', goal: 'Look at it.', constraints: ['Be brief.'] }, proposedBy: 'w-0000000000000001', began: '2026-12-24T00:00:00.000Z' }
const go = { verdict: 'go', reason: 'a Work failed', passage: 'a.ts:3', files: ['./packages/a/src/a.ts', 'packages/a/tests/a.test.ts'], task: { title: 'Mend a', goal: 'Mend it.', context: 'It breaks.', constraints: ['Keep b.'], acceptance: [{ id: 'mended', requirement: 'It holds.' }, { id: 'reproduced', requirement: 'Its own words.' }] } }
const block = (value: unknown) => `Findings\n\n\`\`\`json\n${JSON.stringify(value, null, 2)}\n\`\`\`\n`
const checked = (value: unknown, provider = 'codex'): Step => ({ work: 'w-check', status: 'succeeded', provider, text: block(value) })
const made = (candidate: string, ...outcomes: string[]): Step => ({ work: `w-${candidate}`, status: 'succeeded', candidate, published: (outcomes.length ? outcomes : ['opened']).map((outcome) => ({ outcome, reason: 'no answer' })) })
const read = (head: string, evidence: string): Step => ({ work: `w-of-${head}`, status: 'succeeded', head, text: `Findings here.\n\nMerge evidence: ${evidence}` })
const clean = 'important=0; tests-weakened=0; always-asked=none'
const important = 'important=2; tests-weakened=0; always-asked=none'
const unserved: Step = { work: 'w-lost', status: 'failed', unserved: true, reason: 'no Worker is left' }
const running: Step = { work: 'w-now', status: 'running' }
const check = { 'check-1': checked(go) }
const change = { ...check, 'change-1': made('c1') }
const repaired = { ...change, 'review-1': read('c1', important), 'repair-1': made('r1', 'found') }

/** As the redaction does it, a path becomes a marker that is longer. */
const redacted = (_work: string, text: string) => text.replaceAll('/a ', '[path outside repository] ')

const cases: [name: string, works: Record<string, Step>, expected: string | RegExp][] = [
  ['a new run asks its check', {}, 'submit check-1'],
  ['a running step is waited for', { 'check-1': running }, 'wait'],
  ['a check that says go is followed by the change', check, 'submit change-1'],
  ['a verdict other than go ends the run', { 'check-1': checked({ verdict: 'wait', reason: 'one failure only' }) }, /^stop the check w-check says wait: one failure only$/],
  ['an answer without its block is unreadable', { 'check-1': { ...checked(go), text: 'go' } }, /^stop .*cannot be read: it does not end with a fenced block/],
  ['a block that does not end the text is unreadable', { 'check-1': { ...checked(go), text: block(go).replace(/```\n$/, 'and more') } }, /^stop .*cannot be read/],
  ['a go without its files is unreadable', { 'check-1': checked({ ...go, files: undefined }) }, /^stop .*cannot be read: [^]*files/],
  ['a go without a reason is unreadable', { 'check-1': checked({ ...go, reason: '' }) }, /^stop .*cannot be read: [^]*reason/],
  ['a go without a passage is unreadable', { 'check-1': checked({ ...go, passage: ' \n' }) }, /^stop .*cannot be read: [^]*passage/],
  ['an answer that is too long is not read', { 'check-1': checked({ ...go, passage: 'x'.repeat(30_000) }) }, /^stop the answer of the check w-check cannot be read: it has 30\d{3} characters, and at most 30000 are read$/],
  ['an answer whose redaction makes the Task of the change too long stops the run before the change', { 'check-1': checked({ ...go, passage: '/a '.repeat(1_800) }) }, /^stop the Task of the change that the check w-check wrote has 4\d{4} characters once it is fit to publish, and at most 40000 are submitted$/],
  ['and stops no run whose change is made', { ...change, 'check-1': checked({ ...go, passage: '/a '.repeat(1_800) }), 'review-1': read('c1', clean) }, 'ready'],
  ['a file outside the repository is unreadable', { 'check-1': checked({ ...go, files: ['a/../../b.ts'] }) }, /^stop .*cannot be read: [^]*not a path in the repository/],
  ['a Task that does not fit development is unreadable', { 'check-1': checked({ ...go, task: { ...go.task, title: 'two\nlines' } }) }, /^stop .*does not fit development: title: not one line/],
  ['a go by the provider that proposed the finding is asked again', { 'check-1': checked(go, 'claude-code') }, 'submit check-2'],
  ['another provider then goes on', { 'check-1': checked(go, 'claude-code'), 'check-2': checked(go) }, 'submit change-1'],
  ['there is no fifth check', Object.fromEntries([1, 2, 3, 4].map((n) => [`check-${n}`, checked(go, 'claude-code')])), /^stop 4 checks were asked/],
  ['a fourth check that finds no Worker says so', { ...Object.fromEntries([1, 2, 3].map((n) => [`check-${n}`, checked(go, 'claude-code')])), 'check-4': unserved }, /^stop 4 checks were asked, and the Work w-lost of check-4 failed: no Worker is left$/],
  ['a step without a Worker is asked once more', { 'check-1': unserved }, 'submit check-2'],
  ['and not twice', { 'check-1': unserved, 'check-2': unserved }, /^stop the Work w-lost of check-2 failed: no Worker is left$/],
  ['any other failure stops at once', { ...check, 'change-1': { work: 'w-c', status: 'failed', reason: 'the Check failed' } }, /^stop the Work w-c of change-1 failed: the Check failed$/],
  ['a change that is not published yet is waited for', { ...check, 'change-1': { ...made('c1'), published: [] } }, 'wait'],
  ['one that could not be published is tried again', { ...check, 'change-1': made('c1', 'failed', 'failed') }, 'publish w-c1'],
  ['three times in all', { ...check, 'change-1': made('c1', 'failed', 'failed', 'failed') }, /^stop the change of Work w-c1 is not on its pull request: no answer$/],
  ['a published change is reviewed', change, 'submit review-1'],
  ['a clean review makes the run ready', { ...change, 'review-1': read('c1', clean) }, 'ready'],
  ['a review of another head stops it', { ...change, 'review-1': read('other', clean) }, /^stop .*something else changed the branch$/],
  ['a review without its line stops it', { ...change, 'review-1': { ...read('c1', clean), text: 'Fine.' } }, /^stop .*what it found is not known$/],
  ['a weakened test stops it', { ...change, 'review-1': read('c1', 'important=1; tests-weakened=1; always-asked=none') }, /^stop .*names 1 test/],
  ...['credentials', 'permissions', 'merge-rule', 'check', 'ci', 'dependency', 'check, dependency'].map((kinds): (typeof cases)[number] =>
    [`a review that names ${kinds} stops it`, { ...change, 'review-1': read('c1', `important=0; tests-weakened=0; always-asked=${kinds}`) }, new RegExp(`^stop .*names what a run may not touch: ${kinds}$`)]),
  ['an important finding is repaired', { ...change, 'review-1': read('c1', important) }, 'submit repair-1'],
  ['a repair is reviewed again', repaired, 'submit review-2'],
  ['a repair that is not published is no change to review', { ...repaired, 'repair-1': made('r1', 'failed') }, 'publish w-r1'],
  ['a second repair', { ...repaired, 'review-2': read('r1', important) }, 'submit repair-2'],
  ['a repair asked again for want of a Worker is not a second one', { ...repaired, 'repair-1': unserved, 'repair-2': made('r1'), 'review-2': read('r1', important) }, 'submit repair-3'],
  ['a third repair stops it', { ...repaired, 'review-2': read('r1', important), 'repair-2': made('r2'), 'review-3': read('r2', important) }, /^stop .*after 2 repairs, and a run has no third$/],
]

test('the next move of a run follows from its Works', async (t) => {
  for (const [name, works, expected] of cases) {
    await t.test(name, () => {
      const move = next(run, (step) => works[step], redacted, 'claude-code')
      const told = move.kind === 'submit' ? `submit ${move.step}` : move.kind === 'publish' ? `publish ${move.work}` : move.kind === 'stop' ? `stop ${move.reason}` : move.kind
      if (typeof expected === 'string') assert.equal(told, expected)
      else assert.match(told, expected)
    })
  }
})

test('each Task says where it comes from and what holds it', () => {
  const requestOf = (works: Record<string, Step>) => {
    const move = next(run, (step) => works[step], redacted)
    assert.equal(move.kind, 'submit')
    return move as Extract<typeof move, { kind: 'submit' }>
  }
  const { constraints } = requestOf({}).request.task as { constraints: string[] }
  assert.deepEqual([constraints.length, constraints[0]], [2, 'Be brief.'])
  assert.match(constraints[1]!, /fenced block marked json/)
  assert.match(constraints[1]!, /"go" only when you show the gap in this checkout with its file and line, and [^]*one failed Work of the Host's record, [^]*by hand, or [^]*research Work/)
  assert.match(constraints[1]!, /parts that are each useful: [^]*reason says what is left/)

  const first = requestOf(check)
  const task = first.request.task as { context: string; constraints: string[]; acceptance: { id: string }[] }
  assert.deepEqual([first.request.workflow, first.request.tier, first.expected], ['development', 'frontier', ['packages/a/src/a.ts', 'packages/a/tests/a.test.ts']])
  for (const text of ['loops/F3', 'e-1', 'w-check', 'w-0000000000000001', 'a Work failed', 'a.ts:3', 'It breaks.']) assert.ok(task.context.includes(text), text)
  assert.deepEqual(task.acceptance.map(({ id }) => id), ['reproduced', 'mended'])
  assert.deepEqual(task.constraints, ['Keep b.', 'Write only these files, and a document that has to follow the change: packages/a/src/a.ts, packages/a/tests/a.test.ts.'])

  const repair = requestOf({ ...change, 'review-1': read('c1', important) }).request
  assert.deepEqual([repair.tier, repair.task.repairs], ['frontier', 'w-c1'])
  assert.match(String(repair.task.context), /Findings here\./)
  assert.doesNotMatch(JSON.stringify(repair.task), /left out/)
  // The git host takes 65536 characters, and what the Worker says of the repair comes on top of its Task. The longest passage here is one that the redaction makes longer.
  const last = `Important: a.ts:9 loses the lock.\n\nMerge evidence: ${important}`
  const long = { ...read('c1', important), text: `First words.\n${'😀'.repeat(32_500)}\n${last}${'\n'.repeat(30_000)}` }
  for (const passage of ['a.ts:3', 'y'.repeat(28_000), '/a '.repeat(1_450)]) {
    const { task } = requestOf({ ...change, 'check-1': checked({ ...go, passage }), 'review-1': long }).request
    assert.match(String(task.goal), /the review w-of-c1 that the context shows\. [^]*its middle is left out/)
    assert.match(String(task.context), /\n\nFirst words\.\n😀{2000,}\n\n\[\d{5} characters of the middle are left out here, [^\]]*Work w-of-c1 holds the whole\.\]\n\n😀{2000,}\n/u)
    assert.ok(String(task.context).endsWith(last))
    const { length } = JSON.stringify(task)
    assert.ok(length > 45_000 && length <= 50_100, `${length} characters`)
  }
  const again = requestOf(repaired)
  assert.deepEqual([again.request.task.reviews, again.made], ['w-c1', 'r1'], 'what is judged is the whole change')
  assert.match(String(again.request.task.context), /The last reviewed head is c1\.[^]*Findings here\./)
})

test('a view says whether a Worker was wanting, and who answered', () => {
  const view = (status: string, state: string, attempts: object[]) => ({ id: 'w-1', status, integration: { state: 'none' }, steps: [{ id: 'report', kind: 'worker', state, attempts }] }) as unknown as WorkView
  const wanting = (state: string, ...attempts: object[]) => stepOf(view('failed', state, attempts)).unserved
  assert.deepEqual([
    wanting('pending', { status: 'failed', unavailable: 'quota' }), wanting('failed', { status: 'lost' }, { status: 'lost' }), wanting('failed', { status: 'cancelled' }, { status: 'cancelled' }),
    wanting('failed', { status: 'failed' }),
  ], [true, true, true, false])
  assert.equal(providerOfWork(view('succeeded', 'succeeded', [{ status: 'succeeded', worker: 'codex/2' }, { status: 'succeeded', worker: 'citations/note' }])), 'codex')
})

test('a change is stopped by a decision record and by the limits themselves', () => {
  for (const path of ['docs/decisions/ADR-0003-host-and-caller.md', 'packages/evolution/src/run.ts']) assert.match(forbidden(['c.ts', path]) ?? '', /decision records or the limits/)
  assert.equal(forbidden(['c.ts']), undefined)
})

test('a run stops at what the merge rule asks about, two Accounts review or a weakened test may hide in, and not at what only needs its one review', async () => {
  const code = 'packages/work/src/index.ts'
  const files = ['.claude/settings.json', '.github/workflows/check.yml', 'CLAUDE.md', 'packages/git/src/index.ts', 'packages/host/cordis.yml', 'packages/work/src/accounts.ts', 'scripts/analysis-check.py', 'scripts/docs.py', 'packages/work/workflows/development.yml']
  for (const path of files) assert.match((await asksOf([{ path, added: 1, deleted: 1 }])).join('; '), new RegExp(`^the change touches .*: ${path}$`))
  assert.match((await asksOf([{ path: code, added: 1, deleted: 1, before: 'const runCheck = 1\n', after: 'const runCheck = 2\n' }])).join('; '), /\(runCheck\)$/)
  const judging = ['.agents/skills/test/lean.md', 'packages/schedule/cases/schedules.yml', 'packages/verification/src/citations.ts', 'packages/work/workflows/research.yml']
  assert.deepEqual(await asksOf(judging.map(path => ({ path, added: 1, deleted: 1 }))), [])
  const tests = async (before: string, after: string) => (await asksOf([{ path: 'packages/a/tests/a.test.ts', added: 1, deleted: 1, before, after }])).join('; ')
  assert.match(await tests("test('a', b)\ntest('b', b)\n", "test('a', b)\n"), /^fewer tests are in /)
  const guard = "const mac = platform === 'darwin'\n"
  const words = [[`${guard}test('a', { skip: mac }, b)`, `${guard}test('b', { skip: mac }, b)`], ['', "const data = 'test.skip()'"], ['', 'answer.todo.items = []']] as const
  for (const [before, after] of words) assert.match(await tests(before, after), /^a new line names a skip/, after)
})

test('a text the merge rule cannot read in time ends the reading, and holds nothing else up meanwhile', async () => {
  const path = 'packages/a/tests/a.test.ts'
  assert.deepEqual(await asksOf([{ path, added: 1, deleted: 1, before: "test('a', b)", after: "test('a', b)" }]), [])
  let turns = 0
  const timer = setInterval(() => turns++, 10)
  const answer = await asksOf([{ path, added: 1, deleted: 0, before: '', after: '/*\n'.repeat(200_000) }], 1_000)
  clearInterval(timer)
  assert.deepEqual(answer, ['the change could not be read in 1 s'])
  assert.ok(turns > 20, `${turns} turns`)
})
