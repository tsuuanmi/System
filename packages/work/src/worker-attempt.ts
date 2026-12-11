/** A Worker attempt: choose the Account and dispatch (in the lane), run it (outside), observe its result (in the lane). */
import { randomUUID } from 'node:crypto'
import { rerunOf, resolveRef, retryMove, settled } from './next-move.ts'
import { CLOCKS } from './clocks.ts'
import { cpuWaitReason } from './pressure.ts'
import { usageRecord } from './usage.ts'
import { withReasons } from './changed-tests.ts'
import type { WorkerPort } from './registry.ts'
import type { WorkRecord } from './record.ts'
import { isWorkerStep, type ResolvedSpec, type Step } from './workflow.ts'
import type { Core, WorkerAttempt, WorkerExecution } from './controller-types.ts'
import { isJudged, pick, failedOutsideAccounts, retryableFailedAccounts, waited } from './controller-helpers.ts'
import type { FailureFields } from './failure.ts'
import type { QuotaReading } from './headroom.ts'

/** In the lane: decide from the committed record and append `dispatched`; `attempt` is absent when the step failed instead, `blocked` when its Account has no free slot. */
export async function dispatchWorker(
  core: Core,
  record: WorkRecord,
  s: Extract<Step, { capabilities: string[] }>,
  taken: ReadonlyMap<string, QuotaReading> = new Map(),
): Promise<{ record: WorkRecord; attempt?: WorkerAttempt; blocked?: boolean }> {
  const inputs = Object.fromEntries(Object.entries(s.inputs ?? {}).map(([name, ref]) => [name, resolveRef(record.state, ref)]))
  const takeover = record.state.steps[s.id]!.reopening
  for (const name of ['previous', 'failure', 'base'] as const) if (takeover?.[name]) inputs[name] = takeover[name]!
  const admitted = record.events[0]
  const only = takeover?.worker ?? (admitted?.type === 'admitted' ? admitted.worker : undefined)
  const waitKey = `${record.id}/${s.id}`
  const capableAny = core.capabilities.rankable(s.capabilities, only)
  const excluded = failedOutsideAccounts(
    record,
    s.id,
    capableAny.map((w) => w.ref),
  )
  if (capableAny.length > 0 && capableAny.every((w) => excluded.has(w.ref))) {
    const last = record.events.findLast((e) => e.type === 'observed' && e.stepId === s.id && e.status === 'failed')
    return { record: await core.finish(record, 'failed', last?.type === 'observed' && last.reason ? last.reason : `step ${s.id} failed`) }
  }
  // The readings were taken before the lane section (readingsFor) and are recorded with the choice: replay reads the record, never the provider.
  const capable = core.capabilities.rankable(s.capabilities, only, (w) => !excluded.has(w.ref) && core.slots.hasFree(w))
  const readings = new Map([...taken].filter(([ref, reading]) => capable.some((w) => w.ref === ref) || ('unreadable' in reading && reading.locked)))
  const failed = await failedOnStep(core, record, s.id, capable)
  const route = core.accounts.route(
    core.capabilities,
    { workId: record.id, stepId: s.id, key: waitKey },
    s.capabilities,
    only,
    (w) => core.slots.hasFree(w),
    readings,
    excluded,
    failed,
    providersOf(core, record, s.preferOtherProvider),
  )
  if (route.cpuWait) {
    // psi-1: shown durably once; running attempts go on, the step is routed again at the next retry.
    if (record.state.steps[s.id]!.waiting?.cause !== 'cpu')
      record = await core.append(record, { type: 'waiting', stepId: s.id, cause: 'cpu', reason: cpuWaitReason(route.cpuWait.percent) })
    return { record, blocked: true }
  }
  if (route.quotaWait) {
    // The wait is shown durably once, and again only when its reset changes; the step's dispatch ends it.
    const was = record.state.steps[s.id]!.waiting
    const resetsAt = route.quotaWait.resetsAt
    if (!was || was.cause !== 'quota' || was.resetsAt !== resetsAt)
      record = await core.append(record, { type: 'waiting', stepId: s.id, cause: 'quota', ...(resetsAt ? { resetsAt } : {}) })
    return { record, blocked: true }
  }
  if (route.full) {
    if (!core.waitingForSlot.has(waitKey)) core.waitingForSlot.set(waitKey, Date.now())
    return { record, blocked: true }
  }
  if (!route.selected)
    return {
      record: await core.finish(record, 'failed', `no enabled Worker ${only ? `${only} ` : ''}provides ${s.capabilities.join(', ')} for step ${s.id}`),
    }
  const attemptId = `attempt:${randomUUID()}`
  if (!core.slots.reserve(route.selected, attemptId)) return { record, blocked: true }
  const waitedMs = waited(Math.min(core.waitingForSlot.get(waitKey) ?? Infinity, core.accounts.waitingSince(waitKey) ?? Infinity))
  core.waitingForSlot.delete(waitKey)
  core.accounts.stop(waitKey)
  try {
    record = await core.append(record, {
      type: 'dispatched',
      stepId: s.id,
      attemptId,
      executor: 'worker',
      capability: s.capabilities.join(','),
      selected: route.selected.ref,
      candidates: route.candidates,
      inputs,
      ...waitedMs,
    })
  } catch (error) {
    core.slots.release(route.selected.ref, attemptId)
    throw error
  }
  return {
    record,
    attempt: { workId: record.id, attemptId, step: s, worker: route.selected, inputs, ...(takeover?.reason ? { reopenReason: takeover.reason } : {}) },
  }
}

