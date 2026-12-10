/** Small pure helpers of the controller's concerns. */
import { isAccountRetryableOutside, outsideCause } from './outside.ts'
import type { WorkRecord } from './record.ts'
import { isEffectStep, isVerifyStep, isWorkerStep, type ResolvedSpec, type Step } from './workflow.ts'
import type { Core, Turn } from './controller-types.ts'

export function lastReason(record: WorkRecord, stepId: string): string {
  const event = record.events.findLast((e) => e.type === 'effect-observed' && e.stepId === stepId)
  return event?.type === 'effect-observed' ? event.reason : 'no observation'
}

/** Whether a later verify or effect step takes `$steps.<stepId>.<slot>` as its subject. */
export function isJudged(spec: ResolvedSpec, stepId: string, slot: string): boolean {
  const ref = `$steps.${stepId}.${slot}`
  return spec.steps.some((t) => (isVerifyStep(t) && t.verify.subject === ref) || (isEffectStep(t) && t.effect.subject === ref))
}

export function refsOf(s: Step): string[] {
  if (isWorkerStep(s)) return Object.values(s.inputs ?? {})
  if (isVerifyStep(s)) return [s.verify.subject, ...Object.values(s.verify.inputs ?? {})]
  if (isEffectStep(s)) return [s.effect.subject]
  return []
}

export function pick(outputs: Record<string, string>, slots: readonly string[]): Record<string, string> {
  return Object.fromEntries(slots.map((slot) => [slot, outputs[slot]!]))
}

/** ckt-7: the params of an effect step. When the Task names a milestone branch, `git.publish` publishes against it (`base`); that is the only capability this names, and a step's own `base` is kept. */
export function withBranch(
  capability: string,
  params: Readonly<Record<string, string | number | boolean>> | undefined,
  branch: string | undefined,
): Record<string, string | number | boolean> {
  return capability === 'git.publish' && branch && !(params && 'base' in params) ? { ...params, base: branch } : { ...params }
}

/** The Provider of an Account ref: the part before `/` (as `usage.ts` reads the Runtime). */
const providerOfRef = (ref: string): string => ref.split('/')[0]!

/**
 * Accounts that already failed `stepId` with a `signed-out`, `toolchain`, `adapter` or `site` Outside failure since the last reopen (agyf-1, signretry-1), and,
 * for a `process` failure (ADR-0031 decision 3) or a `locked` failure (lockkind-1), every Account of `candidates` with the failed Account's Provider: they share its UI map or provider lock.
 */
export function failedOutsideAccounts(record: WorkRecord, stepId: string, candidates: readonly string[] = []): Set<string> {
  const excluded = new Set<string>()
  const accountByAttempt = new Map<string, string>()
  for (const event of record.events) {
    if (event.type === 'reopened' && (event.stepId === stepId || event.reset?.includes(stepId))) {
      excluded.clear()
      accountByAttempt.clear()
    } else if (event.type === 'dispatched' && event.stepId === stepId && event.executor === 'worker') {
      accountByAttempt.set(event.attemptId, event.selected)
    } else if (event.type === 'observed' && event.stepId === stepId && event.status === 'failed' && isAccountRetryableOutside(outsideCause(event.failure))) {
      const ref = accountByAttempt.get(event.attemptId)
      if (ref) excluded.add(ref)
      if (ref && (outsideCause(event.failure) === 'process' || outsideCause(event.failure) === 'locked'))
        for (const c of candidates) if (providerOfRef(c) === providerOfRef(ref)) excluded.add(c)
    }
  }
  return excluded
}

/** route-1: the Accounts on which `stepId` already failed retryable, over the whole record (a reopen does not forget them). */
export function retryableFailedAccounts(record: WorkRecord, stepId: string): Set<string> {
  const accountByAttempt = new Map<string, string>()
  const failed = new Set<string>()
  for (const event of record.events) {
    if (event.type === 'dispatched' && event.stepId === stepId && event.executor === 'worker') accountByAttempt.set(event.attemptId, event.selected)
    else if (event.type === 'observed' && event.stepId === stepId && event.status === 'failed' && event.retryable && !event.limited) {
      const ref = accountByAttempt.get(event.attemptId)
      if (ref) failed.add(ref)
    }
  }
  return failed
}

/** A turn that dispatched at most one attempt: `settle` is how to finish it. */
export function attemptTurn(core: Core, record: WorkRecord, settle: (() => Promise<WorkRecord>) | undefined): Turn {
  return { record, settles: settle ? [settle] : [], epoch: core.epoch }
}

/** `waitedMs` for a dispatch of a step that waited since `since`. */
export function waited(since: number | undefined): { waitedMs?: number } {
  const ms = since === undefined ? 0 : Date.now() - since
  return ms > 0 ? { waitedMs: ms } : {}
}
