import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkEvent, WorkRecord } from '../src/record.ts'
import { summarize } from '../src/summary.ts'
import { failureClass } from '../src/failure-class.ts'

const human = { type: 'human' as const, operatorId: 'tan' }
const agent = { type: 'agent' as const, operatorId: 'tan' }
const id = (c: string) => `sha256:${c.repeat(64)}`

/** An event before it is numbered; distributes over the union so each kind keeps its fields. */
type Unnumbered = WorkEvent extends infer E ? (E extends WorkEvent ? Omit<E, 'seq'> : never) : never

function record(events: Unnumbered[], status: WorkRecord['state']['status'] = 'succeeded'): WorkRecord {
  return {
    id: 'work:1',
    events: events.map((e, seq) => ({ ...e, seq }) as WorkEvent),
    state: { status, specId: id('a'), criteria: {}, steps: {}, effects: {}, results: {} },
  }
}

test('a Work run straight through needs no operator touch; observed usage is summed', () => {
  const summary = summarize(record([
    { type: 'admitted', at: '2026-11-06T00:00:00.000Z', caller: agent, specId: id('a'), source: { kind: 'direct-task' } },
    { type: 'dispatched', at: '2026-11-06T00:00:01.000Z', stepId: 'task', attemptId: 'attempt:1', executor: 'worker', capability: 'code-write', selected: 'w', candidates: [], inputs: {} },
    { type: 'observed', at: '2026-11-06T00:00:09.000Z', stepId: 'task', attemptId: 'attempt:1', status: 'succeeded', outputs: {}, usage: { state: 'observed', inputTokens: 100, outputTokens: 7, source: 's' } },
    { type: 'terminal', at: '2026-11-06T00:00:10.000Z', outcome: 'succeeded', reason: 'ok', results: {} },
  ]))
  assert.deepEqual(summary, {
    id: 'work:1', status: 'succeeded', durationMs: 10_000, attempts: 1, reopenRounds: 0, waitedForSlotMs: 0, rateLimitedAttempts: 0, operatorTouches: 0, touches: [],
    failures: [], outsideFailures: 0, changeFailures: 0, unknownFailures: 0,
    usage: { inputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0, freshInputTokens: 0, outputTokens: 7, cacheReadShare: 'unknown', observedAttempts: 1, unsplitAttempts: 1, unknownAttempts: 0 },
  })
})

test('human decisions, retries and cancels are touches; unknown usage is counted apart, never as zero', () => {
  const summary = summarize(record([
    { type: 'admitted', at: '2026-11-06T00:00:00.000Z', caller: human, specId: id('a'), source: { kind: 'direct-task' } },
    { type: 'dispatched', at: '2026-11-06T00:00:01.000Z', stepId: 'task', attemptId: 'attempt:1', executor: 'worker', capability: 'c', selected: 'w', candidates: [], inputs: {} },
    { type: 'observed', at: '2026-11-06T00:00:02.000Z', stepId: 'task', attemptId: 'attempt:1', status: 'cancelled', outputs: {}, usage: { state: 'unknown' } },
    { type: 'terminal', at: '2026-11-06T00:00:03.000Z', outcome: 'cancelled', reason: 'r', results: {}, caller: human },
    { type: 'reopened', at: '2026-11-06T00:00:04.000Z', caller: human, stepId: 'task', reason: 'take over' },
    { type: 'dispatched', at: '2026-11-06T00:00:05.000Z', stepId: 'task', attemptId: 'attempt:2', executor: 'worker', capability: 'c', selected: 'w', candidates: [], inputs: {} },
    { type: 'observed', at: '2026-11-06T00:00:06.000Z', stepId: 'task', attemptId: 'attempt:2', status: 'succeeded', outputs: {}, usage: { state: 'observed', inputTokens: 5, outputTokens: 1, source: 's' } },
    { type: 'terminal', at: '2026-11-06T00:00:07.000Z', outcome: 'held', reason: 'verification passed; awaiting operator approval', results: {}, awaiting: 'accept' },
    { type: 'decided', at: '2026-11-06T00:00:08.000Z', caller: human, stepId: 'accept', decision: 'approved', reason: 'ok' },
    { type: 'terminal', at: '2026-11-06T00:00:09.000Z', outcome: 'succeeded', reason: 'ok', results: {} },
  ]))
  assert.equal(summary.attempts, 2)
  assert.equal(summary.operatorTouches, 3)
  assert.deepEqual(summary.touches, ['cancel', 'retry task', 'approved accept'])
  assert.ok('failures' in summary)
  assert.ok(Array.isArray(summary.failures))
  assert.equal(summary.failures.length, 3)
  assert.deepEqual(summary.usage, { inputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0, freshInputTokens: 0, outputTokens: 1, cacheReadShare: 'unknown', observedAttempts: 1, unsplitAttempts: 1, unknownAttempts: 1 })
})

