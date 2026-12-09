/** Driving a Work: its lock, the advance loop, drain and hold of Workers, cancel and retry (docs/architecture/host.md). */
import { WorkError } from './errors.ts'
import { dependentsOf, settled, verdictOf } from './next-move.ts'
import { TERMINAL, type WorkRecord } from './record.ts'
import { isEffectStep, isVerifyStep, isWorkerStep } from './workflow.ts'
import { recover, recoverToRun, settleEffect } from './effects-run.ts'
import { step } from './step-dispatch.ts'
import { readingsFor } from './worker-attempt.ts'
import type { QuotaReading } from './headroom.ts'
import type { Core, Turn, CancelRequest, Command, RetryOptions } from './controller-types.ts'
import { lastReason } from './controller-helpers.ts'

/** Advance until the Work is terminal, holding its lock. `started` is called once the lock is held, before the first step. */
export async function run(core: Core, workId: string, command?: Command, started?: () => void): Promise<WorkRecord> {
  const release = await enter(core, workId, command)
  try {
    started?.()
    return await drive(core, workId)
  } finally {
    leave(core, workId, release)
  }
}

/** Take the Work's lock; throws when it is already being run. Returns the release. */
export function lock(core: Core, workId: string): () => void {
  if (core.locked.has(workId)) throw new WorkError(`${workId} is already being run`)
  core.locked.add(workId)
  return () => {
    core.locked.delete(workId)
  }
}

/** In the lane, take the Work's lock, so runs and cancels reach it in the order they were asked. */
export function enter(core: Core, workId: string, command?: Command): Promise<() => void> {
  return core.lane(`drive:enter ${workId}`, async () => {
    const release = lock(core, workId)
    if (command) expect(core, workId, command)
    return release
  })
}

export function leave(core: Core, workId: string, release: () => void): void {
  core.expected.delete(workId)
  release()
}

/** The command's receipt is written with the next `terminal` event of the Work. */
export function expect(core: Core, workId: string, command: Command): void {
  core.expected.set(workId, [...(core.expected.get(workId) ?? []), { commandId: command.id, args: command.args, result: { workId, status: 'running' } }])
}

/**
 * Advance until the Work is terminal; the caller holds the lock. Each
 * decision is a section of the lane over the latest committed record; an
 * attempt runs outside it and comes back in to be observed. Several attempts
 * of the Work may be in flight at once.
 */
export async function drive(core: Core, workId: string): Promise<WorkRecord> {
  core.driving.add(workId)
  try {
    return await advanceToEnd(core, workId)
  } finally {
    core.driving.delete(workId)
  }
}

export async function advanceToEnd(core: Core, workId: string): Promise<WorkRecord> {
  // An effect left unsettled is reconciled and applied outside the lane (settleEffect): only its observations enter it.
  // It counts as an attempt, counted in the lane, so a drain waits for it as it did while it ran in the lane.
  const pending = await core.lane(`drive:recover ${workId}`, async () => {
    const found = await recoverToRun(core, core.require(workId))
    core.attempts += found.length
    return found
  })
  try {
    for (const effect of pending) await settleEffect(core, workId, effect)
  } finally {
    core.attempts -= pending.length
    if (pending.length && core.attempts === 0) for (const wake of core.quiet) wake()
  }
  const flying = new Set<Promise<void>>()
  const failures: unknown[] = []
  const fly = (settle: () => Promise<WorkRecord>) => {
    // A failed attempt is kept, not thrown here: only the drive's own loop rejects.
    const done: Promise<void> = settle()
      .then(
        () => undefined,
        (error) => {
          failures.push(error)
        },
      )
      .finally(() => {
        flying.delete(done)
        if (--core.attempts === 0) for (const wake of core.quiet) wake()
        // A decision made while it was still in flight is out of date.
        core.epoch++
      })
    flying.add(done)
  }
  // An attempt's observation may end the Work, so the record is read again at each turn.
  while (!TERMINAL.has(core.require(workId).state.status)) {
    // Quotas are read before the lane section, which decides from them; a reading may spawn a CLI.
    const readings = await readingsFor(core, core.require(workId))
    const turn = await core.lane(`drive:turn ${workId}`, async () => {
      const decided = await advance(core, workId, flying.size > 0, readings)
      core.attempts += decided.settles.length
      return decided
    })
    for (const settle of turn.settles) fly(settle)
    if (failures.length) throw failures[0]
    if (TERMINAL.has(turn.record.state.status)) break
    if (turn.waiting) {
      // With nothing of its own in flight, the Work asks whether a lost attempt it waits on is gone by now.
      if (!flying.size && core.slots.uncertain().length && (await core.slots.settle()).length) continue
      if (core.epoch === turn.epoch) await idle(core, workId, flying)
    }
    if (failures.length) throw failures[0]
  }
  core.waitingForCheck.delete(workId)
  core.accounts.stopWork(workId)
  // A step may fail the Work while others are in flight: they are observed, after the terminal event.
  await Promise.all(flying)
  if (failures.length) throw failures[0]
  return core.require(workId)
}