/** The Providers of the Accounts the named steps were last dispatched to; a step not dispatched yet, or an Account without a Provider, names none. */
function providersOf(core: Core, record: WorkRecord, steps: readonly string[] = []): Set<string> {
  const providers = new Set<string>()
  for (const stepId of steps) {
    const last = record.events.findLast((e) => e.type === 'dispatched' && e.stepId === stepId)
    const provider = last?.type === 'dispatched' ? core.capabilities.workerFor(last.selected)?.provider : undefined
    if (provider !== undefined) providers.add(provider)
  }
  return providers
}

/** route-1: where the step failed retryable before; absent when it did not, so a first dispatch reads no status. */
async function failedOnStep(core: Core, record: WorkRecord, stepId: string, capable: readonly WorkerPort[]) {
  const accounts = retryableFailedAccounts(record, stepId)
  if (accounts.size === 0) return undefined
  const runtimeOf = new Map<string, string>()
  for (const w of new Set([...capable, ...[...accounts].map((ref) => core.capabilities.workerFor(ref)).filter((w): w is WorkerPort => !!w)])) {
    try {
      const status = await w.status?.()
      if (status) runtimeOf.set(w.ref, status.runtime)
    } catch {
      // An Account whose status cannot be read has no known Runtime: it is ranked by its own failures only.
    }
  }
  return { accounts, runtimes: new Set([...accounts].map((ref) => runtimeOf.get(ref)).filter((r): r is string => !!r)), runtimeOf }
}

/**
 * Outside the lane: the quota of each Worker that could take a step the Work may dispatch next. A reading that is missing or
 * stale spawns a CLI, so it never waits in the lane. A Worker without a free slot is not read; one freed since is routed unread.
 */
export async function readingsFor(core: Core, record: WorkRecord): Promise<Map<string, QuotaReading>> {
  const { state } = record
  const spec = core.specOf(record)
  // The step a failing verdict reopens in the lane still reads succeeded here; retryMove is pure, so it is asked now.
  const reopening = retryMove(record, spec)?.event.stepId
  // Steps ready to start, and failed ones a retry may reopen in the same section.
  const next = spec.steps.filter(
    (s): s is Extract<Step, { capabilities: string[] }> =>
      isWorkerStep(s) &&
      (s.id === reopening ||
        state.steps[s.id]!.state === 'failed' ||
        (state.steps[s.id]!.state === 'pending' && (s.dependsOn ?? []).every((d) => settled(state, d)))),
  )
  const admitted = record.events[0]
  const workers = new Map<string, WorkerPort>()
  for (const s of next) {
    const only = state.steps[s.id]!.reopening?.worker ?? (admitted?.type === 'admitted' ? admitted.worker : undefined)
    const excluded = failedOutsideAccounts(
      record,
      s.id,
      core.capabilities.rankable(s.capabilities, only).map((w) => w.ref),
    )
    for (const w of core.capabilities.rankable(s.capabilities, only, (w) => !excluded.has(w.ref) && core.slots.hasFree(w))) workers.set(w.ref, w)
  }
  // lockkind-3: a locked Account pauses its Runtime, so its reading is taken whatever it can do (a locked one spawns nothing).
  return readQuotas(core, core.capabilities.ofRuntimesOf([...workers.values()]))
}

/** The quota of each of the Workers that has one; a reader that throws is an unreadable Account, never a failed step. */
export async function readQuotas(core: Core, workers: readonly WorkerPort[]): Promise<Map<string, QuotaReading>> {
  const read = await Promise.all(
    workers
      .filter((w) => w.quota)
      .map(async (w): Promise<[string, QuotaReading]> => {
        try {
          return [w.ref, await w.quota!()]
        } catch (error) {
          return [w.ref, { unreadable: (error as Error).message }]
        }
      }),
  )
  return new Map(read)
}

