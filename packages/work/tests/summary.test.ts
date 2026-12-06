import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkEvent, WorkRecord } from '../src/record.ts'
import { failureClass } from '../src/failures.ts'
import { duration, summarize } from '../src/summary.ts'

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
  const summary = summarize(
    record([
      { type: 'admitted', at: '2026-11-06T00:00:00.000Z', caller: agent, specId: id('a'), source: { kind: 'direct-task' } },
      {
        type: 'dispatched',
        at: '2026-11-06T00:00:01.000Z',
        stepId: 'task',
        attemptId: 'attempt:1',
        executor: 'worker',
        capability: 'code-write',
        selected: 'w',
        candidates: [],
        inputs: {},
      },
      {
        type: 'observed',
        at: '2026-11-06T00:00:09.000Z',
        stepId: 'task',
        attemptId: 'attempt:1',
        status: 'succeeded',
        outputs: {},
        usage: { state: 'observed', inputTokens: 100, outputTokens: 7, source: 's' },
      },
      { type: 'terminal', at: '2026-11-06T00:00:10.000Z', outcome: 'succeeded', reason: 'ok', results: {} },
    ]),
  )
  assert.deepEqual(summary, {
    id: 'work:1',
    status: 'succeeded',
    durationMs: 10_000,
    attempts: 1,
    reopenRounds: 0,
    waitedForSlotMs: 0,
    rateLimitedAttempts: 0,
    operatorTouches: 0,
    touches: [],
    failures: [],
    outsideFailures: 0,
    changeFailures: 0,
    unknownFailures: 0,
    unrecordedFailures: 0,
    usage: {
      inputTokens: 100,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      freshInputTokens: 0,
      outputTokens: 7,
      cacheReadShare: 'unknown',
      observedAttempts: 1,
      unsplitAttempts: 1,
      unknownAttempts: 0,
    },
  })
})

test('human decisions, retries and cancels are touches; unknown usage is counted apart, never as zero', () => {
  const summary = summarize(
    record([
      { type: 'admitted', at: '2026-11-06T00:00:00.000Z', caller: human, specId: id('a'), source: { kind: 'direct-task' } },
      {
        type: 'dispatched',
        at: '2026-11-06T00:00:01.000Z',
        stepId: 'task',
        attemptId: 'attempt:1',
        executor: 'worker',
        capability: 'c',
        selected: 'w',
        candidates: [],
        inputs: {},
      },
      {
        type: 'observed',
        at: '2026-11-06T00:00:02.000Z',
        stepId: 'task',
        attemptId: 'attempt:1',
        status: 'cancelled',
        outputs: {},
        usage: { state: 'unknown' },
      },
      { type: 'terminal', at: '2026-11-06T00:00:03.000Z', outcome: 'cancelled', reason: 'r', results: {}, caller: human },
      { type: 'reopened', at: '2026-11-06T00:00:04.000Z', caller: human, stepId: 'task', reason: 'take over' },
      {
        type: 'dispatched',
        at: '2026-11-06T00:00:05.000Z',
        stepId: 'task',
        attemptId: 'attempt:2',
        executor: 'worker',
        capability: 'c',
        selected: 'w',
        candidates: [],
        inputs: {},
      },
      {
        type: 'observed',
        at: '2026-11-06T00:00:06.000Z',
        stepId: 'task',
        attemptId: 'attempt:2',
        status: 'succeeded',
        outputs: {},
        usage: { state: 'observed', inputTokens: 5, outputTokens: 1, source: 's' },
      },
      {
        type: 'terminal',
        at: '2026-11-06T00:00:07.000Z',
        outcome: 'held',
        reason: 'verification passed; awaiting operator approval',
        results: {},
        awaiting: 'accept',
        hold: 'approval',
      },
      { type: 'decided', at: '2026-11-06T00:00:08.000Z', caller: human, stepId: 'accept', decision: 'approved', reason: 'ok' },
      { type: 'terminal', at: '2026-11-06T00:00:09.000Z', outcome: 'succeeded', reason: 'ok', results: {} },
    ]),
  )
  assert.equal(summary.attempts, 2)
  assert.equal(summary.operatorTouches, 3)
  assert.deepEqual(summary.touches, ['cancel', 'retry task', 'approved accept'])
  assert.ok('failures' in summary)
  assert.ok(Array.isArray(summary.failures))
  assert.equal(summary.failures.length, 3)
  assert.deepEqual(summary.usage, {
    inputTokens: 5,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    freshInputTokens: 0,
    outputTokens: 1,
    cacheReadShare: 'unknown',
    observedAttempts: 1,
    unsplitAttempts: 1,
    unknownAttempts: 1,
  })
})