/** Wait until an attempt of the Work reports, or a slot is freed or a cancel asked. */
export async function idle(core: Core, workId: string, flying: Set<Promise<void>>): Promise<void> {
  const changed = new Promise<void>((wake) => core.waiters.set(workId, wake))
  try {
    await Promise.race([...flying, changed])
  } finally {
    core.waiters.delete(workId)
  }
}

/** Wake the waiting drives, in Work admission order. */
export function notify(core: Core): void {
  core.epoch++
  const order = [...core.table.keys()]
  const woken = [...core.waiters.keys()].sort((a, b) =>
    admittedAt(core, a) < admittedAt(core, b) ? -1 : admittedAt(core, a) > admittedAt(core, b) ? 1 : order.indexOf(a) - order.indexOf(b),
  )
  for (const workId of woken) core.waiters.get(workId)?.()
}

export function admittedAt(core: Core, workId: string): string {
  return core.table.get(workId)?.events[0]?.at ?? ''
}

export async function advance(core: Core, workId: string, busy: boolean, readings?: ReadonlyMap<string, QuotaReading>): Promise<Turn> {
  const record = core.require(workId)
  const cancel = core.cancels.get(workId)
  const unknown = Object.values(record.state.effects).find((e) => e.state === 'unknown')
  // Cancelling, or holding on an unknown effect, waits for the attempts in flight: they are aborted or finish, and are recorded first.
  if (busy && (cancel || unknown)) return { record, settles: [], waiting: true, epoch: core.epoch }
  if (cancel) return { record: await cancelled(core, record, cancel), settles: [], epoch: core.epoch }
  if (unknown)
    return {
      record: await core.finish(
        record,
        'held',
        `the outcome of ${unknown.stepId} is unknown: ${lastReason(record, unknown.stepId)}; check the remote, then run the Work again`,
      ),
      settles: [],
      epoch: core.epoch,
    }
  return step(core, record, busy, readings)
}

/** Stop dispatching new attempts, and resolve once none is running. Works are still admitted and run; their drives wait. */
export async function drain(core: Core): Promise<void> {
  core.draining = true
  // A section that began before has finished and counted what it dispatched; any later one sees the flag.
  await core.lane('drain', async () => {})
  while (core.attempts > 0) await new Promise<void>((wake) => core.quiet.add(wake))
  core.quiet.clear()
}

/**
 * Item inst-2: while `system update` builds and checks a release, start no new Worker attempt, so the drain at its switch
 * waits for fewer. Verify and effect attempts still start: the release check is a verify attempt on this Host. Lifting it
 * wakes the drives that wait at the gate.
 */
export function holdWorkers(core: Core, on: boolean): void {
  if (core.workersHeld === on) return
  core.workersHeld = on
  if (!on) notify(core)
}

/** The unfinished Works a drive is advancing, once every drive has settled at the gate of a drain. */
export async function held(core: Core): Promise<string[]> {
  // The drives that just saw an attempt report reach the gate within the event loop's next turn.
  await new Promise((resolve) => setImmediate(resolve))
  await core.lane('held', async () => {})
  return [...core.driving].filter((id) => !TERMINAL.has(core.require(id).state.status))
}

export function runningElsewhere(core: Core, workId: string): boolean {
  return core.locked.has(workId)
}

/**
 * Cancel Work. A live host running it is asked to stop its attempt (it
 * records the outcome itself); otherwise the outcome is recorded here.
 */
export async function cancel(core: Core, workId: string, request: CancelRequest, command?: Command): Promise<'requested' | WorkRecord> {
  return core.lane(`cancel ${workId}`, async () => {
    const record = core.require(workId)
    if (TERMINAL.has(record.state.status) && record.state.status !== 'held') throw new WorkError(`${workId} is already ${record.state.status}`)
    // A held Work may be dropped unless an effect is applied or not known (never dropped silently).
    if (record.state.status === 'held')
      for (const effect of Object.values(record.state.effects))
        if (effect.state === 'applied' || effect.state === 'intended' || effect.state === 'unknown')
          throw new WorkError(`${workId} is held and step ${effect.stepId} has an effect that is ${effect.state}; it cannot be cancelled, only decided`)
    if (core.locked.has(workId)) {
      core.cancels.set(workId, request)
      notify(core)
      // The run that holds the Work records the cancellation; its terminal event carries this receipt too.
      if (command) expect(core, workId, command)
      return 'requested'
    }
    const release = lock(core, workId)
    if (command) expect(core, workId, command)
    try {
      return await cancelled(core, record, request)
    } finally {
      leave(core, workId, release)
    }
  })
}

