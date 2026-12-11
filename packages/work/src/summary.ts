/**
 * A Work's measurements, derived from its events (operator touches,
 * MVP-06): duration, attempts, time waited for a slot, rate-limited attempts, the operator's touches, and usage. Submitting
 * Work is the request itself, not a touch; a human cancel, retry or decision
 * is. Usage an attempt did not report, or did not split into cache and fresh input, is counted apart, never as zero.
 */
import type { LaterPass } from './later-pass.ts'
import { failuresOf, type Failure } from './failures.ts'
import type { WorkRecord } from './record.ts'
import { factsOf } from './facts.ts'

export type { Failure } from './failures.ts'

/**
 * meas-1: the acts of a caller or the Operator that assisted a Work (GLOSSARY: Unassisted Item), from its events: a caller's
 * `reopened`, a caller's cancel, a forced admission, a pinned Worker and a Land Work (a Workflow file `integrate.yaml`, or a stored one `land.yaml`). Approving a Gate path
 * or a release (`decided`) and System's own (`automatic`) reopens are not acts.
 */
export function assistingActs(record: WorkRecord): string[] {
  const acts: string[] = []
  for (const event of record.events) {
    if (event.type === 'admitted') {
      if (event.forced) acts.push('forced')
      if (event.worker) acts.push(`worker ${event.worker}`)
      if (event.source.path && /(^|[\\/])(land|integrate)\.yaml$/.test(event.source.path)) acts.push('land')
    }
    if (event.type === 'reopened' && event.caller && !event.automatic) acts.push(`reopened ${event.stepId}`)
    if (event.type === 'terminal' && event.outcome === 'cancelled' && event.caller) acts.push('cancelled')
  }
  return acts
}

interface WorkSummary {
  id: string
  status: WorkRecord['state']['status']
  durationMs: number
  attempts: number
  /** rounds-1: the `reopened` events (the Workflow's `retry` and a caller's retry): rounds a step was redone. */
  reopenRounds: number
  /** Time steps waited for a free Account or check slot, summed. */
  waitedForSlotMs: number
  /** Worker attempts that failed because their Account was out of quota (`limited`, or the old `rateLimited`). */
  rateLimitedAttempts: number
  operatorTouches: number
  touches: string[]
  /** Every failure and touch with its classification; `outsideFailures + changeFailures + unknownFailures + unrecordedFailures === failures.length`. */
  failures: Failure[]
  /** fclass-1: holds that only wait for the Operator's Approval (a Gate path change); not failures. Absent when none. */
  approvalHolds?: number
  outsideFailures: number
  changeFailures: number
  /** Failures whose cause System cannot place: neither Outside nor a failure of the change. */
  unknownFailures: number
  /** Failures of a record written before `failure@1` (no fields); apart from `unknownFailures`. */
  unrecordedFailures: number
  /** `inputTokens` is the total; fresh input counts only attempts that split their cache use. */
  usage: {
    inputTokens: number
    cacheReadTokens: number
    cacheWriteTokens: number
    freshInputTokens: number
    outputTokens: number
    /** Cache-read tokens over input tokens, over the attempts that split their cache use; `unknown` when none did. */
    cacheReadShare: number | 'unknown'
    observedAttempts: number
    unsplitAttempts: number
    unknownAttempts: number
    /** The CLI's client-side API-equivalent cost estimate (not what a subscription is billed), over the attempts that report it, old records' `costUsd` included; absent when none does. */
    costUsdEstimate?: number
  }
}

/** `later` (cls-5): the cross-Work view, from the Host's records: a failed check whose change passed it later, in this Work or another, is `flaky`, and a "no change" after a reopen whose previous change passed later is `process`; without it only this Work is read. */
export function summarize(record: WorkRecord, later?: LaterPass): WorkSummary {
  const touches: string[] = []
  let attempts = 0
  let waitedForSlotMs = 0
  let rateLimitedAttempts = 0
  const failures = failuresOf(record, later)
  const approvalHolds = record.events.filter((e) => e.type === 'terminal' && e.outcome === 'held' && e.hold === 'approval').length
  for (const event of record.events) {
    if (event.type === 'dispatched') {
      if (event.executor === 'worker') attempts += 1
      waitedForSlotMs += event.waitedMs ?? 0
    }
    if (event.type === 'observed' && (event.rateLimited || event.limited)) rateLimitedAttempts += 1
    if (event.type === 'terminal' && event.outcome === 'cancelled' && event.caller?.type === 'human') touches.push('cancel')
    if (event.type === 'reopened' && event.caller?.type === 'human') touches.push(`retry ${event.stepId}`)
    if (event.type === 'decided') touches.push(`${event.decision} ${event.stepId}`)
  }
  const facts = factsOf(record)
  const { costUsd, costKnown: _known, splitInputTokens: _split, ...totals } = facts.usage
  const usage: WorkSummary['usage'] = { ...totals, ...(costUsd !== undefined ? { costUsdEstimate: costUsd } : {}) }
  return {
    id: record.id,
    status: record.state.status,
    durationMs: Date.parse(facts.lastEventAt) - Date.parse(facts.admittedAt),
    attempts,
    reopenRounds: record.events.filter((e) => e.type === 'reopened').length,
    waitedForSlotMs,
    rateLimitedAttempts,
    operatorTouches: touches.length,
    touches,
    failures,
    ...(approvalHolds ? { approvalHolds } : {}),
    outsideFailures: failures.filter((f) => f.outside).length,
    changeFailures: failures.filter((f) => !f.outside && !f.unknown && !f.unrecorded).length,
    unknownFailures: failures.filter((f) => f.unknown).length,
    unrecordedFailures: failures.filter((f) => f.unrecorded).length,
    usage,
  }
}

