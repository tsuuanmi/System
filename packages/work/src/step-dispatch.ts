/** One turn of a drive: the next move of the Work, and the dispatch of each ready step to its Worker, verify or effect path. */
import { acceptMove, nextMove, retryMove } from './next-move.ts'
import { TERMINAL, type WorkRecord } from './record.ts'
import { isEffectStep, isVerifyStep, isWorkerStep } from './workflow.ts'
import { runEffect } from './effects-run.ts'
import { runVerifier } from './verifier-attempt.ts'
import { dispatchWorker, executeWorker, observeWorker } from './worker-attempt.ts'
import type { Core, Turn } from './controller-types.ts'
import type { QuotaReading } from './headroom.ts'
import { attemptTurn } from './controller-helpers.ts'

/** In the lane: dispatch every ready step that can start now, in Workflow file order. */
export async function step(core: Core, record: WorkRecord, busy: boolean, readings?: ReadonlyMap<string, QuotaReading>): Promise<Turn> {
  const spec = core.specOf(record)
  const epoch = core.epoch
  const retry = busy ? undefined : retryMove(record, spec)
  // A reopening that rests on a failed effect stores its verdict first.
  if (retry) record = await core.append(record, retry.verdict ? { ...retry.event, failure: await core.specs.putVerdict(retry.verdict) } : retry.event)
  const move = nextMove(record, spec, busy)
  if (move.move === 'wait') return { record, settles: [], waiting: true, epoch }
  if (move.move === 'finish') return { record: await core.finish(record, move.outcome, move.reason, move), settles: [], epoch }
  if (move.move === 'skip') {
    for (const { stepId, reason } of move.steps) record = await core.append(record, { type: 'skipped', stepId, reason })
    return step(core, record, busy, readings)
  }
  const settles: (() => Promise<WorkRecord>)[] = []
  let waiting = false
  for (const next of move.steps) {
    let turn: Turn
    // Draining: an attempt is what an upgrade waits for, so none begins; accepting is no attempt.
    if (core.draining && (isWorkerStep(next) || isVerifyStep(next) || isEffectStep(next))) {
      waiting = true
      continue
    }
    if (core.workersHeld && isWorkerStep(next)) {
      waiting = true
      continue
    }
    if (isWorkerStep(next)) {
      const dispatched = await dispatchWorker(core, record, next, readings)
      record = dispatched.record
      if (dispatched.blocked) {
        waiting = true
        continue
      }
      const { attempt } = dispatched
      turn = attemptTurn(
        core,
        dispatched.record,
        attempt &&
          (async () => {
            try {
              const execution = await executeWorker(core, attempt)
              return await core.lane(`worker:observe ${attempt.attemptId}`, () => observeWorker(core, attempt, execution, spec))
            } finally {
              core.slots.release(attempt.worker.ref, attempt.attemptId)
            }
          }),
      )
    } else if (isVerifyStep(next)) {
      const verifying = await runVerifier(core, record, next)
      if (!verifying) {
        waiting = true
        continue
      }
      turn = verifying
    } else if (isEffectStep(next)) {
      turn = await runEffect(core, record, spec, next)
    } else {
      // Accepting decides the Work: only when nothing else is running or was started.
      if (busy || settles.length || waiting) {
        waiting = true
        continue
      }
      const accepted = acceptMove(record, spec, next)
      return { record: await core.finish(record, accepted.outcome, accepted.reason, accepted), settles, epoch }
    }
    record = turn.record
    settles.push(...turn.settles)
    if (TERMINAL.has(record.state.status)) return { record, settles, epoch }
  }
  return { record, settles, waiting: !settles.length && (waiting || busy), epoch }
}
