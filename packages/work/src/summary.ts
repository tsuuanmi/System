/**
 * A Work's measurements, derived from its events (operator touches,
 * MVP-06): duration, attempts, time waited for a slot, rate-limited attempts, the operator's touches, and usage. Submitting
 * Work is the request itself, not a touch; a human cancel, retry or decision
 * is. Usage an attempt did not report, or did not split into cache and fresh input, is counted apart, never as zero.
 */
import type { LaterPass } from './later-pass.ts'
import { failuresOf, type Failure } from './failures.ts'
import type { WorkRecord } from './record.ts'
import { cacheReadShare } from './usage.ts'

export type { Failure } from './failures.ts'


/**
 * meas-1: the acts of a caller or the Operator that assisted a Work (GLOSSARY: Unassisted Item), from its events: a caller's
 * `reopened`, a caller's cancel, a forced admission, a pinned Worker and a Land Work (a Workflow file `land.yaml`). Approving a Gate path
 * or a release (`decided`) and System's own (`automatic`) reopens are not acts.
 */
export function assistingActs(record: WorkRecord): string[] {
  const acts: string[] = []
  for (const event of record.events) {
    if (event.type === 'admitted') {
      if (event.forced) acts.push('forced')
      if (event.worker) acts.push(`worker ${event.worker}`)
      if (event.source.path && /(^|[\\/])land\.yaml$/.test(event.source.path)) acts.push('land')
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
  /** Every failure and touch with its classification; `outsideFailures + changeFailures + unknownFailures === failures.length`. */
  failures: Failure[]
  /** fclass-1: holds that only wait for the Operator's Approval (a Gate path change); not failures. Absent when none. */
  approvalHolds?: number
  outsideFailures: number
  changeFailures: number
  /** Failures whose cause System cannot place: neither Outside nor a failure of the change. */
  unknownFailures: number
  /** `inputTokens` is the total; fresh input counts only attempts that split their cache use. */
  usage: {
    inputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; freshInputTokens: number; outputTokens: number
    /** Cache-read tokens over input tokens, over the attempts that split their cache use; `unknown` when none did. */
    cacheReadShare: number | 'unknown'
    observedAttempts: number; unsplitAttempts: number; unknownAttempts: number
    /** The CLI's client-side API-equivalent cost estimate (not what a subscription is billed), over the attempts that report it, old records' `costUsd` included; absent when none does. */
    costUsdEstimate?: number
  }
}

/** `later` (cls-5): the cross-Work view, from the Host's records: a failed check whose change passed it later, in this Work or another, is `flaky`, and a "no change" after a reopen whose previous change passed later is `process`; without it only this Work is read. */
export function summarize(record: WorkRecord, later?: LaterPass): WorkSummary {
  const touches: string[] = []
  const usage: WorkSummary['usage'] = { inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, freshInputTokens: 0, outputTokens: 0, cacheReadShare: 'unknown', observedAttempts: 0, unsplitAttempts: 0, unknownAttempts: 0 }
  let splitInputTokens = 0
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
    if (event.type === 'observed') {
      if (event.usage.state === 'observed') {
        usage.inputTokens += event.usage.inputTokens
        usage.outputTokens += event.usage.outputTokens
        usage.observedAttempts += 1
        if (event.usage.costUsd !== undefined) usage.costUsdEstimate = (usage.costUsdEstimate ?? 0) + event.usage.costUsd
        const { cacheReadTokens, cacheWriteTokens = 0 } = event.usage
        if (cacheReadTokens === undefined) {
          usage.unsplitAttempts += 1
        } else {
          usage.cacheReadTokens += cacheReadTokens
          usage.cacheWriteTokens += cacheWriteTokens
          usage.freshInputTokens += event.usage.inputTokens - cacheReadTokens - cacheWriteTokens
          splitInputTokens += event.usage.inputTokens
        }
      } else {
        usage.unknownAttempts += 1
      }
    }
    if (event.type === 'terminal' && event.outcome === 'cancelled' && event.caller?.type === 'human') touches.push('cancel')
    if (event.type === 'reopened' && event.caller?.type === 'human') touches.push(`retry ${event.stepId}`)
    if (event.type === 'decided') touches.push(`${event.decision} ${event.stepId}`)
  }
  usage.cacheReadShare = cacheReadShare(usage.cacheReadTokens, splitInputTokens)
  const first = Date.parse(record.events[0]!.at)
  const last = Date.parse(record.events.at(-1)!.at)
  return { id: record.id, status: record.state.status, durationMs: last - first, attempts, reopenRounds: record.events.filter((e) => e.type === 'reopened').length, waitedForSlotMs, rateLimitedAttempts, operatorTouches: touches.length, touches, failures, ...(approvalHolds ? { approvalHolds } : {}), outsideFailures: failures.filter((f) => f.outside).length, changeFailures: failures.filter((f) => !f.outside && !f.unknown).length, unknownFailures: failures.filter((f) => f.unknown).length, usage }
}
