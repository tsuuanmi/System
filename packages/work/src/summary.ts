/**
 * A Work's measurements, derived from its events (operator touches,
 * MVP-06): duration, attempts, time waited for a slot, rate-limited attempts, the operator's touches, and usage. Submitting
 * Work is the request itself, not a touch; a human cancel, retry or decision
 * is. Usage an attempt did not report, or did not split into cache and fresh input, is counted apart, never as zero.
 */
import type { LaterPass } from './later-pass.ts'
import type { FailureFields } from './failure.ts'
import { attemptCause, outsideCause, type OutsideCause } from './outside.ts'
import type { WorkRecord } from './record.ts'
import { cacheReadShare } from './usage.ts'
import { flakyFirstRuns } from './verification.ts'

/** One failed attempt, failed or inconclusive verdict, hold, failed publish or operator touch, read from `event` (`<type>#<index>`); `outside` when its reason is an Outside failure, `unknown` when its cause cannot be placed, absent for a failure of the change. */
export interface Failure { event: string; kind: 'attempt' | 'attempt-lost' | 'verdict' | 'hold' | 'publish' | 'touch'; reason: string; /** The failure's fields (failure.ts), which classification reads; a hold on an inconclusive verdict has the verdict's. Absent in records written before them, which class `unknown`. */ failure?: FailureFields; outside?: OutsideCause; unknown?: true }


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
  const failures: Failure[] = []
  let approvalHolds = 0
  const add = (index: number, kind: Failure['kind'], reason: string, cause: OutsideCause | 'unknown' | undefined, failure?: FailureFields) => {
    failures.push({ event: `${record.events[index]!.type}#${index}`, kind, reason, ...(failure ? { failure } : {}), ...(cause === 'unknown' ? { unknown: true as const } : cause ? { outside: cause } : {}) })
  }
  /** A failure of the change (or a verdict, publish or hold) needs its fields to be placed: without them it is `unknown`, never read back from the reason. */
  const ofChange = (failure: FailureFields | undefined) => (failure ? undefined : 'unknown' as const)
  // cls-3: a check that failed and then passed on the re-run of the same change (`rerunOf`) is flaky.
  const flakyVerdicts = flakyFirstRuns(record.events)
  // cls-3: a "no change" on a step reopened with a previous change that a later verdict passed unchanged is System's (a Process failure).
  const processAfterCorrectChange = (index: number, stepId: string): boolean => {
    const previous = record.events.slice(0, index).findLast((e) => e.type === 'reopened' && e.stepId === stepId)
    const kept = previous?.type === 'reopened' ? previous.previous : undefined
    return !!kept && (record.events.slice(index + 1).some((e) => e.type === 'verified' && e.verdict === 'pass' && e.subject === kept) || !!later?.(kept, undefined, record, index))
  }
  const lastCause = () => failures.at(-1)?.unknown ? 'unknown' as const : failures.at(-1)?.outside
  const lastVerdict = () => failures.findLast((f) => f.kind === 'verdict')
  for (const [index, event] of record.events.entries()) {
    if (event.type === 'observed' && event.status === 'failed') add(index, 'attempt', event.reason ?? '', (event.noChange || event.failure?.kind === 'no-change') && processAfterCorrectChange(index, event.stepId) ? 'process' : attemptCause(event.failure), event.failure)
    if (event.type === 'attempt-lost') add(index, 'attempt-lost', event.reason, 'restart', { kind: 'restart' })
    if (event.type === 'verified' && (event.verdict === 'fail' || event.verdict === 'inconclusive')) add(index, 'verdict', event.reason, (event.verdictId && flakyVerdicts.has(event.verdictId)) || (event.verdict === 'fail' && later?.(event.subject, event.stepId, record, index)) ? 'flaky' : outsideCause(event.failure, 'verdict') ?? ofChange(event.failure), event.failure)
    if (event.type === 'effect-observed' && event.state === 'failed') add(index, 'publish', event.reason, event.rejected === 'conflict' ? 'conflict' : outsideCause(event.failure) ?? ofChange(event.failure), event.failure)
    if (event.type === 'terminal' && event.outcome === 'held') {
      // A hold that waits for the Operator's Approval (marked `approval`, a Gate path change's included) is a correct stop, not a failure round.
      if (event.hold === 'approval') approvalHolds += 1
      else if (event.hold === 'inconclusive') {
        const held = lastVerdict()
        add(index, 'hold', event.reason, held?.unknown ? 'unknown' : held?.outside, held?.failure)
      } else add(index, 'hold', event.reason, outsideCause(event.failure) ?? ofChange(event.failure), event.failure)
    }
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
    if (event.type === 'terminal' && event.outcome === 'cancelled' && event.caller?.type === 'human') { touches.push('cancel'); add(index, 'touch', event.reason, undefined) }
    if (event.type === 'reopened' && event.caller?.type === 'human') { touches.push(`retry ${event.stepId}`); add(index, 'touch', event.reason, lastCause()) }
    if (event.type === 'decided') { touches.push(`${event.decision} ${event.stepId}`); add(index, 'touch', event.reason, lastCause()) }
  }
  usage.cacheReadShare = cacheReadShare(usage.cacheReadTokens, splitInputTokens)
  const first = Date.parse(record.events[0]!.at)
  const last = Date.parse(record.events.at(-1)!.at)
  return { id: record.id, status: record.state.status, durationMs: last - first, attempts, reopenRounds: record.events.filter((e) => e.type === 'reopened').length, waitedForSlotMs, rateLimitedAttempts, operatorTouches: touches.length, touches, failures, ...(approvalHolds ? { approvalHolds } : {}), outsideFailures: failures.filter((f) => f.outside).length, changeFailures: failures.filter((f) => !f.outside && !f.unknown).length, unknownFailures: failures.filter((f) => f.unknown).length, usage }
}