test('cache reads and writes are totalled apart; an attempt without the split is unsplit, never zero cache', () => {
  const observed = (n: number, usage: { inputTokens: number; cacheReadTokens?: number; cacheWriteTokens?: number; outputTokens: number }): Unnumbered => ({
    type: 'observed',
    at: '2026-11-06T00:00:02.000Z',
    stepId: 'task',
    attemptId: `attempt:${n}`,
    status: 'succeeded',
    outputs: {},
    usage: { state: 'observed', source: 's', ...usage },
  })
  const summary = summarize(
    record([
      { type: 'admitted', at: '2026-11-06T00:00:00.000Z', caller: agent, specId: id('a'), source: { kind: 'direct-task' } },
      observed(1, { inputTokens: 100, cacheReadTokens: 60, cacheWriteTokens: 10, outputTokens: 7 }),
      observed(2, { inputTokens: 50, cacheReadTokens: 20, outputTokens: 3 }),
      observed(3, { inputTokens: 9, outputTokens: 1 }),
      { type: 'terminal', at: '2026-11-06T00:00:03.000Z', outcome: 'succeeded', reason: 'ok', results: {} },
    ]),
  )
  assert.deepEqual(summary.usage, {
    inputTokens: 159,
    cacheReadTokens: 80,
    cacheWriteTokens: 10,
    freshInputTokens: 60,
    outputTokens: 11,
    cacheReadShare: 80 / 150,
    observedAttempts: 3,
    unsplitAttempts: 1,
    unknownAttempts: 0,
  })
})

test('the cost estimate is totalled over the attempts that report it, and absent when none does', () => {
  const observed = (n: number, costUsd?: number): Unnumbered => ({
    type: 'observed',
    at: '2026-11-06T00:00:02.000Z',
    stepId: 'task',
    attemptId: `attempt:${n}`,
    status: 'succeeded',
    outputs: {},
    usage: { state: 'observed', inputTokens: 1, outputTokens: 1, source: 's', ...(costUsd === undefined ? {} : { costUsd }) },
  })
  const admitted: Unnumbered = { type: 'admitted', at: '2026-11-06T00:00:00.000Z', caller: agent, specId: id('a'), source: { kind: 'direct-task' } }
  assert.equal(summarize(record([admitted, observed(1, 0.5), observed(2), observed(3, 0.25)])).usage.costUsdEstimate, 0.75)
  assert.equal('costUsdEstimate' in summarize(record([admitted, observed(1)])).usage, false)
})

test('rate-limited attempts and the time waited for a slot are counted', () => {
  const dispatched = (n: number, waitedMs?: number): Unnumbered => ({
    type: 'dispatched',
    at: '2026-11-06T00:00:01.000Z',
    stepId: 'task',
    attemptId: `attempt:${n}`,
    executor: 'worker',
    capability: 'code-write',
    selected: 'w',
    candidates: [],
    inputs: {},
    ...(waitedMs === undefined ? {} : { waitedMs }),
  })
  const observed = (n: number, rateLimited?: boolean): Unnumbered => ({
    type: 'observed',
    at: '2026-11-06T00:00:02.000Z',
    stepId: 'task',
    attemptId: `attempt:${n}`,
    status: 'failed',
    outputs: {},
    usage: { state: 'unknown' },
    ...(rateLimited ? { rateLimited } : {}),
  })
  const admitted: Unnumbered = { type: 'admitted', at: '2026-11-06T00:00:00.000Z', caller: agent, specId: id('a'), source: { kind: 'direct-task' } }
  const limited = { ...observed(4), limited: true as const }
  const summary = summarize(
    record([admitted, dispatched(1, 1500), observed(1, true), dispatched(2, 500), observed(2, true), dispatched(3), observed(3), dispatched(4), limited]),
  )
  assert.equal(summary.waitedForSlotMs, 2000)
  assert.equal(summary.rateLimitedAttempts, 3)
  const none = summarize(record([admitted, dispatched(1), observed(1)]))
  assert.deepEqual([none.waitedForSlotMs, none.rateLimitedAttempts], [0, 0])
})