export interface DurationReport {
  works: number
  medianMinutes: number | 'unknown'
  p90Minutes: number | 'unknown'
  parts: {
    firstDispatchWaitMinutes: number | 'unknown'
    workerAttemptsMinutes: number | 'unknown'
    verifyAttemptsMinutes: number | 'unknown'
    effectMinutes: number | 'unknown'
  }
  reopenedShare: number | 'unknown'
}

const MS_PER_MINUTE = 60_000

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  return (sorted[Math.floor((sorted.length - 1) / 2)]! + sorted[Math.floor(sorted.length / 2)]!) / 2
}

function p90(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.max(0, Math.ceil(0.9 * sorted.length) - 1)]!
}

function workParts(record: WorkRecord) {
  const admitted = record.events.find((e) => e.type === 'admitted')
  const terminal = record.events.findLast((e) => e.type === 'terminal')
  if (!admitted || !terminal) return undefined
  const admittedMs = Date.parse(admitted.at)
  const firstDispatch = record.events.find((e) => e.type === 'dispatched')
  const workerStarts = new Map<string, number>()
  const verifyStarts = new Map<string, number>()
  const effectStarts = new Map<string, number>()
  let workerMs = 0
  let verifyMs = 0
  let effectMs = 0
  let reopened = false
  for (const event of record.events) {
    if (event.type === 'reopened') reopened = true
    else if (event.type === 'dispatched') {
      const target = event.executor === 'worker' ? workerStarts : verifyStarts
      target.set(event.attemptId, Date.parse(event.at))
    } else if (event.type === 'observed') {
      const start = workerStarts.get(event.attemptId)
      if (start !== undefined) workerMs += Math.max(0, Date.parse(event.at) - start)
    } else if (event.type === 'verified') {
      const start = verifyStarts.get(event.attemptId)
      if (start !== undefined) verifyMs += Math.max(0, Date.parse(event.at) - start)
    } else if (event.type === 'attempt-lost') {
      const atMs = Date.parse(event.at)
      const wStart = workerStarts.get(event.attemptId)
      if (wStart !== undefined) workerMs += Math.max(0, atMs - wStart)
      const vStart = verifyStarts.get(event.attemptId)
      if (vStart !== undefined) verifyMs += Math.max(0, atMs - vStart)
    } else if (event.type === 'effect-intended') {
      effectStarts.set(event.operationId, Date.parse(event.at))
    } else if (event.type === 'effect-observed') {
      const start = effectStarts.get(event.operationId)
      if (start !== undefined) effectMs += Math.max(0, Date.parse(event.at) - start)
    }
  }
  return {
    totalMinutes: Math.max(0, Date.parse(terminal.at) - admittedMs) / MS_PER_MINUTE,
    firstDispatchWaitMinutes: firstDispatch ? Math.max(0, Date.parse(firstDispatch.at) - admittedMs) / MS_PER_MINUTE : 0,
    workerAttemptsMinutes: workerMs / MS_PER_MINUTE,
    verifyAttemptsMinutes: verifyMs / MS_PER_MINUTE,
    effectMinutes: effectMs / MS_PER_MINUTE,
    reopened,
  }
}

/** speed-1: duration over the Works that ended `succeeded`: median, p90, part medians (minutes) and reopened share. */
export function duration(records: readonly WorkRecord[]): DurationReport {
  const parts = records
    .filter((r) => r.state.status === 'succeeded')
    .map(workParts)
    .filter((p): p is NonNullable<typeof p> => p !== undefined)
  if (parts.length === 0) {
    return {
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
    }
  }
  const totals = parts.map((p) => p.totalMinutes)
  return {
    works: parts.length,
    medianMinutes: median(totals),
    p90Minutes: p90(totals),
    parts: {
      firstDispatchWaitMinutes: median(parts.map((p) => p.firstDispatchWaitMinutes)),
      workerAttemptsMinutes: median(parts.map((p) => p.workerAttemptsMinutes)),
      verifyAttemptsMinutes: median(parts.map((p) => p.verifyAttemptsMinutes)),
      effectMinutes: median(parts.map((p) => p.effectMinutes)),
    },
    reopenedShare: parts.filter((p) => p.reopened).length / parts.length,
  }
}