test('cache reads and writes are totalled apart; an attempt without the split is unsplit, never zero cache', () => {
  const observed = (n: number, usage: { inputTokens: number; cacheReadTokens?: number; cacheWriteTokens?: number; outputTokens: number }): Unnumbered => ({
    type: 'observed', at: '2026-11-06T00:00:02.000Z', stepId: 'task', attemptId: `attempt:${n}`, status: 'succeeded', outputs: {}, usage: { state: 'observed', source: 's', ...usage },
  })
  const summary = summarize(record([
    { type: 'admitted', at: '2026-11-06T00:00:00.000Z', caller: agent, specId: id('a'), source: { kind: 'direct-task' } },
    observed(1, { inputTokens: 100, cacheReadTokens: 60, cacheWriteTokens: 10, outputTokens: 7 }),
    observed(2, { inputTokens: 50, cacheReadTokens: 20, outputTokens: 3 }),
    observed(3, { inputTokens: 9, outputTokens: 1 }),
    { type: 'terminal', at: '2026-11-06T00:00:03.000Z', outcome: 'succeeded', reason: 'ok', results: {} },
  ]))
  assert.deepEqual(summary.usage, { inputTokens: 159, cacheReadTokens: 80, cacheWriteTokens: 10, freshInputTokens: 60, outputTokens: 11, cacheReadShare: 80 / 150, observedAttempts: 3, unsplitAttempts: 1, unknownAttempts: 0 })
})

test('the cost estimate is totalled over the attempts that report it, and absent when none does', () => {
  const observed = (n: number, costUsd?: number): Unnumbered => ({
    type: 'observed', at: '2026-11-06T00:00:02.000Z', stepId: 'task', attemptId: `attempt:${n}`, status: 'succeeded', outputs: {}, usage: { state: 'observed', inputTokens: 1, outputTokens: 1, source: 's', ...(costUsd === undefined ? {} : { costUsd }) },
  })
  const admitted: Unnumbered = { type: 'admitted', at: '2026-11-06T00:00:00.000Z', caller: agent, specId: id('a'), source: { kind: 'direct-task' } }
  assert.equal(summarize(record([admitted, observed(1, 0.5), observed(2), observed(3, 0.25)])).usage.costUsdEstimate, 0.75)
  assert.equal('costUsdEstimate' in summarize(record([admitted, observed(1)])).usage, false)
})

test('rate-limited attempts and the time waited for a slot are counted', () => {
  const dispatched = (n: number, waitedMs?: number): Unnumbered => ({ type: 'dispatched', at: '2026-11-06T00:00:01.000Z', stepId: 'task', attemptId: `attempt:${n}`, executor: 'worker', capability: 'code-write', selected: 'w', candidates: [], inputs: {}, ...(waitedMs === undefined ? {} : { waitedMs }) })
  const observed = (n: number, rateLimited?: boolean): Unnumbered => ({ type: 'observed', at: '2026-11-06T00:00:02.000Z', stepId: 'task', attemptId: `attempt:${n}`, status: 'failed', outputs: {}, usage: { state: 'unknown' }, ...(rateLimited ? { rateLimited } : {}) })
  const admitted: Unnumbered = { type: 'admitted', at: '2026-11-06T00:00:00.000Z', caller: agent, specId: id('a'), source: { kind: 'direct-task' } }
  const limited = { ...observed(4), limited: true as const }
  const summary = summarize(record([admitted, dispatched(1, 1500), observed(1, true), dispatched(2, 500), observed(2, true), dispatched(3), observed(3), dispatched(4), limited]))
  assert.equal(summary.waitedForSlotMs, 2000)
  assert.equal(summary.rateLimitedAttempts, 3)
  const none = summarize(record([admitted, dispatched(1), observed(1)]))
  assert.deepEqual([none.waitedForSlotMs, none.rateLimitedAttempts], [0, 0])
})