test('an automatic retry is no operator touch', () => {
  const summary = summarize(
    record([
      { type: 'admitted', at: '2026-11-06T00:00:00.000Z', caller: human, specId: id('a'), source: { kind: 'direct-task' } },
      { type: 'reopened', at: '2026-11-06T00:00:01.000Z', automatic: true, stepId: 'task', reason: 'checks failed' },
    ]),
  )
  assert.deepEqual(summary.touches, [])
})

const at = '2026-11-11T00:00:00.000Z'
type Fields = NonNullable<Extract<WorkEvent, { type: 'observed' }>['failure']>
const failedAttempt = (reason: string, failure?: Fields): Unnumbered => ({
  type: 'observed',
  at,
  stepId: 'task',
  attemptId: 'attempt:1',
  status: 'failed',
  outputs: {},
  usage: { state: 'unknown' },
  reason,
  ...(failure ? { failure } : {}),
})
const verdict = (result: 'inconclusive' | 'fail', reason: string, failure?: Fields): Unnumbered => ({
  type: 'verified',
  at,
  stepId: 'verify',
  attemptId: 'attempt:2',
  subject: id('b'),
  criteria: 'checks',
  verdict: result,
  reason,
  ...(failure ? { failure } : {}),
})
const held = (reason: string, awaiting?: string): Unnumbered => ({
  type: 'terminal',
  at,
  outcome: 'held',
  reason,
  results: {},
  ...(awaiting ? { awaiting } : {}),
})

function failures(
  events: Unnumbered[],
  expected: { event: string; kind: string; reason: string; failure?: Fields; outside?: string; unknown?: true; unrecorded?: true }[],
  outsideFailures: number,
  changeFailures: number,
  unknownFailures = 0,
  unrecordedFailures = 0,
): void {
  const summary = summarize(record(events))
  assert.deepEqual(summary, { ...summary, failures: expected, outsideFailures, changeFailures, unknownFailures, unrecordedFailures })
  assert.ok('outsideFailures' in summary && typeof summary.outsideFailures === 'number')
  assert.ok('changeFailures' in summary && typeof summary.changeFailures === 'number')
  assert.equal(summary.outsideFailures + summary.changeFailures + summary.unknownFailures + summary.unrecordedFailures, expected.length)
  assert.deepEqual(summarize(record(events)), summary, 'the same recorded events give the same classification')
}

const quota: Fields = { kind: 'quota' }
const unitX: Fields = { kind: 'check', check: 'unit', test: 'a.test.ts "x"' }

test('a failed attempt is classed by its failure fields; one without fields is unrecorded, whatever its reason says', () => {
  failures(
    [failedAttempt('anything', quota), failedAttempt('Your workspace is out of credits'), failedAttempt('tests failed: 3 assertions', { kind: 'adapter' })],
    [
      { event: 'observed#0', kind: 'attempt', reason: 'anything', failure: quota, outside: 'quota' },
      { event: 'observed#1', kind: 'attempt', reason: 'Your workspace is out of credits', unrecorded: true },
      { event: 'observed#2', kind: 'attempt', reason: 'tests failed: 3 assertions', failure: { kind: 'adapter' }, outside: 'adapter' },
    ],
    2,
    0,
    0,
    1,
  )
})

test('rewording a reason does not change the class: the fields decide', () => {
  const a = summarize(record([failedAttempt('hit the limit', quota), verdict('fail', 'unit red', unitX)]))
  const b = summarize(record([failedAttempt('totally different words', quota), verdict('fail', 'reported otherwise', unitX)]))
  assert.deepEqual(a.failures.map(failureClass), b.failures.map(failureClass))
  assert.deepEqual(a.failures.map(failureClass), ['quota', 'change:unit:a.test.ts "x"'])
})

test('signed-out, toolchain and a timed-out attempt are Outside causes by their kinds', () => {
  failures(
    [failedAttempt('r', { kind: 'signed-out' }), failedAttempt('r', { kind: 'toolchain' }), failedAttempt('r', { kind: 'timeout' })],
    [
      { event: 'observed#0', kind: 'attempt', reason: 'r', failure: { kind: 'signed-out' }, outside: 'signed-out' },
      { event: 'observed#1', kind: 'attempt', reason: 'r', failure: { kind: 'toolchain' }, outside: 'toolchain' },
      { event: 'observed#2', kind: 'attempt', reason: 'r', failure: { kind: 'timeout' }, outside: 'slow-host' },
    ],
    3,
    0,
  )
})

