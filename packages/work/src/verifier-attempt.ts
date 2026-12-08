/** A verifier attempt: dispatch under a check slot, ask the verifier, record the verdict. */
import { randomUUID } from 'node:crypto'
import { rerunOf, resolveRef } from './next-move.ts'
import { askVerifier, firstRunOf, refusedResult, settleVerdict } from './verification.ts'
import { checkAccount } from './slots.ts'
import type { VerifyResult } from './registry.ts'
import type { WorkRecord } from './record.ts'
import type { Step } from './workflow.ts'
import type { Core, Turn, VerifierAttempt, Approval } from './controller-types.ts'
import { attemptTurn, waited } from './controller-helpers.ts'
import type { FailureFields } from './failure.ts'

/** `undefined` when the verifier's check slots are all taken: the step waits for one. */
export async function runVerifier(core: Core, record: WorkRecord, s: Extract<Step, { verify: unknown }>): Promise<Turn | undefined> {
  const dispatched = await dispatchVerifier(core, record, s)
  if (dispatched.blocked) return undefined
  const { attempt } = dispatched
  return attemptTurn(
    core,
    dispatched.record,
    attempt &&
      (async () => {
        try {
          const result = await executeVerifier(core, attempt)
          return await core.lane(`verifier:observe ${attempt.attemptId}`, () => observeVerifier(core, attempt, result))
        } finally {
          core.slots.release(checkAccount(attempt.verifier), attempt.attemptId)
        }
      }),
  )
}

/** In the lane: decide from the committed record and append `dispatched`; `attempt` is absent when the step failed instead, `blocked` when the verifier has no free check slot. */
export async function dispatchVerifier(
  core: Core,
  record: WorkRecord,
  s: Extract<Step, { verify: unknown }>,
): Promise<{ record: WorkRecord; attempt?: VerifierAttempt; blocked?: boolean }> {
  const subject = resolveRef(record.state, s.verify.subject)
  const inputs = Object.fromEntries(Object.entries(s.verify.inputs ?? {}).map(([name, ref]) => [name, resolveRef(record.state, ref)]))
  const criteria = record.state.criteria[s.id]
  if (!criteria) return { record: await core.finish(record, 'failed', `step ${s.id} has no pinned criteria`) }
  const route = core.capabilities.routeVerifier(s.verify.capability)
  if (!route.selected) return { record: await core.finish(record, 'failed', `no enabled verifier provides ${s.verify.capability} for step ${s.id}`) }
  const verifier = route.selected
  const attemptId = `attempt:${randomUUID()}`
  if (!core.slots.reserveCheck(verifier, attemptId)) {
    const was = core.waitingForCheck.get(record.id)
    core.waitingForCheck.set(record.id, { stepId: s.id, verifier: verifier.ref, since: was?.stepId === s.id ? was.since : Date.now() })
    return { record, blocked: true }
  }
  const waiting = core.waitingForCheck.get(record.id)
  const waitedMs = waited(waiting?.stepId === s.id ? waiting.since : undefined)
  core.waitingForCheck.delete(record.id)
  const pin = record.state.verifiers?.[s.id]
  try {
    record = await core.append(record, {
      type: 'dispatched',
      stepId: s.id,
      attemptId,
      executor: 'verifier',
      capability: s.verify.capability,
      selected: verifier.ref,
      candidates: route.candidates,
      inputs: { ...inputs, subject, criteria },
      ...waitedMs,
    })
  } catch (error) {
    core.slots.release(checkAccount(verifier), attemptId)
    throw error
  }
  const earlier = record.events.flatMap((e) =>
    e.type === 'verified' && e.stepId === s.id && e.criteria === criteria && e.verdict !== 'pass' ? (e.evidence ?? []) : [],
  )
  return { record, attempt: { workId: record.id, attemptId, step: s, verifier, subject, criteria, inputs, earlier, pin } }
}

/** Outside the lane: ask the verifier, touching no Work state. */
export async function executeVerifier(
  core: Core,
  { workId, attemptId, step: s, verifier, subject, criteria, inputs, earlier, pin }: VerifierAttempt,
): Promise<VerifyResult> {
  // A `merge` step judges the merge with the tip of the Batch branch the Task names, else of the integration branch.
  const first = s.verify.merge ? core.require(workId).events[0] : undefined
  const base = first?.type === 'admitted' && first.input ? core.specs.taskOf(first.input)?.task.branch : undefined
  // A changed pin refuses the step with `error` (the merge check holds instead, for an Approval).
  const asked = await askVerifier(core.specs, {
    verifier,
    pin,
    onPinMismatch: 'error',
    request: {
      workId,
      attemptId,
      stepId: s.id,
      capability: s.verify.capability,
      subject,
      criteria,
      ...(s.verify.event ? { event: s.verify.event } : {}),
      ...(s.verify.merge ? { merge: true, ...(base ? { base } : {}) } : {}),
      ...(Object.keys(inputs).length ? { inputs } : {}),
      ...(earlier.length ? { earlier } : {}),
    },
  })
  return 'refusal' in asked ? refusedResult(asked.refusal, subject, criteria) : asked.result
}

/** In the lane: read the committed record again and append the verdict. */
export async function observeVerifier(
  core: Core,
  { workId, attemptId, step: s, verifier, subject, criteria }: VerifierAttempt,
  result: VerifyResult,
): Promise<WorkRecord> {
  const record = core.require(workId)
  // The second run of a check on the same change (`retry.rerunUnchanged`) settles against the first.
  const first = firstRunOf(record.events, s.id)
  const { verdictId, bound } = await settleVerdict(core.specs, { verifier, capability: s.verify.capability, subject, criteria, result, first })
  const environment = verifier.environment?.()
  const failure: FailureFields | undefined = bound.failure ?? (result.cause ? { kind: result.cause } : undefined)
  return core.append(record, {
    type: 'verified',
    stepId: s.id,
    attemptId,
    subject,
    criteria,
    verdict: bound.verdict,
    reason: bound.reason,
    verdictId,
    evidence: bound.evidence,
    ...(first ? { rerunOf: first.verdictId } : {}),
    ...(failure ? { failure } : {}),
    ...(bound.flaky ? { flaky: bound.flaky } : {}),
    ...(result.skipped ? { skipped: result.skipped } : {}),
    ...(bound.verdict === 'fail' && result.base ? { base: result.base } : {}),
    verifier: { ref: verifier.ref, version: verifier.version },
    ...(environment !== undefined ? { environment } : {}),
  })
}