/** Outside the lane: run the Worker, touching no Work state. */
export async function executeWorker(core: Core, attempt: WorkerAttempt): Promise<WorkerExecution> {
  const { workId, attemptId, step: s, inputs, reopenReason } = attempt
  const abort = new AbortController()
  const poll = setInterval(() => {
    if (core.cancels.get(workId)) abort.abort()
  }, CLOCKS.cancelPollMs)
  // A poll never keeps the process alive by itself.
  poll.unref()
  const progress = core.running.start({ workId, stepId: s.id, attemptId, worker: attempt.worker.ref })
  try {
    return {
      result: await attempt.worker.run({
        workId,
        attemptId,
        stepId: s.id,
        capabilities: s.capabilities,
        inputs,
        outputs: s.outputs,
        ...(s.optionalOutputs ? { optionalOutputs: s.optionalOutputs } : {}),
        instructions: s.instructions,
        ...(reopenReason ? { reopenReason } : {}),
        signal: abort.signal,
        progress,
      }),
      aborted: abort.signal.aborted,
    }
  } catch (error) {
    return {
      result: { status: abort.signal.aborted ? 'cancelled' : 'failed', outputs: {}, reason: `the Worker threw: ${(error as Error).message}` },
      aborted: abort.signal.aborted,
    }
  } finally {
    clearInterval(poll)
    core.running.end(attemptId)
  }
}