test('an attach failure is Outside; a check timeout verdict is a failure of the change unless the base fails it too', () => {
  const timeout: Fields = { kind: 'check', check: 'smoke', cause: 'timeout' }
  failures(
    [failedAttempt('x', { kind: 'attach' }), verdict('fail', 'failed: smoke (timed out after 600 s)', timeout)],
    [
      { event: 'observed#0', kind: 'attempt', reason: 'x', failure: { kind: 'attach' }, outside: 'attach' },
      { event: 'verified#1', kind: 'verdict', reason: 'failed: smoke (timed out after 600 s)', failure: timeout },
    ],
    1,
    1,
  )
})

test('a lost attempt is an Outside restart failure tied to its event', () => {
  const reason = 'the host stopped before the attempt reported'
  failures(
    [{ type: 'attempt-lost', at, stepId: 'task', attemptId: 'attempt:1', reason }],
    [{ event: 'attempt-lost#0', kind: 'attempt-lost', reason, failure: { kind: 'restart' }, outside: 'restart' }],
    1,
    0,
  )
})

test('a verdict with fields is a failure of the change, or load when its Verifier says the base fails it too; without fields it is unrecorded', () => {
  failures(
    [verdict('inconclusive', 'x', { kind: 'load', check: 'unit' }), verdict('fail', 'y', unitX), verdict('fail', 'the base fails it too (base abc)')],
    [
      { event: 'verified#0', kind: 'verdict', reason: 'x', failure: { kind: 'load', check: 'unit' }, outside: 'load' },
      { event: 'verified#1', kind: 'verdict', reason: 'y', failure: unitX },
      { event: 'verified#2', kind: 'verdict', reason: 'the base fails it too (base abc)', unrecorded: true },
    ],
    1,
    1,
    0,
    1,
  )
})

test('an inconclusive hold inherits the fields and class of its verdict', () => {
  const reason = 'inconclusive verification needs an operator decision: verify'
  const hold = { ...held(reason, 'verify'), hold: 'inconclusive' as const }
  failures(
    [verdict('inconclusive', 'z', { kind: 'load', check: 'unit' }), hold],
    [
      { event: 'verified#0', kind: 'verdict', reason: 'z', failure: { kind: 'load', check: 'unit' }, outside: 'load' },
      { event: 'terminal#1', kind: 'hold', reason, failure: { kind: 'load', check: 'unit' }, outside: 'load' },
    ],
    2,
    0,
  )
  failures(
    [verdict('inconclusive', 'z', unitX), hold],
    [
      { event: 'verified#0', kind: 'verdict', reason: 'z', failure: unitX },
      { event: 'terminal#1', kind: 'hold', reason, failure: unitX },
    ],
    0,
    2,
  )
  failures(
    [verdict('inconclusive', 'z'), hold],
    [
      { event: 'verified#0', kind: 'verdict', reason: 'z', unrecorded: true },
      { event: 'terminal#1', kind: 'hold', reason, unrecorded: true },
    ],
    0,
    0,
    0,
    2,
  )
})

test('a hold by repeated Outside failures carries its cause as a field', () => {
  const reason = 'step task held after 3 Outside failures in a row (last cause: quota): out of credits'
  failures([{ ...held(reason, 'task'), failure: quota } as Unnumbered], [{ event: 'terminal#0', kind: 'hold', reason, failure: quota, outside: 'quota' }], 1, 0)
})

test('awaiting approval after verification passed is normal flow', () => {
  failures([{ ...held('anything at all', 'accept'), hold: 'approval' } as Unnumbered], [], 0, 0)
})

test("failed publishes: a conflict is Outside; the check failed on the merge is the check's class; no fields is unknown", () => {
  const conflict = 'merge conflict with dev at 1289f26abcde: README.md'
  const docs: Fields = { kind: 'check', check: 'docs' }
  failures(
    [
      { type: 'effect-observed', at, stepId: 'publish', operationId: 'op:1', state: 'failed', rejected: 'conflict', reason: conflict },
      { type: 'effect-observed', at, stepId: 'publish', operationId: 'op:2', state: 'failed', rejected: 'merge-check', reason: 'r', failure: docs },
      { type: 'effect-observed', at, stepId: 'publish', operationId: 'op:3', state: 'failed', reason: 'publish failed unexpectedly' },
    ],
    [
      { event: 'effect-observed#0', kind: 'publish', reason: conflict, outside: 'conflict' },
      { event: 'effect-observed#1', kind: 'publish', reason: 'r', failure: docs },
      { event: 'effect-observed#2', kind: 'publish', reason: 'publish failed unexpectedly', unrecorded: true },
    ],
    1,
    1,
    0,
    1,
  )
})

