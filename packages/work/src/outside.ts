/**
 * Whether a recorded failure is an Outside failure (GLOSSARY): machine load, an Account's quota or sign-in, a Host restart or a lost
 * attempt, a conflict with other work at publish, a slow Host. Read from the failure's fields (`failure.ts`), never from the reason text:
 * a record without fields is `unrecorded` to the report. A verdict is Outside only when its Verifier says `load` (the base fails the check too).
 */
import type { FailureFields, FailureKind } from './failure.ts'
import type { WorkEvent } from './record.ts'

/** `flaky` and `process` (cls-3) are placed by structure in `summarize`, never by a reason's text: a check that passed on the re-run of the same change, and a "no change" after a correct change (a Process failure, GLOSSARY). */
export type OutsideCause =
  | 'quota'
  | 'restart'
  | 'conflict'
  | 'load'
  | 'base-broken'
  | 'slow-host'
  | 'attach'
  | 'flaky'
  | 'process'
  | 'signed-out'
  | 'toolchain'
  | 'adapter'
  | 'site'
  | 'locked'

/** reportoper-1: the Outside causes only the operator can end (a sign-in, a missing tool, a locked account); the rest pass by themselves. */
export const OPERATOR_CAUSES: readonly OutsideCause[] = ['signed-out', 'toolchain', 'locked']

/** The Outside cause a failure kind stands for; `check` and `no-change` are failures of the change (or the Process), not Outside. */
const OUTSIDE_OF_KIND: Partial<Record<FailureKind, OutsideCause>> = {
  quota: 'quota',
  'signed-out': 'signed-out',
  adapter: 'adapter',
  toolchain: 'toolchain',
  restart: 'restart',
  conflict: 'conflict',
  load: 'load',
  attach: 'attach',
  timeout: 'slow-host',
  site: 'site',
  process: 'process',
  locked: 'locked',
}

/** Whether `cause` is a Worker start-up/adapter/sign-in Outside failure (or a `process` or `locked` failure, which goes to another Provider) that tries again on another Account (`signed-out`, `toolchain`, `adapter`, `site`, `process`, `locked`) and is not counted by a Pass's two-failed-Works rule (agyf-1, signretry-1, lockkind-1). */
export const isAccountRetryableOutside = (cause?: OutsideCause): boolean =>
  cause === 'signed-out' || cause === 'toolchain' || cause === 'adapter' || cause === 'site' || cause === 'process' || cause === 'locked'

/** Outside failures in a row on one step that hold the Work (cm-2); `OutsideRun` is the run kept in the step's state. */
export type OutsideRun = { count: number; cause: OutsideCause; reason: string }
export const OUTSIDE_HOLD = 3

/** The human reason of a hold by that count (the hold's `failure` carries the cause as a field, `outsideHoldFailure`). */
export const outsideHoldReason = (stepId: string, run: OutsideRun): string =>
  `step ${stepId} held after ${run.count} Outside failures in a row (last cause: ${run.cause}): ${run.reason}`

/** The Outside failures in a row on `stepId` after `event` (cm-2): an `attempt-lost`, or a `limited` or attach attempt extends the run; a finished attempt, a human's retry or Approval, and a skip end it (`undefined`). `fold` keeps it in the step's state. */
export function outsideNext(run: OutsideRun | undefined, event: WorkEvent, stepId: string): OutsideRun | undefined {
  const more = (cause: OutsideCause, reason: string): OutsideRun => ({ count: (run?.count ?? 0) + 1, cause, reason })
  if (event.type === 'attempt-lost' && event.stepId === stepId) return more('restart', event.reason)
  if (event.type === 'observed' && event.stepId === stepId)
    return event.limited
      ? more('quota', event.reason ?? '')
      : event.status === 'failed' && outsideCause(event.failure) === 'attach'
        ? more('attach', event.reason ?? '')
        : undefined
  if ((event.type === 'verified' || event.type === 'skipped' || event.type === 'decided') && event.stepId === stepId) return undefined
  if (event.type === 'reopened' && (event.stepId === stepId || event.reset?.includes(stepId))) return undefined
  return run
}

/**
 * The Outside cause of a failure's fields, or `undefined` (a failure of the change, or no fields). `from: 'verdict'` is a verifier's
 * verdict: Outside only by `load` or a `check` with cause `base-broken`, so a check's own `timeout` or a test's name never makes it `quota` or `restart`.
 */
export function outsideCause(failure: FailureFields | undefined, from?: 'verdict'): OutsideCause | undefined {
  if (!failure) return undefined
  if (from === 'verdict') {
    if (failure.kind === 'load') return 'load'
    // i-38: the same failure on the change and on its base; no new FailureKind (failure@1 is a closed enum), so it is a `check` with this cause.
    return failure.kind === 'check' && failure.cause === 'base-broken' ? 'base-broken' : undefined
  }
  return OUTSIDE_OF_KIND[failure.kind]
}

/** The cause of a failed Worker attempt's fields for the report: an Outside cause, `unrecorded` (no fields: a record written before them), or `unknown` (fields that are neither Outside nor a failure of the change). */
export const attemptCause = (failure: FailureFields | undefined): OutsideCause | 'unknown' | 'unrecorded' =>
  outsideCause(failure) ?? (failure ? 'unknown' : 'unrecorded')

/** The failure of a hold by that count: its cause as the kind (`quota`, `restart` or `attach`). */
export const outsideHoldFailure = (run: OutsideRun): FailureFields | undefined =>
  run.cause === 'quota' || run.cause === 'restart' || run.cause === 'attach' ? { kind: run.cause } : undefined
