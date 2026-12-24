import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkView } from '@system/api'
import { asksOf } from '../src/judge.ts'
import { brokenByFiles, brokenBySize, next, providerOfWork, stepOf, type Run, type Step } from '../src/run.ts'

const run: Run = { id: 'e-1', finding: 'loops/F3', project: 'repo', task: { title: 'Look', goal: 'Look at it.', constraints: ['Be brief.'] }, proposedBy: 'w-0000000000000001', began: '2026-12-24T00:00:00.000Z' }
const go = { verdict: 'go', reason: 'two Works failed', passage: 'a.ts:3', files: ['./packages/a/src/a.ts', 'packages/a/tests/a.test.ts'], added: 20, task: { title: 'Mend a', goal: 'Mend it.', context: 'It breaks.', constraints: ['Keep b.'], acceptance: [{ id: 'mended', requirement: 'It holds.' }, { id: 'reproduced', requirement: 'Its own words.' }] } }
const block = (value: unknown) => `Findings\n\n\`\`\`json\n${JSON.stringify(value, null, 2)}\n\`\`\`\n`
const checked = (value: unknown, provider = 'codex'): Step => ({ work: 'w-check', status: 'succeeded', provider, text: block(value) })
const made = (candidate: string, ...outcomes: string[]): Step => ({ work: `w-${candidate}`, status: 'succeeded', base: 'base', candidate, published: (outcomes.length ? outcomes : ['opened']).map((outcome) => ({ outcome, reason: 'no answer' })) })
const read = (head: string, evidence: string): Step => ({ work: `w-of-${head}`, status: 'succeeded', head, text: `Findings here.\n\nMerge evidence: ${evidence}` })
const clean = 'important=0; tests-weakened=0; always-asked=none'
const important = 'important=2; tests-weakened=0; always-asked=none'
const unserved: Step = { work: 'w-lost', status: 'failed', unserved: true, reason: 'no Worker is left' }
const running: Step = { work: 'w-now', status: 'running' }
const check = { 'check-1': checked(go) }
const change = { ...check, 'change-1': made('c1') }
const repaired = { ...change, 'review-1': read('c1', important), 'repair-1': made('r1', 'found') }

