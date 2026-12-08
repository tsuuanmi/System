/** Effect steps: dispatch the intent, apply, reconcile, and mark attempts lost on a Host start. */
import { createHash } from 'node:crypto'
import { WorkError } from './errors.ts'
import { decisionOf, resolveRef, settled, verdictOf } from './next-move.ts'
import { checkAccount, type LostAttempt } from './slots.ts'
import type { EffectIntent, EffectOutcome, EffectPort, Reconciled } from './registry.ts'
import { TERMINAL, type WorkRecord } from './record.ts'
import { isEffectStep, isVerifyStep, type ResolvedSpec, type Step } from './workflow.ts'
import type { Core, Turn, Approval } from './controller-types.ts'
import { withBranch, attemptTurn } from './controller-helpers.ts'
import type { FailureFields } from './failure.ts'

/**
 * Host start: mark the attempts of a Work that were dispatched but never
 * observed as lost, and reconcile its effects by reading the remote. Nothing
 * is dispatched or applied; only an explicit run or retry goes on.
 */
export async function interrupt(core: Core, workId: string): Promise<LostAttempt[]> {
  const record = core.require(workId)
  if (TERMINAL.has(record.state.status)) return []
  const lost = runningAttempts(core, record).map(([stepId, attemptId]) => ({ workId, stepId, attemptId }))
  // A Worker attempt's process may still run: it keeps its Account's slot (over the limit if need be) until settled. A verifier run holds a check slot only when its verifier limits them.
  for (const attempt of lost) {
    const dispatched = record.events.findLast((e) => e.type === 'dispatched' && e.attemptId === attempt.attemptId)
    if (dispatched?.type !== 'dispatched') continue
    if (dispatched.executor === 'worker') core.slots.hold(dispatched.selected, attempt)
    else if (dispatched.executor === 'verifier' && core.capabilities.verifierFor(dispatched.selected)?.maxConcurrentChecks !== undefined)
      core.slots.hold(checkAccount({ ref: dispatched.selected }), attempt)
  }
  await recover(core, record)
  return lost
}

/** The steps whose last attempt is dispatched and not observed, with that attempt; an effect step has none, and is reconciled instead. */
export function runningAttempts(core: Core, record: WorkRecord): [string, string][] {
  return Object.entries(record.state.steps)
    .filter(([, s]) => s.state === 'running' && s.attempts.length > 0)
    .map(([stepId, s]) => [stepId, s.attempts.at(-1)!])
}

/** Mark attempts that were dispatched but never observed as lost, and record what the remote shows of each effect whose outcome is not recorded. Applies nothing. */
export async function recover(core: Core, record: WorkRecord): Promise<WorkRecord> {
  record = await markLost(core, record)
  for (const [operationId, effect] of Object.entries(record.state.effects)) {
    // An effect whose outcome was not recorded is never applied again blindly: reconcile first.
    if (effect.state !== 'intended' && effect.state !== 'unknown') continue
    const routed = await routedEffect(core, record, operationId)
    record = routed.record
    if (routed.provider) record = await reconcile(core, record, routed.provider, routed.intent)
  }
  return record
}

/** An effect a run settles before it advances: read the remote first (`reconcile`), or apply it at once (an approved merge commit, read as absent). */
export interface PendingEffect {
  provider: EffectPort
  intent: EffectIntent
  reconcile: boolean
}

/**
 * In the lane, at the start of a run: mark lost attempts, and list the effects
 * whose outcome is not recorded, for `settleEffect` to settle outside the lane.
 */
export async function recoverToRun(core: Core, record: WorkRecord): Promise<PendingEffect[]> {
  record = await markLost(core, record)
  const pending: PendingEffect[] = []
  for (const [operationId, effect] of Object.entries(record.state.effects)) {
    // Read as absent by a Host's start or held for an Approval, which applies nothing: an explicit run applies it.
    const unapplied = effect.state === 'absent' && record.state.steps[effect.stepId]!.state === 'running'
    if (effect.state !== 'intended' && effect.state !== 'unknown' && !unapplied) continue
    const routed = await routedEffect(core, record, operationId)
    record = routed.record
    if (routed.provider) pending.push({ provider: routed.provider, intent: routed.intent, reconcile: !unapplied })
  }
  return pending
}

/**
 * Outside the lane: read the remote when asked, and apply the effect when it
 * is absent; only the observations enter the lane. A merge that runs the
 * checks on its merge commit takes minutes, and every other Work's submit,
 * run, dispatch and observation would wait for it in the lane.
 */
export async function settleEffect(core: Core, workId: string, { provider, intent, reconcile: first }: PendingEffect): Promise<void> {
  if (first) {
    const found = await readRemote(provider, intent)
    const record = await core.lane(`effect:reconcile ${workId}`, () => recordRemote(core, core.require(workId), intent, found))
    if (record.state.effects[intent.operationId]!.state !== 'absent') return
  }
  const applied = await executeEffect(core, provider, intent)
  await core.lane(`effect:observe ${workId}`, () => observeEffect(core, workId, provider, intent, applied))
}

