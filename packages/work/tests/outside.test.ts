import assert from 'node:assert/strict'
import { test } from 'node:test'
import { attemptCause, outsideCause, outsideNext, type OutsideRun } from '../src/outside.ts'
import type { WorkEvent } from '../src/record.ts'

const outsideRun = (events: readonly WorkEvent[], stepId: string): { count: number } & Partial<OutsideRun> =>
  events.reduce<OutsideRun | undefined>((run, event) => outsideNext(run, event, stepId), undefined) ?? { count: 0 }

test('the real reasons of 2026-11-10/11 classify', () => {
  assert.equal(outsideCause('Your workspace is out of credits'), 'quota')
  assert.equal(outsideCause('the host stopped before the attempt reported'), 'restart')
  assert.equal(outsideCause('merge conflict with dev at 1289f26abcde: README.md'), 'conflict')
  assert.equal(outsideCause('the base fails it too (base abc)'), 'load')
  assert.equal(outsideCause('timed out after 300 s'), 'slow-host')
  assert.equal(outsideCause('retried by the operator'), undefined)
  assert.equal(outsideCause('tests failed: 3 assertions'), undefined)
  assert.equal(outsideCause(''), undefined)
  assert.equal(attemptCause('tests failed: 3 assertions'), 'unknown')
  assert.equal(attemptCause('out of credits'), 'quota')
})

const at = '2026-11-14T00:00:00Z'
const lost = (stepId = 'task') => ({ type: 'attempt-lost', stepId, attemptId: 'attempt:x', reason: 'the host stopped before the attempt reported' }) as never
const limited = (stepId = 'task') => ({ type: 'observed', stepId, attemptId: 'attempt:x', status: 'failed', outputs: {}, reason: 'out of credits', usage: { state: 'unknown' }, limited: true }) as never
const finished = (status: 'succeeded' | 'failed', stepId = 'task') => ({ type: 'observed', stepId, attemptId: 'attempt:x', status, outputs: {}, usage: { state: 'unknown' } }) as never
const dispatchedEvent = (stepId = 'task') => ({ type: 'dispatched', stepId, attemptId: 'attempt:x' }) as never
const seq = (events: unknown[]) => events.map((e, seq) => ({ ...(e as object), seq, at })) as never

test('outsideRun counts the Outside failures in a row on a step and names the last cause', () => {
  assert.deepEqual(outsideRun(seq([lost(), dispatchedEvent(), lost(), dispatchedEvent(), limited()]), 'task'), { count: 3, cause: 'quota', reason: 'out of credits' })
  assert.equal(outsideRun(seq([lost(), lost()]), 'task').count, 2)
  assert.equal(outsideRun(seq([lost(), lost('other'), lost()]), 'task').count, 2, 'another step does not count or reset')
})

test('an attempt that finishes resets the count, however it ended', () => {
  for (const status of ['succeeded', 'failed'] as const) {
    assert.equal(outsideRun(seq([lost(), lost(), finished(status), lost()]), 'task').count, 1, status)
  }
  assert.equal(outsideRun(seq([lost(), lost(), { type: 'reopened', stepId: 'task', reason: 'retry', reset: ['task'] }, lost()]), 'task').count, 1, 'a human retry starts again')
})

test('the reason of a hold by the count is an Outside failure of its last cause', () => {
  assert.equal(outsideCause('step task held after 3 Outside failures in a row (last cause: restart): the host stopped before the attempt reported'), 'restart')
  assert.equal(outsideCause('step task held after 3 Outside failures in a row (last cause: quota): out of credits'), 'quota')
})

const ATTACH = 'chatgpt: attach text failed: neither the text nor one named attachment was found after 1500 ms (x)'
const STILL = 'chatgpt: attach text failed: the attachment was still being added after 1500 ms (x)'

test('a web attempt that failed attaching its input is an Outside failure', () => {
  assert.equal(outsideCause(ATTACH), 'attach')
  assert.equal(outsideCause(STILL), 'attach')
  assert.equal(outsideCause('Your workspace is out of credits; attach text failed'), 'quota', 'quota stays first')
})

test('a check timeout is a failure of the change, unless the base fails it too', () => {
  const timeout = 'failed: smoke: timed out after 120000ms while running restart'
  assert.equal(outsideCause(timeout, 'verdict'), undefined)
  assert.equal(outsideCause('failed: smoke (timed out after 600 s)', 'verdict'), undefined)
  assert.equal(outsideCause(`smoke: the base fails it too (base abc), also on a re-run once; failed on the change: ${timeout}`, 'verdict'), 'load')
  assert.equal(outsideCause('timed out after 300 s'), 'slow-host', 'an attempt that timed out is still slow-host')
})

test('outsideRun counts a failed attach attempt, and a failure of another reason resets', () => {
  const failedWith = (reason: string) => ({ type: 'observed', stepId: 'task', attemptId: 'attempt:x', status: 'failed', outputs: {}, reason, usage: { state: 'unknown' } }) as never
  assert.deepEqual(outsideRun(seq([failedWith(ATTACH), failedWith(ATTACH)]), 'task'), { count: 2, cause: 'attach', reason: ATTACH })
  assert.equal(outsideRun(seq([failedWith(ATTACH), failedWith('tests failed')]), 'task').count, 0)
})