const cases: [name: string, works: Record<string, Step>, expected: string | RegExp][] = [
  ['a new run asks its check', {}, 'submit check-1'],
  ['a running step is waited for', { 'check-1': running }, 'wait'],
  ['a check that says go is followed by the change', check, 'submit change-1'],
  ['a verdict other than go ends the run', { 'check-1': checked({ verdict: 'wait', reason: 'one failure only' }) }, /^stop the check w-check says wait: one failure only$/],
  ['an answer without its block is unreadable', { 'check-1': { ...checked(go), text: 'go' } }, /^stop .*cannot be read: it does not end with a fenced block/],
  ['a block that does not end the text is unreadable', { 'check-1': { ...checked(go), text: block(go).replace(/```\n$/, 'and more') } }, /^stop .*cannot be read/],
  ['a go without its files is unreadable', { 'check-1': checked({ ...go, files: undefined }) }, /^stop .*cannot be read: [^]*files/],
  ['a file outside the repository is unreadable', { 'check-1': checked({ ...go, files: ['a/../../b.ts'] }) }, /^stop .*cannot be read: [^]*not a path in the repository/],
  ['a Task that does not fit development is unreadable', { 'check-1': checked({ ...go, task: { ...go.task, title: 'two\nlines' } }) }, /^stop .*does not fit development: title: not one line/],
  ['a go by the provider that proposed the finding is asked again', { 'check-1': checked(go, 'claude-code') }, 'submit check-2'],
  ['another provider then goes on', { 'check-1': checked(go, 'claude-code'), 'check-2': checked(go) }, 'submit change-1'],
  ['there is no fifth check', Object.fromEntries([1, 2, 3, 4].map((n) => [`check-${n}`, checked(go, 'claude-code')])), /^stop 4 checks were asked/],
  ['more expected lines than the limit', { 'check-1': checked({ ...go, added: 151 }) }, /^stop .*expects 151 added lines/],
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
  ['a kind that is always asked stops it', { ...change, 'review-1': read('c1', 'important=0; tests-weakened=0; always-asked=check, dependency') }, /^stop .*always asked about: check, dependency$/],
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
      const move = next(run, (step) => works[step], 'claude-code')
      const told = move.kind === 'submit' ? `submit ${move.step}` : move.kind === 'publish' ? `publish ${move.work}` : move.kind === 'stop' ? `stop ${move.reason}` : move.kind
      if (typeof expected === 'string') assert.equal(told, expected)
      else assert.match(told, expected)
    })
  }
})

test('each Task says where it comes from and what holds it', () => {
  const requestOf = (works: Record<string, Step>) => {
    const move = next(run, (step) => works[step])
    assert.equal(move.kind, 'submit')
    return move as Extract<typeof move, { kind: 'submit' }>
  }
  const { constraints } = requestOf({}).request.task as { constraints: string[] }
  assert.deepEqual([constraints.length, constraints[0]], [2, 'Be brief.'])
  assert.match(constraints[1]!, /fenced block marked json/)

  const first = requestOf(check)
  const task = first.request.task as { context: string; constraints: string[]; acceptance: { id: string }[] }
  assert.deepEqual([first.request.workflow, first.request.tier, first.expected], ['development', 'frontier', ['packages/a/src/a.ts', 'packages/a/tests/a.test.ts']])
  for (const text of ['loops/F3', 'e-1', 'w-check', 'w-0000000000000001', 'two Works failed', 'a.ts:3', 'It breaks.']) assert.ok(task.context.includes(text), text)
  assert.deepEqual(task.acceptance.map(({ id }) => id), ['reproduced', 'mended'])
  assert.deepEqual(task.constraints, ['Keep b.', 'Write only these files, and a document that has to follow the change: packages/a/src/a.ts, packages/a/tests/a.test.ts.', 'The whole pull request adds at most 150 lines outside tests and documents.'])

  const repair = requestOf({ ...change, 'review-1': read('c1', important) }).request
  assert.deepEqual([repair.tier, repair.task.repairs], ['frontier', 'w-c1'])
  assert.match(String(repair.task.context), /Findings here\./)
  const again = requestOf(repaired)
  assert.deepEqual([again.request.task.reviews, again.made], ['w-c1', { from: 'base', to: 'r1' }], 'what is judged is the whole change')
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

test('a change breaks the limits by a file that another pull request changes, by a decision record, by the limits themselves and by its lines', () => {
  const open = [{ number: 7, files: ['b.ts', 'a.ts'] }]
  assert.match(brokenByFiles(['a.ts'], open) ?? '', /^the open pull request 7 changes a\.ts too$/)
  for (const path of ['docs/decisions/ADR-0003-host-and-caller.md', 'packages/evolution/src/run.ts']) assert.match(brokenByFiles([path], open) ?? '', /decision records or the limits/)
  assert.equal(brokenByFiles(['c.ts'], open), undefined)
  const free = [{ path: 'docs/a.md', added: 900 }, { path: 'packages/a/tests/a.ts', added: 900 }]
  assert.equal(brokenBySize([{ path: 'a.ts', added: 150, deleted: 900 }, ...free]), undefined, 'deleted lines, tests and documents do not count')
  assert.match(brokenBySize([{ path: 'a.ts', added: 151, deleted: 0 }]) ?? '', /adds 151 lines/)
})

test('a text the merge rule cannot read in time ends the reading, and holds nothing else up meanwhile', async () => {
  const path = 'packages/a/tests/a.test.ts'
  assert.deepEqual(await asksOf([{ path, added: 1, deleted: 1, before: "test('a', b)", after: "test('a', b)" }]), [])
  let turns = 0
  const timer = setInterval(() => turns++, 10)
  const answer = await asksOf([{ path, added: 1, deleted: 0, before: '', after: '  skip,\n'.repeat(100_000) }], 1_000)
  clearInterval(timer)
  assert.deepEqual(answer, ['the change could not be read in 1 s'])
  assert.ok(turns > 20, `${turns} turns`)
})