async function markLost(core: Core, record: WorkRecord): Promise<WorkRecord> {
  for (const [stepId, attemptId] of runningAttempts(core, record)) {
    record = await core.append(record, { type: 'attempt-lost', stepId, attemptId, reason: 'the host stopped before the attempt reported' })
  }
  return record
}

/** The intent of an operation and the provider that settles it; with no provider, its outcome is recorded unknown. */
async function routedEffect(core: Core, record: WorkRecord, operationId: string): Promise<{ record: WorkRecord; intent: EffectIntent; provider?: EffectPort }> {
  const intent = intentOf(core, record, operationId)
  const provider = core.capabilities.routeEffect(intent.capability).selected
  if (provider) return { record, intent, provider }
  record = await core.append(record, {
    type: 'effect-observed',
    stepId: intent.stepId,
    operationId,
    state: 'unknown',
    reason: `no enabled provider of ${intent.capability} can reconcile it`,
  })
  return { record, intent }
}

/** Rebuild the recorded intent of an operation. */
export function intentOf(core: Core, record: WorkRecord, operationId: string): EffectIntent {
  const event = record.events.findLast((e) => e.type === 'effect-intended' && e.operationId === operationId)
  if (event?.type !== 'effect-intended') throw new WorkError(`no recorded intent for ${operationId}`)
  const step = core.specOf(record).steps.find((s) => s.id === event.stepId)
  const { approvedMerge } = record.state.effects[operationId]!,
    changedTests = record.state.changedTests?.[event.subject]
  // The checks step's merge (ADR-0027): the first evidence of the last passing verdict of a required verify step on this subject; the publisher accepts it only if it is a git-tree on the tip.
  const verified = record.events.findLast(
    (e) =>
      e.type === 'verified' && e.verdict === 'pass' && e.subject === event.subject && step && isEffectStep(step) && step.effect.requires.includes(e.stepId),
  )
  const checkedMerge = verified?.type === 'verified' ? verified.evidence?.[0] : undefined
  return {
    operationId,
    workId: record.id,
    stepId: event.stepId,
    capability: event.capability,
    subject: event.subject,
    params: event.params,
    required: step && isEffectStep(step) ? requiredOf(core, record, step) : [],
    ...(approvedMerge ? { approvedMerge } : {}),
    ...(checkedMerge ? { checkedMerge } : {}),
    ...(changedTests ? { changedTests } : {}),
  }
}

/** The verify steps an effect step requires, with the criteria pinned for each at admission. */
export function requiredOf(core: Core, record: WorkRecord, s: Extract<Step, { effect: unknown }>): NonNullable<EffectIntent['required']> {
  const spec = core.specOf(record)
  return s.effect.requires.flatMap((id) => {
    const verify = spec.steps.find((t) => t.id === id)
    const criteria = record.state.criteria[id]
    return verify && isVerifyStep(verify) && criteria
      ? [{ capability: verify.verify.capability, criteria, ...(record.state.verifiers?.[id] ? { verifier: record.state.verifiers[id] } : {}) }]
      : []
  })
}

/** In the lane: read the remote and record what it shows; never applies. */
export async function reconcile(core: Core, record: WorkRecord, provider: EffectPort, intent: EffectIntent): Promise<WorkRecord> {
  return recordRemote(core, record, intent, await readRemote(provider, intent))
}

/** Read the remote, touching no Work state. */
async function readRemote(provider: EffectPort, intent: EffectIntent): Promise<Reconciled> {
  try {
    return await provider.reconcile(intent)
  } catch (error) {
    return { state: 'unknown', reason: `reconciliation failed: ${(error as Error).message}` }
  }
}

function recordRemote(core: Core, record: WorkRecord, intent: EffectIntent, found: Reconciled): Promise<WorkRecord> {
  return core.append(record, {
    type: 'effect-observed',
    stepId: intent.stepId,
    operationId: intent.operationId,
    state: found.state,
    reason: found.reason,
    ...(found.state === 'applied' ? { detail: found.detail } : {}),
  })
}

/** Outside the lane: apply the effect, touching no Work state. */
export async function executeEffect(core: Core, provider: EffectPort, intent: EffectIntent): Promise<EffectOutcome | Error> {
  try {
    return await provider.apply(intent)
  } catch (error) {
    return error as Error
  }
}