test('an automatic retry is no operator touch', () => {
  const summary = summarize(record([
    { type: 'admitted', at: '2026-11-06T00:00:00.000Z', caller: human, specId: id('a'), source: { kind: 'direct-task' } },
    { type: 'reopened', at: '2026-11-06T00:00:01.000Z', automatic: true, stepId: 'task', reason: 'checks failed' },
  ]))
  assert.deepEqual(summary.touches, [])
})

const at = '2026-11-11T00:00:00.000Z'
const failedAttempt = (reason: string, rateLimited?: true): Unnumbered => ({
  type: 'observed', at, stepId: 'task', attemptId: 'attempt:1', status: 'failed',
  outputs: {}, usage: { state: 'unknown' }, reason, ...(rateLimited ? { rateLimited } : {}),
})
const verdict = (result: 'inconclusive' | 'fail', reason: string): Unnumbered => ({
  type: 'verified', at, stepId: 'verify', attemptId: 'attempt:2', subject: id('b'),
  criteria: 'checks', verdict: result, reason,
})
const held = (reason: string, awaiting?: string): Unnumbered => ({
  type: 'terminal', at, outcome: 'held', reason, results: {}, ...(awaiting ? { awaiting } : {}),
})

function failures(events: Unnumbered[], expected: { event: string; kind: string; reason: string; outside?: string; unknown?: true }[], outsideFailures: number, changeFailures: number, unknownFailures = 0): void {
  const summary = summarize(record(events))
  assert.deepEqual(summary, { ...summary, failures: expected, outsideFailures, changeFailures, unknownFailures })
  assert.ok('outsideFailures' in summary && typeof summary.outsideFailures === 'number')
  assert.ok('changeFailures' in summary && typeof summary.changeFailures === 'number')
  assert.equal(summary.outsideFailures + summary.changeFailures + summary.unknownFailures, expected.length)
  assert.deepEqual(summarize(record(events)), summary, 'the same recorded events give the same classification')
}

test('failed attempts classify quota reasons, recorded rate limits and unknown reasons', () => {
  failures([
    failedAttempt('Your workspace is out of credits'),
    failedAttempt('unrelated failure', true),
    failedAttempt('tests failed: 3 assertions'),
  ], [
    { event: 'observed#0', kind: 'attempt', reason: 'Your workspace is out of credits', outside: 'quota' },
    { event: 'observed#1', kind: 'attempt', reason: 'unrelated failure', outside: 'quota' },
    { event: 'observed#2', kind: 'attempt', reason: 'tests failed: 3 assertions', unknown: true },
  ], 2, 0, 1)
})

test('an attach failure is Outside; a check timeout verdict is a failure of the change unless the base fails it too', () => {
  const attach = 'chatgpt: attach text failed: the attachment was still being added after 1500 ms (x)'
  const timeout = 'failed: smoke: timed out after 120000ms while running restart'
  failures([failedAttempt(attach), verdict('fail', timeout)], [
    { event: 'observed#0', kind: 'attempt', reason: attach, outside: 'attach' },
    { event: 'verified#1', kind: 'verdict', reason: timeout },
  ], 1, 1)
})

test('a lost attempt is an Outside restart failure tied to its event', () => {
  const reason = 'the host stopped before the attempt reported'
  failures([{ type: 'attempt-lost', at, stepId: 'task', attemptId: 'attempt:1', reason }], [
    { event: 'attempt-lost#0', kind: 'attempt-lost', reason, outside: 'restart' },
  ], 1, 0)
})

test('inconclusive base failures and failing change verdicts are counted from their events', () => {
  failures([
    verdict('inconclusive', 'check failed; the base fails it too (base abc)'),
    verdict('fail', 'assertion failed'),
  ], [
    { event: 'verified#0', kind: 'verdict', reason: 'check failed; the base fails it too (base abc)', outside: 'load' },
    { event: 'verified#1', kind: 'verdict', reason: 'assertion failed' },
  ], 1, 1)
})