test('a verdict reason is Outside only by its Verifier marker, whatever a test is named', () => {
  const smoke = 'failed: smoke: timed out after 600 s while running smoke.test.ts "work wait survives a Host restart"'
  const quota = 'failed: unit: workers-quota.test.ts "a Worker out of credits is skipped": boom'
  for (const reason of [smoke, quota]) {
    assert.equal(outsideCause(reason, 'verdict'), undefined, reason)
    assert.equal(outsideCause(reason), undefined, 'a check failure is not a Worker attempt reason')
  }
  assert.equal(outsideCause('unit: the base fails it too (base abc)', 'verdict'), 'load')
  assert.equal(outsideCause('out of credits', 'verdict'), undefined)
})

test('the quota class is limits.ts\'s one list (cls-4): the lim-1 reason classes as quota, a verdict\'s never', () => {
  const reason = "claude-code/c4 exit 1: You've hit your 5-hour limit · resets 6pm (Asia/Ho_Chi_Minh)"
  assert.equal(outsideCause(reason), 'quota')
  assert.equal(attemptCause(reason), 'quota')
  assert.equal(outsideCause(reason, 'verdict'), undefined)
  assert.equal(attemptCause('429 too many requests'), 'quota')
})

// cause-1: a port's `cause` decides first; the reason's words are only the fallback for events without one.
test('a recorded cause classifies whatever the reason says; an event without one keeps the text rule', () => {
  assert.equal(outsideCause('the site refused the paste', undefined, 'attach'), 'attach')
  assert.equal(attemptCause('the site refused the paste', 'attach'), 'attach')
  assert.equal(outsideCause('refused to merge into dev: README.md', undefined, 'conflict'), 'conflict')
  assert.equal(outsideCause('smoke: red on the base as well', 'verdict', 'load'), 'load')
  assert.equal(outsideCause('smoke: red on the base as well', 'verdict'), undefined)
  assert.equal(outsideCause('smoke: red on the base as well', 'verdict', 'attach'), undefined, 'a verdict is Outside only by the Verifier\'s marker')
  assert.equal(outsideCause(ATTACH), 'attach', 'old text, no cause')
  assert.equal(outsideCause('merge conflict with dev at abc: README.md'), 'conflict')
  assert.equal(outsideCause('x: the base fails it too (base abc)', 'verdict'), 'load')
})

const attached = (reason: string, cause?: 'attach') => ({ type: 'observed', stepId: 'task', attemptId: 'attempt:x', status: 'failed', outputs: {}, reason, usage: { state: 'unknown' }, ...(cause ? { cause } : {}) }) as never

test('reworded attach failures with a cause count toward the hold; old ones count by text', () => {
  const reworded = 'the site did not take the pasted input'
  assert.deepEqual(outsideRun(seq([attached(reworded, 'attach'), attached(reworded, 'attach'), attached(reworded, 'attach')]), 'task'), { count: 3, cause: 'attach', reason: reworded })
  assert.equal(outsideRun(seq([attached(reworded), attached(reworded)]), 'task').count, 0, 'no cause and no old text: not Outside')
  assert.equal(outsideRun(seq([attached(ATTACH), attached(STILL), attached(ATTACH)]), 'task').count, 3, 'old records by text')
})

test('a step failing with an Account signed-out text is an Outside failure with cause signed-out (authgate-1)', () => {
  for (const reason of ['exit 1: authentication failed or timed out', 'Authentication required', 'Invalid API key · Please run /login', 'Not logged in']) {
    assert.equal(outsideCause(reason), 'signed-out', reason)
    assert.equal(attemptCause(reason), 'signed-out', reason)
  }
  assert.equal(outsideCause('tests failed: authentication tests'), undefined)
  assert.equal(outsideCause('exit 1: authentication failed or timed out', 'verdict'), undefined, 'a verdict is Outside only by its marker')
})

test('Antigravity start-up toolchain and adapter failures classify as Outside causes toolchain and adapter (agyf-1)', () => {
  for (const reason of [
    'Node 24 ... and corepack/pnpm are not accessible inside the sandbox',
    'only /usr/bin/node v10.19.0 is present',
    'The sandbox has only Node 10.19',
  ]) {
    assert.equal(outsideCause(reason), 'toolchain', reason)
    assert.equal(attemptCause(reason), 'toolchain', reason)
    assert.equal(outsideCause(reason, 'verdict'), undefined, 'a verdict is Outside only by its marker')
  }
  for (const reason of [
    'agy denied read_file (headless mode cannot prompt) and ended with no response',
    'agy denied write_file (headless mode cannot prompt) and ended with no response',
    'invalid structured final result: not JSON',
    'invalid model selection',
  ]) {
    assert.equal(outsideCause(reason), 'adapter', reason)
    assert.equal(attemptCause(reason), 'adapter', reason)
    assert.equal(outsideCause(reason, 'verdict'), undefined, 'a verdict is Outside only by its marker')
  }
  assert.equal(outsideCause('failed: unit: a.test.ts "x": invalid model selection'), undefined)
})