/** In the lane: read the committed record again and append the outcome. */
export async function observeEffect(
  core: Core,
  workId: string,
  provider: EffectPort,
  intent: EffectIntent,
  applied: EffectOutcome | Error,
): Promise<WorkRecord> {
  const record = core.require(workId)
  if (applied instanceof Error) {
    // The remote may or may not have changed: read it, and never retry here.
    const after = await reconcile(core, record, provider, intent)
    const effect = after.state.effects[intent.operationId]!
    if (effect.state === 'absent') return core.finish(after, 'failed', `${intent.stepId} failed: ${applied.message}; the remote shows nothing published`)
    return after
  }
  if (applied.held) {
    // Nothing was published: the merge commit awaits an operator's Approval, and the Work is held on this step.
    const absent = await core.append(record, {
      type: 'effect-observed',
      stepId: intent.stepId,
      operationId: intent.operationId,
      state: 'absent',
      reason: applied.reason,
      detail: applied.detail,
      held: applied.held,
    })
    return core.finish(absent, 'held', `${intent.stepId}: merge commit ${applied.held} awaits operator approval: ${applied.reason}`, {
      awaiting: intent.stepId,
      hold: 'approval',
    })
  }
  const failure: FailureFields | undefined =
    applied.failure ?? (applied.cause ? { kind: applied.cause } : applied.rejected === 'conflict' ? { kind: 'conflict' } : undefined)
  return core.append(record, {
    type: 'effect-observed',
    stepId: intent.stepId,
    operationId: intent.operationId,
    state: applied.state,
    reason: applied.reason,
    detail: applied.detail,
    ...(applied.rejected ? { rejected: applied.rejected } : {}),
    ...(failure ? { failure } : {}),
  })
}

/**
 * Publish the exact subject the required verifiers passed, at most once per
 * operation: intent first, effect second, outcome third.
 */
export async function runEffect(core: Core, record: WorkRecord, spec: ResolvedSpec, s: Extract<Step, { effect: unknown }>): Promise<Turn> {
  const { record: dispatched, attempt } = await dispatchEffect(core, record, spec, s)
  return attemptTurn(
    core,
    dispatched,
    attempt &&
      (async () => {
        const applied = await executeEffect(core, attempt.provider, attempt.intent)
        return core.lane(`effect:observe ${record.id}`, () => observeEffect(core, record.id, attempt.provider, attempt.intent, applied))
      }),
  )
}

/** In the lane: decide from the committed record and append the intent; `attempt` is absent when the step failed or is held instead. */
export async function dispatchEffect(
  core: Core,
  record: WorkRecord,
  spec: ResolvedSpec,
  s: Extract<Step, { effect: unknown }>,
): Promise<{ record: WorkRecord; attempt?: { provider: EffectPort; intent: EffectIntent } }> {
  const subject = resolveRef(record.state, s.effect.subject)
  const decided = decisionOf(record, s.id)
  // ADR-0004 decision 12: only a pass on this exact subject allows the effect; the one exception is an inconclusive verdict (a check the base fails too, df-25) that a human approved.
  const notPass = s.effect.requires.map((stepId) => [stepId, verdictOf(record.state, spec, stepId)] as const).filter(([, verdict]) => verdict !== 'pass')
  const acceptedInconclusive = notPass.length > 0 && notPass.every(([, verdict]) => verdict === 'inconclusive')
  if (acceptedInconclusive && !decided) {
    return {
      record: await core.finish(record, 'held', `inconclusive verification needs an operator decision: ${notPass.map(([id]) => id).join(', ')}`, {
        awaiting: s.id,
        hold: 'inconclusive',
      }),
    }
  }
  if (notPass.length && !acceptedInconclusive) {
    return {
      record: await core.finish(
        record,
        'failed',
        `${s.id} needs a passing verdict on its subject: ${notPass.map(([id, v]) => `${id}=${v ?? 'missing'}`).join(', ')}`,
      ),
    }
  }
  const provider = core.capabilities.routeEffect(s.effect.capability).selected
  if (!provider) return { record: await core.finish(record, 'failed', `no enabled provider offers ${s.effect.capability} for step ${s.id}`) }
  const kind = core.specs.kindOf(subject)
  if (!kind || !provider.accepts.includes(kind))
    return { record: await core.finish(record, 'failed', `${provider.ref} publishes ${provider.accepts.join(', ')}, not ${kind ?? 'a missing Artifact'}`) }
  const changedTests = record.state.changedTests?.[subject]
  const first = record.events[0]
  const read = first?.type === 'admitted' && first.input ? core.specs.taskOf(first.input) : undefined
  const intent: EffectIntent = {
    operationId: `op:${createHash('sha256').update(`${record.id}\n${s.id}\n${subject}`).digest('hex')}`,
    workId: record.id,
    stepId: s.id,
    capability: s.effect.capability,
    subject,
    params: withBranch(s.effect.capability, s.effect.params, read?.task.branch),
    required: requiredOf(core, record, s),
    ...(changedTests ? { changedTests } : {}),
  }
  const why = provider.approval(intent)
  if (why && !decided) return { record: await core.finish(record, 'held', `${s.id} awaits operator approval: ${why}`, { awaiting: s.id, hold: 'approval' }) }
  record = await core.append(record, {
    type: 'effect-intended',
    stepId: s.id,
    operationId: intent.operationId,
    capability: intent.capability,
    subject,
    params: intent.params,
    provider: { ref: provider.ref, version: provider.version },
  })
  return { record, attempt: { provider, intent } }
}
