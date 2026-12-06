/** failures.ts: one place that places a failure's cause and class, and one meaning of flaky. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkEvent, WorkRecord } from '../src/record.ts'
import { classify, flaky, isChangeFailure } from '../src/failures.ts'
import { laterPasses } from '../src/later-pass.ts'

const id = (c: string) => `sha256:${c.repeat(64)}`
type Unnumbered = WorkEvent extends infer E ? (E extends WorkEvent ? Omit<E, 'seq'> : never) : never
const at = '2026-11-17T00:00:00.000Z'
const build = (events: Unnumbered[], workId = 'work:1', status = 'failed'): WorkRecord =>
  ({
    id: workId,
    events: events.map((e, seq) => ({ ...e, seq }) as WorkEvent),
    state: { status, specId: id('a'), criteria: {}, steps: {}, effects: {}, results: {} },
  }) as unknown as WorkRecord
const admitted: Unnumbered = { type: 'admitted', at, caller: { type: 'agent', operatorId: 't' }, specId: id('a'), source: { kind: 'direct-task' } }
const failure = { kind: 'check', check: 'unit', test: 'a.test.ts "x"' }
const verified = (verdict: 'pass' | 'fail', verdictId: string, subject: string, extra: object = {}): Unnumbered =>
  ({
    type: 'verified',
    at,
    stepId: 'checks',
    attemptId: 'attempt:v',
    subject,
    criteria: 'c',
    verdict,
    reason: verdict,
    verdictId,
    ...(verdict === 'fail' ? { failure } : {}),
    ...extra,
  }) as Unnumbered

test('flaky has one meaning: the Verifier re-run and another Work passing the same tree both place the same class', () => {
  const viaRerun = build([admitted, verified('fail', id('1'), id('c')), verified('pass', id('2'), id('c'), { rerunOf: id('1') })])
  const failed = build([admitted, verified('fail', id('1'), id('c'))])
  const passed = build(
    [admitted, verified('pass', id('2'), id('c'))].map((e) => ({ ...e, at: '2026-11-17T01:00:00.000Z' }) as Unnumbered),
    'work:2',
    'succeeded',
  )
  assert.equal(flaky(viaRerun, 1), 'rerun')
  assert.equal(flaky(failed, 1), undefined)
  assert.equal(flaky(failed, 1, laterPasses([failed, passed])), 'other-pass')
  const a = classify(viaRerun)[0]!
  const b = classify(failed, laterPasses([failed, passed]))[0]!
  assert.deepEqual([a.kind, a.cause, a.class], ['verdict', 'flaky', 'flaky:unit:a.test.ts "x"'])
  assert.deepEqual([b.kind, b.cause, b.class], [a.kind, a.cause, a.class])
})

test('classify places a cause per failure: change, Outside, unrecorded, unknown; isChangeFailure reads it', () => {
  const change = build([admitted, verified('fail', id('1'), id('c'))])
  assert.deepEqual(
    classify(change).map((f) => [f.cause, f.class]),
    [['change', 'change:unit:a.test.ts "x"']],
  )
  assert.equal(isChangeFailure(change), true)
  const lost = build([admitted, { type: 'attempt-lost', at, stepId: 'task', attemptId: 'a', reason: 'host restarted' } as Unnumbered])
  assert.deepEqual(
    classify(lost).map((f) => [f.cause, f.class]),
    [['restart', 'restart']],
  )
  assert.equal(isChangeFailure(lost), false)
  const bare = build([admitted, verified('fail', id('1'), id('c'), { failure: undefined })])
  assert.deepEqual(
    classify(bare).map((f) => f.cause),
    ['unrecorded'],
  )
  const odd = build([
    admitted,
    { type: 'observed', at, stepId: 'task', attemptId: 'a', status: 'failed', outputs: {}, reason: 'x', failure: { kind: 'check' } } as Unnumbered,
  ])
  assert.deepEqual(
    classify(odd).map((f) => [f.cause, f.class]),
    [['unknown', 'unknown']],
  )
  assert.equal(isChangeFailure(build([admitted], 'work:3', 'succeeded')), false)
})

test('flaky is read from the structured `flaky` field, never from a reason text', () => {
  const words = 'flaky: failed (x) then passed on the same change (flaky)'
  // a re-run pass marked by the field names the first run
  const byField = build([admitted, verified('fail', id('1'), id('c')), verified('pass', id('2'), id('c'), { flaky: { firstRun: id('1') } })])
  assert.equal(flaky(byField, 1), 'rerun')
  assert.equal(classify(byField)[0]!.cause, 'flaky')
  // the Verifier's own re-run: the pass itself says which checks failed first
  const own = build([admitted, verified('pass', id('2'), id('c'), { flaky: { checks: ['unit'] } })], 'work:1', 'succeeded')
  assert.equal(flaky(own, 1), 'rerun')
  // a reason that only contains the English words is not flaky
  const text = build([admitted, verified('fail', id('1'), id('c'), { reason: words }), verified('pass', id('2'), id('c'), { reason: words })])
  assert.equal(flaky(text, 1), undefined)
  assert.equal(flaky(text, 2), undefined)
  assert.equal(classify(text)[0]!.cause, 'change')
})