for (const [reason, failure] of [
  ['Your workspace is out of credits', quota],
  ['tests failed: 3 assertions', undefined],
] as const) {
  const outside = failure ? 'quota' : 'unrecorded'
  test(`a human retry inherits the preceding ${outside} failure`, () => {
    const classification = failure ? { failure, outside: 'quota' as const } : { unrecorded: true as const }
    failures(
      [failedAttempt(reason, failure), { type: 'reopened', at, caller: human, stepId: 'task', reason: 'retried by the operator' }],
      [
        { event: 'observed#0', kind: 'attempt', reason, ...classification },
        { event: 'reopened#1', kind: 'touch', reason: 'retried by the operator', ...(failure ? { outside: 'quota' as const } : { unrecorded: true as const }) },
      ],
      failure ? 2 : 0,
      0,
      0,
      failure ? 0 : 2,
    )
  })
}

test('approving a base-fails-it-too inconclusive verdict costs an Outside operator touch', () => {
  failures(
    [
      verdict('inconclusive', 'x', { kind: 'load' }),
      { type: 'decided', at, caller: human, stepId: 'verify', decision: 'approved', reason: 'accept the base failure' },
    ],
    [
      { event: 'verified#0', kind: 'verdict', reason: 'x', failure: { kind: 'load' }, outside: 'load' },
      { event: 'decided#1', kind: 'touch', reason: 'accept the base failure', outside: 'load' },
    ],
    2,
    0,
  )
})

test('a clean run has no failures of either class', () => {
  failures(
    [
      { type: 'observed', at, stepId: 'task', attemptId: 'attempt:1', status: 'succeeded', outputs: {}, usage: { state: 'unknown' } },
      { type: 'terminal', at, outcome: 'succeeded', reason: 'ok', results: {} },
    ],
    [],
    0,
    0,
  )
})

test('an old record without fields (a cause, a rateLimited mark, a hold text) classes unrecorded and still summarizes', () => {
  const old = { ...failedAttempt('the site did not take the paste'), cause: 'attach', rateLimited: true } as Unnumbered
  const approval = held('verification passed; awaiting operator approval', 'accept')
  failures(
    [old, approval],
    [
      { event: 'observed#0', kind: 'attempt', reason: 'the site did not take the paste', unrecorded: true },
      { event: 'terminal#1', kind: 'hold', reason: 'verification passed; awaiting operator approval', unrecorded: true },
    ],
    0,
    0,
    0,
    2,
  )
})

test('a "no change" is placed by the controller\'s field, not by its text', () => {
  failures(
    [failedAttempt('no change: the working tree is the same', { kind: 'no-change' })],
    [{ event: 'observed#0', kind: 'attempt', reason: 'no change: the working tree is the same', failure: { kind: 'no-change' }, unknown: true }],
    0,
    0,
    1,
  )
})

// fclass-1: a failure class says what failed.
test('fclass-1: a docs-impact failure at publish and a hold after two failures take the class of their check', () => {
  const docs: Fields = { kind: 'check', check: 'docs' }
  assert.equal(failureClass({ kind: 'publish', failure: docs }), 'change:docs:')
  assert.equal(failureClass({ kind: 'verdict', failure: unitX }), 'change:unit:a.test.ts "x"')
  assert.equal(failureClass({ kind: 'verdict' }), 'change-verdict')
  const s = summarize(
    record(
      [
        { type: 'effect-observed', at, stepId: 'publish', operationId: 'op:1', state: 'failed', rejected: 'merge-check', reason: 'r', failure: docs },
        verdict('inconclusive', 'failed twice', unitX),
        { ...held('inconclusive verification needs an operator decision: verify', 'verify'), hold: 'inconclusive' } as Unnumbered,
      ] as Unnumbered[],
      'held',
    ),
  )
  assert.deepEqual(s.failures.map(failureClass), ['change:docs:', 'change:unit:a.test.ts "x"', 'change:unit:a.test.ts "x"'])
})

test('fclass-1: a hold that waits for the Approval of a Gate path change is no failure; it is counted apart', () => {
  const s = summarize(
    record([{ ...held('publish awaits operator approval: the change touches a gate path', 'publish'), hold: 'approval' } as Unnumbered], 'held'),
  )
  assert.deepEqual(s.failures, [])
  assert.equal(s.approvalHolds, 1)
})