/**
 * Take over a failed or cancelled Worker step with a new attempt, optionally
 * only by `worker`. The new attempt gets the same recorded inputs plus, as
 * `previous`, the partial output the last attempt left. A verify step is
 * asked again on the same subject with the same pinned criteria; its last
 * verdict stays recorded and no longer counts. Then run.
 */
export async function retry(core: Core, workId: string, options: RetryOptions, command?: Command, started?: () => void): Promise<WorkRecord> {
  const release = await enter(core, workId, command)
  try {
    await core.lane(`retry:reopen ${workId}`, () => reopen(core, workId, options))
    started?.()
    return await drive(core, workId)
  } finally {
    leave(core, workId, release)
  }
}

export async function reopen(core: Core, workId: string, options: RetryOptions): Promise<void> {
  const record = core.require(workId)
  if (!['failed', 'cancelled', 'held'].includes(record.state.status))
    throw new WorkError(`only failed, cancelled or held Work is retried; ${workId} is ${record.state.status}`)
  if (options.worker && !core.capabilities.workerRefs().includes(options.worker))
    throw new WorkError(`no enabled Worker ${options.worker}; enabled: ${core.capabilities.workerRefs().join(', ') || 'none'}`)
  const spec = core.specOf(record)
  const step = options.step
    ? spec.steps.find((s) => s.id === options.step && (isWorkerStep(s) || isVerifyStep(s) || isEffectStep(s)))
    : spec.steps
        .filter(isWorkerStep)
        .find((s) => ['failed', 'cancelled', 'pending'].includes(record.state.steps[s.id]!.state) && (s.dependsOn ?? []).every((d) => settled(record.state, d)))
  if (!step)
    throw new WorkError(
      options.step ? `${options.step} is not a Worker, verify or effect step of ${workId}` : `${workId} has no Worker step to take over; name one with --step`,
    )
  // Choosing among runs of a check would let an agent keep the lucky one: verifying again is the operator's.
  // `work.retry` (the caller socket) never does it, whatever the caller says it is; `work.verifyAgain` (the operator socket) does, for a human.
  if (isVerifyStep(step) && !options.verifyAgain)
    throw new WorkError(
      `${step.id} is a verify step: only the Operator verifies again, in a terminal with \`system work retry ${workId} --step ${step.id}\`; tell the operator`,
    )
  if (options.verifyAgain && options.caller.type === 'agent')
    throw new WorkError(`only a human verifies again; an ${options.caller.type} should tell the operator`)
  if (options.verifyAgain && !isVerifyStep(step)) throw new WorkError(`${step.id} is not a verify step; retry it with work.retry`)
  if (!isWorkerStep(step) && options.worker)
    throw new WorkError(`${step.id} is ${isVerifyStep(step) ? 'a verify' : 'an effect'} step; --worker names Workers only`)
  if (!(step.dependsOn ?? []).every((d) => settled(record.state, d))) throw new WorkError(`step ${step.id} depends on steps that have not succeeded`)
  // A cancelled or failed attempt leaves its partial output; a step that succeeded (a Work held at publish or for an inconclusive verdict) leaves its change.
  const kept = record.state.steps[step.id]!
  const partial = Object.values(kept.partial ?? {})[0] ?? (isWorkerStep(step) ? kept.outputs[step.outputs[0]!] : undefined)
  const reset = [step.id, ...dependentsOf(spec, step.id)]
  // As an automatic reopen does (next-move.ts): the last failing verdict on a verify step after this one is handed on as `failure`, with a conflict's moved tip as `base`.
  const verdict = isWorkerStep(step)
    ? record.events.findLast((e) => e.type === 'verified' && reset.includes(e.stepId) && verdictOf(record.state, spec, e.stepId) === 'fail')
    : undefined
  core.cancels.delete(workId)
  await core.append(record, {
    type: 'reopened',
    caller: options.caller,
    stepId: step.id,
    reason: options.reason,
    worker: options.worker,
    previous: partial,
    ...(verdict?.type === 'verified' ? { failure: verdict.verdictId, ...(verdict.base ? { base: verdict.base } : {}) } : {}),
    reset,
  })
}

/** Record cancellation as terminal; a still-running step is marked lost first. */
export async function cancelled(core: Core, record: WorkRecord, request: CancelRequest): Promise<WorkRecord> {
  record = await recover(core, record)
  const done = await core.append(record, {
    type: 'terminal',
    outcome: 'cancelled',
    reason: `cancelled by ${request.caller.type} ${request.caller.operatorId}: ${request.reason}`,
    results: {},
    caller: request.caller,
  })
  core.cancels.delete(record.id)
  return done
}