test('a fail verdict is not Outside by its text: one check failing on the base too does not class the change\'s own failure (reopen-2)', () => {
  const reason = 'failed: broken: x (broken: the base fails it too; value: the change broke it, the base passes)'
  failures([verdict('fail', reason)], [{ event: 'verified#0', kind: 'verdict', reason }], 0, 1)
})

test('an inconclusive hold inherits the Outside classification of its verdict', () => {
  const reason = 'inconclusive verification needs an operator decision: verify'
  failures([verdict('inconclusive', 'the base fails it too (base abc)'), held(reason, 'verify')], [
    { event: 'verified#0', kind: 'verdict', reason: 'the base fails it too (base abc)', outside: 'load' },
    { event: 'terminal#1', kind: 'hold', reason, outside: 'load' },
  ], 2, 0)
})

test('an inconclusive hold with an unknown verdict reason is a failure of the change', () => {
  const reason = 'inconclusive verification needs an operator decision: verify'
  failures([verdict('inconclusive', 'assertion failed'), held(reason, 'verify')], [
    { event: 'verified#0', kind: 'verdict', reason: 'assertion failed' },
    { event: 'terminal#1', kind: 'hold', reason },
  ], 0, 2)
})

test('awaiting approval after verification passed is normal flow', () => {
  failures([held('verification passed; awaiting operator approval', 'accept')], [], 0, 0)
})

test('failed publishes classify recorded conflicts and unknown failures', () => {
  const conflict = 'merge conflict with dev at 1289f26abcde: README.md'
  failures([
    { type: 'effect-observed', at, stepId: 'publish', operationId: 'op:1', state: 'failed', rejected: 'conflict', reason: conflict },
    { type: 'effect-observed', at, stepId: 'publish', operationId: 'op:2', state: 'failed', reason: 'publish failed unexpectedly' },
  ], [
    { event: 'effect-observed#0', kind: 'publish', reason: conflict, outside: 'conflict' },
    { event: 'effect-observed#1', kind: 'publish', reason: 'publish failed unexpectedly' },
  ], 1, 1)
})

test('cls-6: a default `change` carries the Classifier\'s answer only when every sample agreed on another class', () => {
  const events = [{ type: 'effect-observed', at, stepId: 'publish', operationId: 'op:2', state: 'failed', reason: 'publish failed unexpectedly' }] as WorkEvent[]
  const answer = (label: string, confidence: number) => () => ({ label, confidence, classification: id('c') })
  const classifiedOf = (label: string, confidence: number) => summarize(record(events), answer(label, confidence)).failures[0]!.classified
  assert.deepEqual(classifiedOf('flaky', 1)?.label, 'flaky')
  assert.equal(classifiedOf('flaky', 0.67), undefined, 'not unanimous: the rules\' change stands')
  assert.equal(classifiedOf('change', 1), undefined)
  assert.equal(classifiedOf('unknown', 1), undefined)
})

for (const [reason, outside] of [
  ['Your workspace is out of credits', 'quota'],
  ['tests failed: 3 assertions', 'unknown'],
] as const) {
  test(`a human retry inherits the preceding ${outside} failure`, () => {
    const classification = outside === 'unknown' ? { unknown: true as const } : { outside }
    failures([
      failedAttempt(reason),
      { type: 'reopened', at, caller: human, stepId: 'task', reason: 'retried by the operator' },
    ], [
      { event: 'observed#0', kind: 'attempt', reason, ...classification },
      { event: 'reopened#1', kind: 'touch', reason: 'retried by the operator', ...classification },
    ], outside === 'unknown' ? 0 : 2, 0, outside === 'unknown' ? 2 : 0)
  })
}

test('approving a base-fails-it-too inconclusive verdict costs an Outside operator touch', () => {
  failures([
    verdict('inconclusive', 'the base fails it too (base abc)'),
    { type: 'decided', at, caller: human, stepId: 'verify', decision: 'approved', reason: 'accept the base failure' },
  ], [
    { event: 'verified#0', kind: 'verdict', reason: 'the base fails it too (base abc)', outside: 'load' },
    { event: 'decided#1', kind: 'touch', reason: 'accept the base failure', outside: 'load' },
  ], 2, 0)
})

