import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FailureFields } from '../src/failure.ts'
import { failureClass } from '../src/failures.ts'
import { attemptCause, outsideCause, outsideNext, type OutsideRun } from '../src/outside.ts'
import type { WorkEvent } from '../src/record.ts'

const outsideRun = (events: readonly WorkEvent[], stepId: string): { count: number } & Partial<OutsideRun> =>
  events.reduce<OutsideRun | undefined>((run, event) => outsideNext(run, event, stepId), undefined) ?? { count: 0 }

const kinds: [FailureFields['kind'], string | undefined][] = [
  ['quota', 'quota'],
  ['signed-out', 'signed-out'],
  ['toolchain', 'toolchain'],
  ['adapter', 'adapter'],
  ['restart', 'restart'],
  ['conflict', 'conflict'],
  ['load', 'load'],
  ['attach', 'attach'],
  ['timeout', 'slow-host'],
  ['check', undefined],
  ['no-change', undefined],
]

test('a failure kind is its Outside cause; a check or a no-change is not Outside', () => {
  for (const [kind, cause] of kinds) assert.equal(outsideCause({ kind }), cause, kind)
  assert.equal(outsideCause(undefined), undefined)
  assert.equal(attemptCause(undefined), 'unrecorded', 'no fields: unrecorded')
  assert.equal(attemptCause({ kind: 'check', check: 'unit' }), 'unknown')
  assert.equal(attemptCause({ kind: 'quota' }), 'quota')
})

test('a verdict is Outside only when its Verifier says load, whatever the check or test is named', () => {
  assert.equal(outsideCause({ kind: 'load', check: 'unit' }, 'verdict'), 'load')
  assert.equal(outsideCause({ kind: 'check', check: 'unit', test: 'workers-quota.test.ts "a Worker out of credits is skipped"' }, 'verdict'), undefined)
  assert.equal(outsideCause({ kind: 'check', check: 'smoke', cause: 'timeout' }, 'verdict'), undefined, 'a check timeout is a failure of the change')
  assert.equal(outsideCause({ kind: 'quota' }, 'verdict'), undefined)
  assert.equal(outsideCause({ kind: 'attach' }, 'verdict'), undefined)
})

const at = '2026-11-14T00:00:00Z'
const lost = (stepId = 'task') => ({ type: 'attempt-lost', stepId, attemptId: 'attempt:x', reason: 'the host stopped before the attempt reported' }) as never
const limited = (stepId = 'task') =>
  ({
    type: 'observed',
    stepId,
    attemptId: 'attempt:x',
    status: 'failed',
    outputs: {},
    reason: 'out of credits',
    usage: { state: 'unknown' },
    limited: true,
    failure: { kind: 'quota' },
  }) as never
const finished = (status: 'succeeded' | 'failed', stepId = 'task') =>
  ({ type: 'observed', stepId, attemptId: 'attempt:x', status, outputs: {}, usage: { state: 'unknown' } }) as never
const dispatchedEvent = (stepId = 'task') => ({ type: 'dispatched', stepId, attemptId: 'attempt:x' }) as never
const seq = (events: unknown[]) => events.map((e, seq) => ({ ...(e as object), seq, at })) as never

test('outsideRun counts the Outside failures in a row on a step and names the last cause', () => {
  assert.deepEqual(outsideRun(seq([lost(), dispatchedEvent(), lost(), dispatchedEvent(), limited()]), 'task'), {
    count: 3,
    cause: 'quota',
    reason: 'out of credits',
  })
  assert.equal(outsideRun(seq([lost(), lost()]), 'task').count, 2)
  assert.equal(outsideRun(seq([lost(), lost('other'), lost()]), 'task').count, 2, 'another step does not count or reset')
})

test('an attempt that finishes resets the count, however it ended', () => {
  for (const status of ['succeeded', 'failed'] as const) {
    assert.equal(outsideRun(seq([lost(), lost(), finished(status), lost()]), 'task').count, 1, status)
  }
  assert.equal(
    outsideRun(seq([lost(), lost(), { type: 'reopened', stepId: 'task', reason: 'retry', reset: ['task'] }, lost()]), 'task').count,
    1,
    'a human retry starts again',
  )
})

const attached = (reason: string, failure?: FailureFields, cause?: 'attach') =>
  ({
    type: 'observed',
    stepId: 'task',
    attemptId: 'attempt:x',
    status: 'failed',
    outputs: {},
    reason,
    usage: { state: 'unknown' },
    ...(failure ? { failure } : {}),
    ...(cause ? { cause } : {}),
  }) as never