/** In the lane: read the committed record again and append the outcome. */
export async function observeWorker(core: Core, attempt: WorkerAttempt, { result, aborted }: WorkerExecution, spec: ResolvedSpec): Promise<WorkRecord> {
  const { workId, attemptId, step: s } = attempt
  let { status, reason } = result
  if (aborted) status = 'cancelled'
  const outputs = status === 'succeeded' ? result.outputs : {}
  let unchangedAfter: string | undefined
  let noChange = false
  let dropped: string | undefined
  if (status === 'succeeded') {
    // A Worker's word is not its output: every declared slot must name a stored Artifact.
    const missing = [
      ...s.outputs.filter((slot) => !outputs[slot] || !core.specs.exists(outputs[slot])),
      ...(s.optionalOutputs ?? []).filter((slot) => outputs[slot] && !core.specs.exists(outputs[slot])),
    ]
    if (missing.length) [status, reason] = ['failed', `the Worker reported success without stored outputs ${missing.join(', ')}`]
    // A change that is judged or published must be one: a Worker that changed nothing fails here, not three steps later.
    // Only a first output that a later verify or effect step takes as its subject, so a read-only step's `checkout` stays unchanged.
    // A step that wrote its optional output has said the Item already holds: its change is meant to be the base (Satisfied, ro-15).
    // It counts only from an attempt that started from the Task's base and changed nothing: one that was handed a previous change
    // starts from that change, so "holds at the base" says nothing about the Task's base, and one that changed files says the opposite.
    const written = (s.optionalOutputs ?? []).filter((slot) => outputs[slot])
    if (status === 'succeeded' && written.length && s.outputs[0] && !s.mayBeEmpty && isJudged(spec, s.id, s.outputs[0])) {
      const why = core.require(workId).state.steps[s.id]?.reopening?.previous
        ? "the attempt was reopened with a previous change, so it did not start from the Task's base"
        : !core.specs.unchangedBase(outputs[s.outputs[0]]!)
          ? 'the attempt changed files'
          : undefined
      if (why) {
        for (const slot of written) delete outputs[slot]
        dropped = `${written.join(', ')} dropped: ${why}`
      }
    }
    const holds = (s.optionalOutputs ?? []).some((slot) => outputs[slot])
    if (status === 'succeeded' && s.outputs[0] && !s.mayBeEmpty && !holds && isJudged(spec, s.id, s.outputs[0])) {
      const base = core.specs.unchangedBase(outputs[s.outputs[0]]!)
      if (base) {
        noChange = true
        const said = result.message?.replace(/\s+/g, ' ').trim()
        unchangedAfter = rerunOf(core.require(workId), s)
        if (unchangedAfter) {
          // The step was reopened by a failing check and changed nothing: the check runs again on the change it failed.
          outputs[s.outputs[0]] = core.require(workId).state.steps[s.id]!.reopening!.previous!
          reason = `no change: ran the check again on the same change${said ? `. The Worker said: ${said.length > 300 ? `${said.slice(0, 300)}…` : said}` : ''}`
        } else if (core.require(workId).state.steps[s.id]?.reopening?.previous) {
          // The attempt started from the change it was handed and left it as it is: the Worker confirms that change is complete.
          outputs[s.outputs[0]] = core.require(workId).state.steps[s.id]!.reopening!.previous!
          reason = `no change: the carried change is complete${said ? `. The Worker said: ${said.length > 300 ? `${said.slice(0, 300)}…` : said}` : ''}`
        } else
          [status, reason] = [
            'failed',
            `no change: the working tree is the same as the base commit ${base.slice(0, 7)}${said ? `. The Worker said: ${said.length > 300 ? `${said.slice(0, 300)}…` : said}` : ''}`,
          ]
      }
    }
  }
  // donetest-1: a develop change must touch each entry test its Item's Done when names; the step's retry gives the Worker one more attempt.
  // Not a Satisfied attempt (it wrote an optional output, so `holds`), not a Task without an Item, not another Workflow.
  let untouched: string[] = []
  if (status === 'succeeded' && !noChange && spec.workflow.id === 'develop' && s.outputs[0] && !s.mayBeEmpty && isJudged(spec, s.id, s.outputs[0])) {
    const input = core.require(workId).state.input
    const change = outputs[s.outputs[0]]
    const holds = (s.optionalOutputs ?? []).some((slot) => outputs[slot])
    if (input && change && !holds && core.specs.unchangedEntryTests) {
      try {
        untouched = await core.specs.unchangedEntryTests(change, input)
      } catch {
        /* a Task base or Item that cannot be read is never a failure of the step */
      }
      if (untouched.length) {
        status = 'failed'
        reason = `no change to the test${untouched.length > 1 ? 's' : ''} the Item's Done when names: ${untouched.join(', ')} ${untouched.length > 1 ? 'are' : 'is'} as at the Task's base`
      }
    }
  }
  if (dropped) reason = reason ? `${reason}. ${dropped}` : dropped
  // tr-1: disclosure only; a change that edits or deletes an existing test is listed with the Worker's reason, and nothing here holds the step.
  let changedTests: ReturnType<typeof withReasons> | undefined
  const changeId = status === 'succeeded' ? outputs[s.outputs[0] ?? ''] : undefined
  if (changeId && core.specs.changedTests) {
    try {
      const files = await core.specs.changedTests(changeId, core.require(workId).state.input)
      if (files?.length) changedTests = unchangedAfter ? core.require(workId).state.changedTests?.[changeId] : withReasons(files, result.message)
    } catch {
      /* a list that cannot be read is never a failure of the step */
    }
  }
  const partial = Object.fromEntries(Object.entries(result.partial ?? {}).filter(([, id]) => core.specs.exists(id)))
  // A cancel request is recorded by the drive, once every attempt of the Work has reported.
  // The attempt's failure as fields: the Runtime's own, else the web Runtime's `cause` marker, else the controller's `no-change`.
  const failure: FailureFields | undefined =
    status !== 'failed'
      ? undefined
      : (result.failure ??
        (result.cause
          ? { kind: result.cause }
          : noChange
            ? { kind: 'no-change' }
            : untouched.length
              ? { kind: 'no-change', cause: 'entry-test-unchanged' }
              : undefined))
  const limited = status === 'failed' && !aborted && failure?.kind === 'quota'
  if (limited) {
    // Out until the reset the Runtime reported, else 5 hours: no reader failing can put it back in routing sooner.
    const resetsAt = failure?.resetsAt === undefined ? NaN : Date.parse(failure.resetsAt)
    core.accounts.limit(attempt.worker.ref, Number.isFinite(resetsAt) ? resetsAt : undefined)
    // Drop the cached reading and read it again now; an unreadable Account is never a failure.
    try {
      await attempt.worker.quota?.(true)
    } catch {
      /* routing reads it again */
    }
  }
  return core.append(core.require(workId), {
    type: 'observed',
    stepId: s.id,
    attemptId,
    status,
    outputs: status === 'succeeded' ? pick(outputs, [...s.outputs, ...(s.optionalOutputs ?? []).filter((slot) => outputs[slot])]) : {},
    reason,
    usage: usageRecord(result.usage, result.usageGap),
    ...(Object.keys(partial).length ? { partial } : {}),
    ...(result.log && core.specs.exists(result.log) ? { log: result.log } : {}),
    ...(result.prompt && core.specs.exists(result.prompt) ? { prompt: result.prompt } : {}),
    ...(result.summary ? { summary: result.summary } : {}),
    ...(result.finalResult ? { finalResult: result.finalResult } : {}),
    ...(result.executor ? { worker: result.executor } : {}),
    ...(limited ? { limited: true as const } : {}),
    ...(unchangedAfter ? { unchangedAfter } : {}),
    ...(failure ? { failure } : {}),
    ...(noChange ? { noChange: true as const } : {}),
    ...(changedTests?.length ? { changedTests } : {}),
    // An Account that no longer offers the step's capabilities left routing because of this failure: another may take it (ro-12).
    ...(status === 'failed' && (result.retryable || s.capabilities.some((c) => !attempt.worker.capabilities.includes(c))) && !aborted
      ? { retryable: true as const }
      : {}),
  })
}