test('speed-1: duration over succeeded Works gives median, p90, part medians and reopened share', () => {
  const min = (m: number) => new Date(Date.UTC(2026, 10, 6, 0, m, 0)).toISOString()
  const wDisp = (m: number, attemptId: string): Unnumbered => ({
    type: 'dispatched',
    at: min(m),
    stepId: 'task',
    attemptId,
    executor: 'worker',
    capability: 'code-write',
    selected: 'w',
    candidates: [],
    inputs: {},
  })
  const wObs = (m: number, attemptId: string): Unnumbered => ({
    type: 'observed',
    at: min(m),
    stepId: 'task',
    attemptId,
    status: 'succeeded',
    outputs: {},
    usage: { state: 'unknown' },
  })
  const vDisp = (m: number, attemptId: string): Unnumbered => ({
    type: 'dispatched',
    at: min(m),
    stepId: 'verify',
    attemptId,
    executor: 'verifier',
    capability: 'repo.checks',
    selected: 'v',
    candidates: [],
    inputs: {},
  })
  const vDone = (m: number, attemptId: string, v: 'pass' | 'fail'): Unnumbered => ({
    type: 'verified',
    at: min(m),
    stepId: 'verify',
    attemptId,
    subject: id('b'),
    criteria: 'c',
    verdict: v,
    reason: v,
  })
  const effIn = (m: number, operationId: string): Unnumbered => ({
    type: 'effect-intended',
    at: min(m),
    stepId: 'publish',
    operationId,
    capability: 'git.publish',
    subject: id('b'),
    params: {},
    provider: { ref: 'p', version: '1' },
  })
  const effOut = (m: number, operationId: string): Unnumbered => ({
    type: 'effect-observed',
    at: min(m),
    stepId: 'publish',
    operationId,
    state: 'applied',
    reason: 'merged',
  })
  const adm = (m: number): Unnumbered => ({
    type: 'admitted',
    at: min(m),
    caller: agent,
    specId: id('a'),
    source: { kind: 'direct-task' },
  })
  const term = (m: number, outcome: 'succeeded' | 'failed'): Unnumbered => ({
    type: 'terminal',
    at: min(m),
    outcome,
    reason: outcome,
    results: {},
  })

  // 10 minutes: wait 1, worker 4, verify 3, effect 2
  const r10 = record([adm(0), wDisp(1, 'a1'), wObs(5, 'a1'), vDisp(5, 'v1'), vDone(8, 'v1', 'pass'), effIn(8, 'o1'), effOut(10, 'o1'), term(10, 'succeeded')])
  // 12 minutes: wait 2, worker 5, verify 4, effect 1
  const r12 = record([adm(0), wDisp(2, 'a1'), wObs(7, 'a1'), vDisp(7, 'v1'), vDone(11, 'v1', 'pass'), effIn(11, 'o1'), effOut(12, 'o1'), term(12, 'succeeded')])
  // 30 minutes (reopened): wait 3, worker 10+5=15, verify 6+3=9, effect 3
  const r30 = record([
    adm(0),
    wDisp(3, 'a1'),
    wObs(13, 'a1'),
    vDisp(13, 'v1'),
    vDone(19, 'v1', 'fail'),
    { type: 'reopened', at: min(19), automatic: true, stepId: 'task', reason: 'retry' },
    wDisp(19, 'a2'),
    wObs(24, 'a2'),
    vDisp(24, 'v2'),
    vDone(27, 'v2', 'pass'),
    effIn(27, 'o1'),
    effOut(30, 'o1'),
    term(30, 'succeeded'),
  ])
  // Failed Work (100 min) must be excluded.
  const rFailed = record([adm(0), wDisp(1, 'a1'), wObs(100, 'a1'), term(100, 'failed')], 'failed')

  assert.deepEqual(duration([r10, r12, r30, rFailed]), {
    works: 3,
    medianMinutes: 12,
    p90Minutes: 30,
    parts: {
      firstDispatchWaitMinutes: 2,
      workerAttemptsMinutes: 5,
      verifyAttemptsMinutes: 4,
      effectMinutes: 2,
    },
    reopenedShare: 1 / 3,
  })

  assert.deepEqual(duration([rFailed]), {
    works: 0,
    medianMinutes: 'unknown',
    p90Minutes: 'unknown',
    parts: {
      firstDispatchWaitMinutes: 'unknown',
      workerAttemptsMinutes: 'unknown',
      verifyAttemptsMinutes: 'unknown',
      effectMinutes: 'unknown',
    },
    reopenedShare: 'unknown',
  })
})