test('attach failures with the attach field count toward the hold; the words and an old `cause` do not', () => {
  const reworded = 'the site did not take the pasted input'
  const text = 'chatgpt: attach text failed: the attachment was still being added after 1500 ms (x)'
  assert.deepEqual(
    outsideRun(seq([attached(reworded, { kind: 'attach' }), attached(reworded, { kind: 'attach' }), attached(reworded, { kind: 'attach' })]), 'task'),
    { count: 3, cause: 'attach', reason: reworded },
  )
  assert.equal(outsideRun(seq([attached(text), attached(text)]), 'task').count, 0, 'the old words are not read')
  assert.equal(outsideRun(seq([attached(reworded, undefined, 'attach')]), 'task').count, 0, "an old record's cause is not read")
  assert.equal(
    outsideRun(seq([attached(reworded, { kind: 'attach' }), attached('tests failed', { kind: 'check', check: 'unit' })]), 'task').count,
    0,
    'a failure of another kind resets',
  )
})

test('wfail-1: the kinds site and process are accepted; site is Outside and account-retryable, process is a Process failure that goes to another Provider', async () => {
  const { failureSchema } = await import('../src/failure.ts')
  const { isAccountRetryableOutside } = await import('../src/outside.ts')
  for (const kind of ['site', 'process']) assert.equal(failureSchema.safeParse({ kind }).success, true, kind)
  assert.equal(outsideCause({ kind: 'site' }), 'site')
  assert.equal(outsideCause({ kind: 'process' }), 'process')
  assert.equal(attemptCause({ kind: 'process' }), 'process')
  assert.equal(isAccountRetryableOutside('site'), true)
  assert.equal(isAccountRetryableOutside('process'), true) // wfail-3: on another Provider
})

test('signretry-1: signed-out is account-retryable and excludes only the failed Account, not its Provider', async () => {
  const { isAccountRetryableOutside } = await import('../src/outside.ts')
  const { failedOutsideAccounts } = await import('../src/controller-helpers.ts')
  assert.equal(isAccountRetryableOutside('signed-out'), true)
  const record = {
    id: 'w1',
    state: { status: 'running', steps: {} },
    events: [
      { type: 'dispatched', at: '2026-01-01T00:00:00Z', stepId: 'implement', attemptId: 'a1', executor: 'worker', selected: 'alpha/one' },
      {
        type: 'observed',
        at: '2026-01-01T00:00:01Z',
        stepId: 'implement',
        attemptId: 'a1',
        status: 'failed',
        reason: 'signed out',
        failure: { kind: 'signed-out' },
      },
    ],
  } as unknown as Parameters<typeof failedOutsideAccounts>[0]
  assert.deepEqual([...failedOutsideAccounts(record, 'implement', ['alpha/one', 'alpha/two', 'beta/one'])], ['alpha/one'])
})

test("lockkind-1: locked is an Outside cause that excludes the failed Account and every other Account of its Provider for the step, and leaves another Provider's Account", async () => {
  const { failureSchema } = await import('../src/failure.ts')
  const { isAccountRetryableOutside } = await import('../src/outside.ts')
  const { failedOutsideAccounts } = await import('../src/controller-helpers.ts')
  assert.equal(failureSchema.safeParse({ kind: 'locked' }).success, true)
  assert.equal(outsideCause({ kind: 'locked' }), 'locked')
  assert.equal(attemptCause({ kind: 'locked' }), 'locked')
  assert.equal(isAccountRetryableOutside('locked'), true)
  const record = {
    id: 'w1',
    state: { status: 'running', steps: {} },
    events: [
      { type: 'dispatched', at: '2026-01-01T00:00:00Z', stepId: 'implement', attemptId: 'a1', executor: 'worker', selected: 'alpha/one' },
      {
        type: 'observed',
        at: '2026-01-01T00:00:01Z',
        stepId: 'implement',
        attemptId: 'a1',
        status: 'failed',
        reason: 'This service has been disabled in this account for violation of Terms of Service',
        failure: { kind: 'locked' },
      },
    ],
  } as unknown as Parameters<typeof failedOutsideAccounts>[0]
  assert.deepEqual([...failedOutsideAccounts(record, 'implement', ['alpha/one', 'alpha/two', 'beta/one'])], ['alpha/one', 'alpha/two'])
})

test('i-38: a check failure with cause base-broken on a verdict is the Outside cause base-broken and has its own class', () => {
  const failure = { kind: 'check', check: 'unit', cause: 'base-broken' } as const
  assert.equal(outsideCause(failure, 'verdict'), 'base-broken')
  assert.equal(outsideCause({ kind: 'check', check: 'unit', cause: 'timeout' }, 'verdict'), undefined)
  assert.equal(outsideCause({ kind: 'check', check: 'unit' }, 'verdict'), undefined)
  assert.equal(failureClass({ kind: 'verdict', failure, outside: 'base-broken' }), 'base-broken')
})