test('a clean run has no failures of either class', () => {
  failures([
    { type: 'observed', at, stepId: 'task', attemptId: 'attempt:1', status: 'succeeded', outputs: {}, usage: { state: 'unknown' } },
    { type: 'terminal', at, outcome: 'succeeded', reason: 'ok', results: {} },
  ], [], 0, 0)
})

// cause-1: the ports' `cause` and the controller's markers decide; the old text rules stay only for events without them.
test('a recorded cause classifies reworded attach, load and conflict reasons; old text still does', () => {
  const effect = (reason: string, cause?: 'conflict'): Unnumbered => ({ type: 'effect-observed', at, stepId: 'publish', operationId: 'op', state: 'failed', reason, ...(cause ? { cause } : {}) })
  failures([
    { ...failedAttempt('the site did not take the paste'), cause: 'attach' } as Unnumbered,
    { ...verdict('inconclusive', 'unit is red on the base as well'), cause: 'load' } as Unnumbered,
    effect('the merge was refused', 'conflict'),
    failedAttempt('the site did not take the paste'),
    verdict('inconclusive', 'unit is red on the base as well'),
    effect('the merge was refused'),
  ], [
    { event: 'observed#0', kind: 'attempt', reason: 'the site did not take the paste', outside: 'attach' },
    { event: 'verified#1', kind: 'verdict', reason: 'unit is red on the base as well', outside: 'load' },
    { event: 'effect-observed#2', kind: 'publish', reason: 'the merge was refused', outside: 'conflict' },
    { event: 'observed#3', kind: 'attempt', reason: 'the site did not take the paste', unknown: true },
    { event: 'verified#4', kind: 'verdict', reason: 'unit is red on the base as well' },
    { event: 'effect-observed#5', kind: 'publish', reason: 'the merge was refused' },
  ], 3, 2, 1)
})

test('the controller markers decide a hold and a no-change; the text is the fallback for old events', () => {
  const approval = (marked: boolean): Unnumbered => ({ type: 'terminal', at, outcome: 'held', reason: marked ? 'waiting for the operator' : 'verification passed; awaiting operator approval', results: {}, ...(marked ? { hold: 'approval' as const } : {}) })
  assert.equal(summarize(record([approval(true)])).failures.length, 0)
  assert.equal(summarize(record([approval(false)])).failures.length, 0)
  const reason = 'a verdict needs you'
  failures([verdict('inconclusive', 'the base fails it too (base abc)'), { ...held(reason, 'verify'), hold: 'inconclusive' } as Unnumbered], [
    { event: 'verified#0', kind: 'verdict', reason: 'the base fails it too (base abc)', outside: 'load' },
    { event: 'terminal#1', kind: 'hold', reason, outside: 'load' },
  ], 2, 0)
})

// fclass-1: a failure class says what failed.
test('fclass-1: a docs-impact failure at publish and a hold after two failures take the class of their check', () => {
  const docs = 'checks on the merge with main at 0123456789ab: fail: failed: docs: impact: a doc states a changed behaviour'
  const twice = 'failed twice on the same change, held for an operator decision (verifier said fail: failed: unit: a.test.ts "x": boom); first run verdict:1'
  assert.equal(failureClass({ kind: 'publish', reason: docs }), 'change:docs:')
  assert.equal(failureClass({ kind: 'verdict', reason: twice }), 'change:unit:a.test.ts "x"')
  const s = summarize(record([
    { type: 'effect-observed', at, stepId: 'publish', operationId: 'op:1', state: 'failed', rejected: 'merge-check', reason: docs },
    verdict('inconclusive', twice),
    held('inconclusive verification needs an operator decision: verify', 'verify'),
  ] as Unnumbered[], 'held'))
  assert.deepEqual(s.failures.map(failureClass), ['change:docs:', 'change:unit:a.test.ts "x"', 'change:unit:a.test.ts "x"'])
})

test('fclass-1: a hold that waits for the Approval of a Gate path change is no failure; it is counted apart', () => {
  const s = summarize(record([
    held('publish awaits operator approval: the change touches a gate path', 'publish'),
  ], 'held'))
  assert.deepEqual(s.failures, [])
  assert.equal(s.approvalHolds, 1)
  const merge = summarize(record([held('publish: merge commit abc awaits operator approval: gate paths', 'publish')], 'held'))
  assert.deepEqual(merge.failures, [])
  assert.equal(merge.approvalHolds, 1)
})
