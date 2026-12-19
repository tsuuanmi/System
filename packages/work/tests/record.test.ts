/** The next-move decision at the points a Host could have stopped: states the controller tests cannot reach without killing it. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fold, nextMove, type Admitted, type WorkEvent, type WorkRecord } from '../src/record.ts'
import { workflows } from '../src/workflows.ts'

const at = '2026-12-19T00:00:00.000Z'
const BASE = 'a'.repeat(40)
const CANDIDATE = 'c'.repeat(40)
const base = { repository: '/repo', commit: BASE, tree: 'b'.repeat(40) }
const change = { repository: '/repo', commit: CANDIDATE, tree: 'd'.repeat(40), parent: BASE }
const check = { name: 'check', run: 'node --test', timeoutSeconds: 60 }

const admitted: Admitted = { type: 'admitted', at, key: 'k', request: 'r', workflow: workflows.develop!, repository: '/repo', base, task: 'sha256:task', check }
const dispatched = (step: string): Later => ({ type: 'dispatched', at, step, attempt: `w.${step}.1`, ...(step === 'implement' ? { worker: 'claude-code/1' } : {}) })
const observed: Later = { type: 'observed', at, step: 'implement', attempt: 'w.implement.1', status: 'succeeded', change }
const verified = (verdict: 'pass' | 'fail'): Later => ({
  type: 'verified',
  at,
  step: 'check',
  attempt: 'w.check.1',
  verdict,
  subject: CANDIDATE,
  name: 'check',
  run: 'node --test',
  exitCode: verdict === 'pass' ? 0 : 1,
  signal: null,
  timedOut: false,
  durationMs: 10,
})
const integrated: Later = { type: 'integrated', at, branch: 'system/w', commit: CANDIDATE }

type Later = Exclude<WorkEvent, Admitted>
const work = (...events: Later[]): WorkRecord => ({ id: 'w', events: [admitted, ...events] })
const move = (...events: Later[]) => nextMove(fold(work(...events)))

test('each point of a develop Work has exactly one next move', () => {
  assert.deepEqual(move(), { kind: 'worker', step: 'implement', capabilities: ['develop.implement'], attempt: 'w.implement.1', tried: [] })
  // A Worker that was out of quota leaves the step open for another one; any other failure ends the Work.
  const away: Later = { type: 'observed', at, step: 'implement', attempt: 'w.implement.1', status: 'failed', reason: 'out of quota', unavailable: 'quota' }
  assert.deepEqual(move(dispatched('implement'), away), { kind: 'worker', step: 'implement', capabilities: ['develop.implement'], attempt: 'w.implement.2', tried: ['claude-code/1'] })
  assert.deepEqual(move(dispatched('implement'), { ...away, unavailable: undefined }), { kind: 'finish', status: 'failed', reason: 'step implement failed: out of quota' })
  assert.deepEqual(move(dispatched('implement')), { kind: 'wait', step: 'implement' })
  assert.deepEqual(move(dispatched('implement'), observed), { kind: 'check', step: 'check', attempt: 'w.check.1', subject: change })
  assert.deepEqual(move(dispatched('implement'), observed, dispatched('check')), { kind: 'wait', step: 'check' })
  const checked = [dispatched('implement'), observed, dispatched('check'), verified('pass')]
  assert.deepEqual(move(...checked), { kind: 'integrate', candidate: change })
  assert.deepEqual(move(...checked, integrated), { kind: 'finish', status: 'succeeded' })
  assert.deepEqual(move(...checked, integrated, { type: 'terminal', at, status: 'succeeded' }), { kind: 'none' })
})

test('an Attempt the Host stopped under ends the Work, whichever step it was in, and a lost Check leaves no Verdict', () => {
  assert.deepEqual(move(dispatched('implement'), { type: 'attempt-lost', at, step: 'implement', attempt: 'w.implement.1' }), {
    kind: 'finish',
    status: 'failed',
    reason: 'the Host stopped while the Attempt was running',
  })
  const lost = work(dispatched('implement'), observed, dispatched('check'), { type: 'attempt-lost', at, step: 'check', attempt: 'w.check.1' })
  assert.deepEqual(nextMove(fold(lost)), { kind: 'finish', status: 'failed', reason: 'the Check gave no Verdict: the Host stopped while the Attempt was running' })
  assert.equal(fold(lost).view.check, undefined)
  assert.equal(fold(lost).view.steps[1]!.attempts[0]!.status, 'lost')
})
