/**
 * The Work Controller: one generic interpreter for every Workflow, with no
 * domain-specific branch (ADR-0002 decision 3; scheduling and recovery:
 * docs/architecture/host.md). Each attempt is three phases: dispatch and
 * observe run in the commit lane and read the latest committed record;
 * execute runs outside it and touches no Work state.
 */
import { createHash, randomUUID } from 'node:crypto'
import { canonicalJson } from '@system/artifacts/contract'
import { z } from 'zod'
import { WorkError } from './errors.ts'
import { noLane, type Lane } from './lane.ts'
import { acceptMove, decisionOf, dependentsOf, nextMove, rerunOf, resolveRef, retryMove, settled, verdictOf, type Finish } from './next-move.ts'
import { AccountAdmission } from './admission.ts'
import { CLOCKS } from './clocks.ts'
import { cpuWaitReason, type PressureReader } from './pressure.ts'
import type { FailureFields } from './failure.ts'
import { isAccountRetryableOutside, outsideCause } from './outside.ts'
import { DEFAULT_STALL_MINUTES, LiveAttempts, type LiveAttempt } from './live.ts'
import type { Task, Verdict } from './kinds.ts'
import { askVerifier, firstRunOf, refusedResult, settleVerdict, type VerifierPin } from './verification.ts'
import { usageRecord } from './usage.ts'
import { Slots, checkAccount, type LostAttempt } from './slots.ts'
import type { Decide } from './gate.ts'
import type { QuotaReading } from './headroom.ts'
import { withReasons, type ChangedTest } from './changed-tests.ts'
import {
  type Capabilities,
  type EffectIntent,
  type EffectOutcome,
  type EffectPort,
  type Reconciled,
  type VerifierPort,
  type VerifyResult,
  type WorkerPort,
  type WorkerResult,
} from './registry.ts'
import { TERMINAL, fold, workRecordSchema, type Caller, type NewEvent, type Receipt, type WorkEvent, type WorkRecord, type WorkState } from './record.ts'
import { isEffectStep, isVerifyStep, isWorkerStep, stepSchema, type ResolvedSpec, type Step } from './workflow.ts'

/** The Work table: one key per Work, changed only by atomic `update`. */
export interface WorkTable {
  get(key: string): WorkRecord | undefined
  put(key: string, value: WorkRecord): Promise<void>
  update(key: string, fn: (current: WorkRecord) => WorkRecord): Promise<WorkRecord>
  keys(): IterableIterator<string>
}

/** The Artifact operations the controller needs. */
export interface SpecStore {
  putSpec(spec: ResolvedSpec, caller: Caller): Promise<string>
  getSpec(specId: string): ResolvedSpec | undefined
  exists(id: string): boolean
  /** The kind of a stored Artifact. */
  kindOf(id: string): string | undefined
  /** The base commit of a stored `git-tree@1` Artifact whose tree is its base's own tree (a change that changes nothing); undefined otherwise. */
  unchangedBase(id: string): string | undefined
  /** tr-1: the existing tests a stored `git-tree@1` change modified or deleted, computed from git against the base of the Work's input Task `task` when it has one (whatever attempt produced the change), else against its own base (parent); undefined for any other Artifact or a change without a base. */
  changedTests?(id: string, task?: string): Promise<ChangedTest[] | undefined>
  /** The commit of a stored `git-tree@1` Artifact (a change); undefined for any other Artifact. */
  commitOf?(id: string): string | undefined
  /** Store a `verdict@1` Artifact; returns its ID. */
  putVerdict(verdict: Verdict): Promise<string>
  /** A stored Task, and the repository of its base commit; undefined when `id` is not a Task. */
  taskOf(id: string): { task: Task; repository?: string } | undefined
  /** Store a copy of Task `id` with `note` added to its context as a text Artifact; returns the copy's ID. */
  withNote(id: string, note: string, caller: Caller): Promise<string>
}

export const SPEC_KIND = 'workflow-spec'
export const SPEC_SCHEMA_VERSION = 1

/** The zod schema of a resolved spec, for the `workflow-spec@1` Artifact kind. */
export const resolvedSpecSchema = z
  .object({
    workflow: z.object({ id: z.string(), version: z.number().int().positive() }).strict(),
    steps: z.array(stepSchema).min(1).max(32),
  })
  .strict()

export interface Admission {
  spec: ResolvedSpec
  input?: string
  /** Only this Worker may take the Work's Worker steps; it must be enabled and offer each step's capabilities. */
  worker?: string
  /** Allow a Work for an Item that already has a running or held one. */
  force?: boolean
  caller: Caller
  source: { kind: 'workflow-file' | 'direct-task'; path?: string; fileHash?: string }
}

/** A command that is to leave a receipt in the Work it changes: its client ID and the hash of its arguments. */
export interface Command {
  id: string
  args: string
}

/** What `retry` is told: which step and Worker take over, by whom and why. */
export interface RetryOptions {
  worker?: string
  step?: string
  caller: Caller
  reason: string
  /** Set only by the Operator's `work.verifyAgain` (served on the operator socket): the one way to run a verify step again. */
  verifyAgain?: true
}

/** A human's approval or denial of what held Work awaits (GLOSSARY: Approval). */
export interface Approval {
  decision: 'approved' | 'denied'
  caller: Caller
  reason: string
}

/** What one turn of a drive decided: the record now, and, for each attempt dispatched, how to finish it. */
interface Turn {
  record: WorkRecord
  /** Execute outside the lane, then observe in it. */
  settles: (() => Promise<WorkRecord>)[]
  /** Nothing more can be done until an attempt reports or a slot is freed. */
  waiting?: boolean
  /** The slot epoch the decision was made at: a change since means the wait is over. */
  epoch: number
}

/** A dispatched Worker attempt: what `execute` needs and `observe` reports on. */
interface WorkerAttempt {
  workId: string
  attemptId: string
  step: Extract<Step, { capabilities: string[] }>
  worker: WorkerPort
  inputs: Record<string, string>
  reopenReason?: string
}

/** What a Worker run produced, and whether a cancel request stopped it. */
interface WorkerExecution {
  result: WorkerResult
  aborted: boolean
}

/** A dispatched verifier attempt; `refusal` is why it is not asked at all. */
interface VerifierAttempt {
  workId: string
  attemptId: string
  step: Extract<Step, { verify: unknown }>
  verifier: VerifierPort
  subject: string
  criteria: string
  /** The step's further inputs, resolved. */
  inputs: Record<string, string>
  /** Evidence of this step's earlier verdicts against the same criteria that were not a pass, oldest first. */
  earlier: string[]
  /** The verifier and version pinned at admission, if any. */
  pin?: VerifierPin
}

/** What a listener of `onChange` is told after an event is committed. */
export interface WorkChange {
  workId: string
  status: WorkState['status']
  /** The `seq` of the event just committed: 0 for an admission. */
  seq: number
  /** The event's type, or `stalled` when an attempt of the Work has been quiet for `stallMinutes` (no event). */
  type: WorkEvent['type'] | 'stalled'
}

export interface CancelRequest {
  reason: string
  caller: Caller
}

export class WorkController {
  private readonly table: WorkTable
  private readonly specs: SpecStore
  private readonly capabilities: Capabilities
  /** The Works being run, and the cancel request a running Work polls; the Host owns every Work, so both live in memory. */
  private readonly locked = new Set<string>()
  private readonly cancels = new Map<string, CancelRequest>()
  private readonly lane: Lane
  /** Commands whose receipt the next `terminal` event of a Work carries. */
  private readonly expected = new Map<string, Receipt[]>()
  readonly slots: Slots
  /** Changes whenever a slot is freed or a cancel is asked, so a waiting drive does not miss it. */
  private epoch = 0
  /** The drives waiting for such a change, by Work. */
  private readonly waiters = new Map<string, () => void>()
  private readonly listeners = new Set<(change: WorkChange) => void>()
  /** Set by `drain`: no further attempt is dispatched; a drive that would waits. */
  private draining = false
  /** Set by `holdWorkers` (Item inst-2): no further Worker attempt is dispatched; verify and effect attempts still are. */
  private workersHeld = false
  /** The attempts dispatched and not yet reported, counted in the lane where they are dispatched. */
  private attempts = 0
  private readonly quiet = new Set<() => void>()
  /** The Works a drive is advancing now. */
  private readonly driving = new Set<string>()
  /** The Works whose verify step waits for a check slot, in memory only. */
  private readonly waitingForCheck = new Map<string, { stepId: string; verifier: string; since: number }>()
  /** When each Worker step (`<work>/<step>`) first found every capable Account full, in memory only. */
  private readonly waitingForSlot = new Map<string, number>()
  /** Quota waits, limited Accounts and today's attempt counts (ss-5). */
  private readonly accounts: AccountAdmission
  /** The running Worker attempts' progress, in memory only. */
  private readonly running: LiveAttempts

  constructor(
    table: WorkTable,
    specs: SpecStore,
    capabilities: Capabilities,
    lane: Lane = noLane,
    slots: Slots = new Slots(capabilities),
    stallMinutes = DEFAULT_STALL_MINUTES,
    quotaRetryMs = CLOCKS.quotaRetryMs,
    pressure: { read?: PressureReader; max?: number } = {},
  ) {
    this.accounts = new AccountAdmission({
      retryMs: quotaRetryMs,
      ...(pressure.read ? { pressure: pressure.read } : {}),
      ...(pressure.max !== undefined ? { maxCpuPressure: pressure.max } : {}),
      history: () =>
        this.list().flatMap((r) =>
          r.events.flatMap((e) => (e.type === 'dispatched' && e.executor === 'worker' ? [{ ref: e.selected, at: Date.parse(e.at) }] : [])),
        ),
    })
    this.accounts.onWake(() => this.notify())
    this.table = table
    this.specs = specs
    this.capabilities = capabilities
    this.lane = lane
    this.slots = slots
    slots.onFree(() => this.notify())
    this.running = new LiveAttempts(stallMinutes, (workId) => {
      const record = this.table.get(workId)
      if (record) this.tell({ workId, status: record.state.status, seq: record.events.at(-1)!.seq, type: 'stalled' })
    })
  }

  /** Call `listener` after every committed event, in the lane; it must not throw or wait. Returns the way to stop. */
  onChange(listener: (change: WorkChange) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** The one change hook: every append, and the admission, end here. A listener's failure never reaches the Work. */
  private changed(record: WorkRecord): void {
    const event = record.events.at(-1)!
    this.tell({ workId: record.id, status: record.state.status, seq: event.seq, type: event.type })
  }

  private tell(change: WorkChange): void {
    for (const listener of this.listeners) {
      try {
        listener(change)
      } catch {
        /* a listener is not the Work's concern */
      }
    }
  }

  /** The Work's running Worker attempts and what they last reported; empty when none runs. */
  live(workId: string): LiveAttempt[] {
    const waiting = (stepId: string, worker: string, since: number, kind: LiveAttempt['waiting'], until?: string): LiveAttempt => {
      const at = new Date(since).toISOString()
      return {
        stepId,
        attemptId: '',
        worker,
        startedAt: at,
        lastActivityAt: at,
        elapsedSeconds: Math.round((Date.now() - since) / 1000),
        quietSeconds: 0,
        stalled: false,
        waiting: kind,
        ...(until ? { until } : {}),
      }
    }
    const check = this.waitingForCheck.get(workId)
    return [
      ...this.running.of(workId),
      ...this.accounts.waiting(workId).map((w) => waiting(w.stepId, w.worker, w.since, w.cpu === undefined ? 'quota' : 'cpu pressure', w.until)),
      ...(check ? [waiting(check.stepId, check.verifier, check.since, 'a check slot')] : []),
    ]
  }

  private now(): string {
    return new Date().toISOString()
  }

  /**
   * Pin the spec and create the Work record; nothing is dispatched yet. A
   * command's receipt is written with the record. The caller makes sure
   * `workId` is not taken.
   */
  async admit(admission: Admission, options: { workId?: string; command?: Command; decide?: Decide } = {}): Promise<WorkRecord> {
    const usesInput = admission.spec.steps.some((s) => refsOf(s).includes('$work.input'))
    if (usesInput && !admission.input) throw new WorkError('the workflow uses $work.input, but no input Artifact was given')
    if (admission.input && !this.specs.exists(admission.input)) throw new WorkError(`input ${admission.input} is not a stored Artifact`)
    const input = admission.input
    if (admission.worker) {
      if (!this.capabilities.workerRefs().includes(admission.worker))
        throw new WorkError(`no enabled Worker ${admission.worker}; enabled: ${this.capabilities.workerRefs().join(', ') || 'none'}`)
      for (const s of admission.spec.steps.filter(isWorkerStep)) {
        const missing = s.capabilities.filter((c) => !this.capabilities.workerFor(admission.worker!)!.capabilities.includes(c))
        if (missing.length)
          throw new WorkError(`${admission.worker} does not provide ${s.capabilities.join(', ')} for step ${s.id} (lacks ${missing.join(', ')})`)
      }
    } else {
      const workers = this.capabilities.workerRefs().map((ref) => this.capabilities.workerFor(ref)!)
      for (const s of admission.spec.steps.filter(isWorkerStep)) {
        const gaps = workers.map((w) => ({ ref: w.ref, missing: s.capabilities.filter((c) => !w.capabilities.includes(c)) }))
        if (gaps.some((g) => g.missing.length === 0)) continue
        const closest = gaps.reduce<(typeof gaps)[number] | undefined>((best, g) => (!best || g.missing.length < best.missing.length ? g : best), undefined)
        const detail = closest ? `closest: ${closest.ref} lacks ${closest.missing.join(', ')}` : 'no Accounts registered'
        throw new WorkError(`no registered Account provides ${s.capabilities.join(', ')} for step ${s.id} (${detail})`)
      }
    }
    // Pin every verify step's criteria now: later edits to a repository or a verifier's defaults cannot change them.
    const criteria: Record<string, string> = {}
    const verifiers: Record<string, { ref: string; version: string }> = {}
    for (const s of admission.spec.steps.filter(isVerifyStep)) {
      const verifier = this.capabilities.routeVerifier(s.verify.capability).selected
      if (!verifier) throw new WorkError(`no enabled verifier provides ${s.verify.capability}`)
      verifiers[s.id] = { ref: verifier.ref, version: verifier.version }
      try {
        criteria[s.id] = await verifier.criteria({
          capability: s.verify.capability,
          name: s.verify.criteria,
          input: admission.input,
          operatorId: admission.caller.operatorId,
        })
      } catch (error) {
        throw new WorkError(`step ${s.id}: ${verifier.ref} cannot pin criteria ${s.verify.criteria}: ${(error as Error).message}`)
      }
      if (!this.specs.exists(criteria[s.id]!)) throw new WorkError(`step ${s.id}: ${verifier.ref} returned criteria ${criteria[s.id]} that is not stored`)
    }
    const branch = admission.input ? this.specs.taskOf(admission.input)?.task.branch : undefined
    for (const s of admission.spec.steps.filter(isEffectStep)) {
      const provider = this.capabilities.routeEffect(s.effect.capability).selected
      if (!provider) throw new WorkError(`no enabled provider offers ${s.effect.capability}`)
      try {
        provider.validate(s.effect.capability, withBranch(s.effect.capability, s.effect.params, branch))
      } catch (error) {
        throw new WorkError(`step ${s.id}: ${provider.ref} refuses its params: ${(error as Error).message}`)
      }
    }
    const item = this.itemOf(admission)
    // The Item gate decides (refuses, or gives the note) from a STATUS.md the Host read before the lane; the controller reads no STATUS.md.
    const decision = item ? options.decide?.(item) : undefined
    // A Task that names an Item is read with the Item's status and its earlier Works added to its context.
    const read = decision ? await this.specs.withNote(input!, decision.note, admission.caller) : input
    const specId = await this.specs.putSpec(admission.spec, admission.caller)
    const id = options.workId ?? `work:${randomUUID()}`
    const admitted: WorkEvent = {
      type: 'admitted',
      seq: 0,
      at: this.now(),
      caller: admission.caller,
      specId,
      input: read,
      ...(item ? { item } : {}),
      ...(admission.worker ? { worker: admission.worker } : {}),
      ...(admission.force ? { forced: true as const } : {}),
      criteria,
      verifiers,
      source: admission.source,
    }
    const record: WorkRecord = {
      id,
      events: [admitted],
      state: fold(
        admission.spec.steps.map((s) => s.id),
        [admitted],
      ),
      ...(options.command ? { receipts: [{ commandId: options.command.id, args: options.command.args, result: { workId: id, status: 'running' } }] } : {}),
    }
    await this.table.put(id, workRecordSchema.parse(record))
    await decision?.taken()
    this.changed(record)
    return record
  }

  /** The Item the Task of an admission names, with its repository; undefined when it names none. */
  itemOf(admission: Pick<Admission, 'input'>): { id: string; repository?: string } | undefined {
    const named = admission.input ? this.specs.taskOf(admission.input) : undefined
    return named?.task.item ? { id: named.task.item, ...(named.repository ? { repository: named.repository } : {}) } : undefined
  }

  get(workId: string): WorkRecord | undefined {
    return this.table.get(workId)
  }

  list(): WorkRecord[] {
    return [...this.table.keys()].map((key) => this.table.get(key)!)
  }

  /** The spec a Work runs: always the pinned Artifact, never the file. */
  specOf(record: WorkRecord): ResolvedSpec {
    const spec = this.specs.getSpec(record.state.specId)
    if (!spec) throw new WorkError(`the pinned spec ${record.state.specId} of ${record.id} is not stored`)
    return spec
  }

  /** Fold the recorded events again and compare with the stored state. */
  replay(workId: string): { state: WorkState; matches: boolean } {
    const record = this.require(workId)
    const state = fold(
      this.specOf(record).steps.map((s) => s.id),
      record.events,
    )
    // Canonical form: storage may return keys in schema order, not insertion order.
    return { state, matches: canonicalJson(state) === canonicalJson(record.state) }
  }

  /** Advance until the Work is terminal, holding its lock. `started` is called once the lock is held, before the first step. */
  async run(workId: string, command?: Command, started?: () => void): Promise<WorkRecord> {
    const release = await this.enter(workId, command)
    try {
      started?.()
      return await this.drive(workId)
    } finally {
      this.leave(workId, release)
    }
  }

  /** Take the Work's lock; throws when it is already being run. Returns the release. */
  private lock(workId: string): () => void {
    if (this.locked.has(workId)) throw new WorkError(`${workId} is already being run`)
    this.locked.add(workId)
    return () => {
      this.locked.delete(workId)
    }
  }

  /** In the lane, take the Work's lock, so runs and cancels reach it in the order they were asked. */
  private enter(workId: string, command?: Command): Promise<() => void> {
    return this.lane(async () => {
      const release = this.lock(workId)
      if (command) this.expect(workId, command)
      return release
    })
  }

  private leave(workId: string, release: () => void): void {
    this.expected.delete(workId)
    release()
  }

  /** The command's receipt is written with the next `terminal` event of the Work. */
  private expect(workId: string, command: Command): void {
    this.expected.set(workId, [...(this.expected.get(workId) ?? []), { commandId: command.id, args: command.args, result: { workId, status: 'running' } }])
  }

  /**
   * Advance until the Work is terminal; the caller holds the lock. Each
   * decision is a section of the lane over the latest committed record; an
   * attempt runs outside it and comes back in to be observed. Several attempts
   * of the Work may be in flight at once.
   */
  private async drive(workId: string): Promise<WorkRecord> {
    this.driving.add(workId)
    try {
      return await this.advanceToEnd(workId)
    } finally {
      this.driving.delete(workId)
    }
  }

  private async advanceToEnd(workId: string): Promise<WorkRecord> {
    await this.lane(() => this.recover(this.require(workId)))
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
          if (--this.attempts === 0) for (const wake of this.quiet) wake()
          // A decision made while it was still in flight is out of date.
          this.epoch++
        })
      flying.add(done)
    }
    // An attempt's observation may end the Work, so the record is read again at each turn.
    while (!TERMINAL.has(this.require(workId).state.status)) {
      const turn = await this.lane(async () => {
        const decided = await this.advance(workId, flying.size > 0)
        this.attempts += decided.settles.length
        return decided
      })
      for (const settle of turn.settles) fly(settle)
      if (failures.length) throw failures[0]
      if (TERMINAL.has(turn.record.state.status)) break
      if (turn.waiting) {
        // With nothing of its own in flight, the Work asks whether a lost attempt it waits on is gone by now.
        if (!flying.size && this.slots.uncertain().length && (await this.slots.settle()).length) continue
        if (this.epoch === turn.epoch) await this.idle(workId, flying)
      }
      if (failures.length) throw failures[0]
    }
    this.waitingForCheck.delete(workId)
    this.accounts.stopWork(workId)
    // A step may fail the Work while others are in flight: they are observed, after the terminal event.
    await Promise.all(flying)
    if (failures.length) throw failures[0]
    return this.require(workId)
  }

  /** Wait until an attempt of the Work reports, or a slot is freed or a cancel asked. */
  private async idle(workId: string, flying: Set<Promise<void>>): Promise<void> {
    const changed = new Promise<void>((wake) => this.waiters.set(workId, wake))
    try {
      await Promise.race([...flying, changed])
    } finally {
      this.waiters.delete(workId)
    }
  }

  /** Wake the waiting drives, in Work admission order. */
  private notify(): void {
    this.epoch++
    const order = [...this.table.keys()]
    const woken = [...this.waiters.keys()].sort((a, b) =>
      this.admittedAt(a) < this.admittedAt(b) ? -1 : this.admittedAt(a) > this.admittedAt(b) ? 1 : order.indexOf(a) - order.indexOf(b),
    )
    for (const workId of woken) this.waiters.get(workId)?.()
  }

  private admittedAt(workId: string): string {
    return this.table.get(workId)?.events[0]?.at ?? ''
  }

  private async advance(workId: string, busy: boolean): Promise<Turn> {
    const record = this.require(workId)
    const cancel = this.cancels.get(workId)
    const unknown = Object.values(record.state.effects).find((e) => e.state === 'unknown')
    // Cancelling, or holding on an unknown effect, waits for the attempts in flight: they are aborted or finish, and are recorded first.
    if (busy && (cancel || unknown)) return { record, settles: [], waiting: true, epoch: this.epoch }
    if (cancel) return { record: await this.cancelled(record, cancel), settles: [], epoch: this.epoch }
    if (unknown)
      return {
        record: await this.finish(
          record,
          'held',
          `the outcome of ${unknown.stepId} is unknown: ${lastReason(record, unknown.stepId)}; check the remote, then run the Work again`,
        ),
        settles: [],
        epoch: this.epoch,
      }
    return this.step(record, busy)
  }

  /** Stop dispatching new attempts, and resolve once none is running. Works are still admitted and run; their drives wait. */
  async drain(): Promise<void> {
    this.draining = true
    // A section that began before has finished and counted what it dispatched; any later one sees the flag.
    await this.lane(async () => {})
    while (this.attempts > 0) await new Promise<void>((wake) => this.quiet.add(wake))
    this.quiet.clear()
  }

  /**
   * Item inst-2: while `system update` builds and checks a release, start no new Worker attempt, so the drain at its switch
   * waits for fewer. Verify and effect attempts still start: the release check is a verify attempt on this Host. Lifting it
   * wakes the drives that wait at the gate.
   */
  holdWorkers(on: boolean): void {
    if (this.workersHeld === on) return
    this.workersHeld = on
    if (!on) this.notify()
  }

  /** The unfinished Works a drive is advancing, once every drive has settled at the gate of a drain. */
  async held(): Promise<string[]> {
    // The drives that just saw an attempt report reach the gate within the event loop's next turn.
    await new Promise((resolve) => setImmediate(resolve))
    await this.lane(async () => {})
    return [...this.driving].filter((id) => !TERMINAL.has(this.require(id).state.status))
  }

  runningElsewhere(workId: string): boolean {
    return this.locked.has(workId)
  }

  /**
   * Cancel Work. A live host running it is asked to stop its attempt (it
   * records the outcome itself); otherwise the outcome is recorded here.
   */
  async cancel(workId: string, request: CancelRequest, command?: Command): Promise<'requested' | WorkRecord> {
    return this.lane(async () => {
      const record = this.require(workId)
      if (TERMINAL.has(record.state.status)) throw new WorkError(`${workId} is already ${record.state.status}`)
      if (this.locked.has(workId)) {
        this.cancels.set(workId, request)
        this.notify()
        // The run that holds the Work records the cancellation; its terminal event carries this receipt too.
        if (command) this.expect(workId, command)
        return 'requested'
      }
      const release = this.lock(workId)
      if (command) this.expect(workId, command)
      try {
        return await this.cancelled(await this.recover(record), request)
      } finally {
        this.leave(workId, release)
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
  async retry(workId: string, options: RetryOptions, command?: Command, started?: () => void): Promise<WorkRecord> {
    const release = await this.enter(workId, command)
    try {
      await this.lane(() => this.reopen(workId, options))
      started?.()
      return await this.drive(workId)
    } finally {
      this.leave(workId, release)
    }
  }

  private async reopen(workId: string, options: RetryOptions): Promise<void> {
    const record = this.require(workId)
    if (!['failed', 'cancelled', 'held'].includes(record.state.status))
      throw new WorkError(`only failed, cancelled or held Work is retried; ${workId} is ${record.state.status}`)
    if (options.worker && !this.capabilities.workerRefs().includes(options.worker))
      throw new WorkError(`no enabled Worker ${options.worker}; enabled: ${this.capabilities.workerRefs().join(', ') || 'none'}`)
    const spec = this.specOf(record)
    const step = options.step
      ? spec.steps.find((s) => s.id === options.step && (isWorkerStep(s) || isVerifyStep(s) || isEffectStep(s)))
      : spec.steps
          .filter(isWorkerStep)
          .find(
            (s) => ['failed', 'cancelled', 'pending'].includes(record.state.steps[s.id]!.state) && (s.dependsOn ?? []).every((d) => settled(record.state, d)),
          )
    if (!step)
      throw new WorkError(
        options.step
          ? `${options.step} is not a Worker, verify or effect step of ${workId}`
          : `${workId} has no Worker step to take over; name one with --step`,
      )
    // Choosing among runs of a check would let an agent keep the lucky one: verifying again is the operator's.
    // `work.retry` (the caller socket) never does it, whatever the caller says it is; `work.verifyAgain` (the operator socket) does, for a human.
    if (isVerifyStep(step) && !options.verifyAgain)
      throw new WorkError(
        `${step.id} is a verify step: only the Operator verifies again, in a terminal with \`system work retry ${workId} --step ${step.id}\`; tell the operator`,
      )
    if (options.verifyAgain && options.caller.type !== 'human')
      throw new WorkError(`only a human verifies again; an ${options.caller.type} should tell the operator`)
    if (options.verifyAgain && !isVerifyStep(step)) throw new WorkError(`${step.id} is not a verify step; retry it with work.retry`)
    if (!isWorkerStep(step) && options.worker)
      throw new WorkError(`${step.id} is ${isVerifyStep(step) ? 'a verify' : 'an effect'} step; --worker names Workers only`)
    if (!(step.dependsOn ?? []).every((d) => settled(record.state, d))) throw new WorkError(`step ${step.id} depends on steps that have not succeeded`)
    // A cancelled or failed attempt leaves its partial output; a step that succeeded (a Work held at publish or for an inconclusive verdict) leaves its change.
    const kept = record.state.steps[step.id]!
    const partial = Object.values(kept.partial ?? {})[0] ?? (isWorkerStep(step) ? kept.outputs[step.outputs[0]!] : undefined)
    const reset = [step.id, ...dependentsOf(spec, step.id)]
    this.cancels.delete(workId)
    await this.append(record, {
      type: 'reopened',
      caller: options.caller,
      stepId: step.id,
      reason: options.reason,
      worker: options.worker,
      previous: partial,
      reset,
    })
  }

  private require(workId: string): WorkRecord {
    const record = this.table.get(workId)
    if (!record) throw new WorkError(`no Work ${workId}`)
    return record
  }

  private async append(record: WorkRecord, event: NewEvent): Promise<WorkRecord> {
    const stepIds = this.specOf(record).steps.map((s) => s.id)
    // The terminal event settles the commands waiting on this Work: their receipts go in the same update.
    const receipts =
      event.type === 'terminal' ? (this.expected.get(record.id) ?? []).map((r) => ({ ...r, result: { workId: record.id, status: event.outcome } })) : []
    if (receipts.length) this.expected.delete(record.id)
    const updated = await this.table.update(record.id, (current) => {
      const next = { ...event, seq: current.events.length, at: this.now() } as WorkEvent
      const events = [...current.events, next]
      return { ...current, events, state: fold(stepIds, events), ...(receipts.length ? { receipts: [...(current.receipts ?? []), ...receipts] } : {}) }
    })
    if (event.type === 'dispatched' && event.executor === 'worker') this.accounts.count(event.selected)
    this.changed(updated)
    return updated
  }

  /**
   * Host start: mark the attempts of a Work that were dispatched but never
   * observed as lost, and reconcile its effects by reading the remote. Nothing
   * is dispatched or applied; only an explicit run or retry goes on.
   */
  async interrupt(workId: string): Promise<LostAttempt[]> {
    const record = this.require(workId)
    if (TERMINAL.has(record.state.status)) return []
    const lost = this.runningAttempts(record).map(([stepId, attemptId]) => ({ workId, stepId, attemptId }))
    // A Worker attempt's process may still run: it keeps its Account's slot (over the limit if need be) until settled. A verifier run holds a check slot only when its verifier limits them.
    for (const attempt of lost) {
      const dispatched = record.events.findLast((e) => e.type === 'dispatched' && e.attemptId === attempt.attemptId)
      if (dispatched?.type !== 'dispatched') continue
      if (dispatched.executor === 'worker') this.slots.hold(dispatched.selected, attempt)
      else if (dispatched.executor === 'verifier' && this.capabilities.verifierFor(dispatched.selected)?.maxConcurrentChecks !== undefined)
        this.slots.hold(checkAccount({ ref: dispatched.selected }), attempt)
    }
    await this.recover(record, { resumeEffects: false })
    return lost
  }

  /** The steps whose last attempt is dispatched and not observed, with that attempt; an effect step has none, and is reconciled instead. */
  private runningAttempts(record: WorkRecord): [string, string][] {
    return Object.entries(record.state.steps)
      .filter(([, s]) => s.state === 'running' && s.attempts.length > 0)
      .map(([stepId, s]) => [stepId, s.attempts.at(-1)!])
  }

  /** Mark attempts that were dispatched but never observed as lost. */
  private async recover(record: WorkRecord, { resumeEffects = true } = {}): Promise<WorkRecord> {
    for (const [stepId, attemptId] of this.runningAttempts(record)) {
      record = await this.append(record, { type: 'attempt-lost', stepId, attemptId, reason: 'the host stopped before the attempt reported' })
    }
    // An effect whose outcome was not recorded is never applied again blindly: reconcile first.
    for (const [operationId, effect] of Object.entries(record.state.effects)) {
      // Read as absent by a Host's start, which applies nothing: an explicit run applies it.
      const unapplied = effect.state === 'absent' && resumeEffects && record.state.steps[effect.stepId]!.state === 'running'
      if (effect.state !== 'intended' && effect.state !== 'unknown' && !unapplied) continue
      const intent = this.intentOf(record, operationId)
      const provider = this.capabilities.routeEffect(intent.capability).selected
      if (!provider) {
        record = await this.append(record, {
          type: 'effect-observed',
          stepId: effect.stepId,
          operationId,
          state: 'unknown',
          reason: `no enabled provider of ${intent.capability} can reconcile it`,
        })
        continue
      }
      record = unapplied
        ? await this.applyEffect(record, provider, intent)
        : await this.reconcile(record, provider, intent, resumeEffects ? 'apply-if-absent' : 'record-only')
    }
    return record
  }

  /** Rebuild the recorded intent of an operation. */
  private intentOf(record: WorkRecord, operationId: string): EffectIntent {
    const event = record.events.findLast((e) => e.type === 'effect-intended' && e.operationId === operationId)
    if (event?.type !== 'effect-intended') throw new WorkError(`no recorded intent for ${operationId}`)
    const step = this.specOf(record).steps.find((s) => s.id === event.stepId)
    const { approvedMerge } = record.state.effects[operationId]!,
      changedTests = record.state.changedTests?.[event.subject]
    return {
      operationId,
      workId: record.id,
      stepId: event.stepId,
      capability: event.capability,
      subject: event.subject,
      params: event.params,
      required: step && isEffectStep(step) ? this.requiredOf(record, step) : [],
      ...(approvedMerge ? { approvedMerge } : {}),
      ...(changedTests ? { changedTests } : {}),
    }
  }

  /** The verify steps an effect step requires, with the criteria pinned for each at admission. */
  private requiredOf(record: WorkRecord, s: Extract<Step, { effect: unknown }>): NonNullable<EffectIntent['required']> {
    const spec = this.specOf(record)
    return s.effect.requires.flatMap((id) => {
      const verify = spec.steps.find((t) => t.id === id)
      const criteria = record.state.criteria[id]
      return verify && isVerifyStep(verify) && criteria
        ? [{ capability: verify.verify.capability, criteria, ...(record.state.verifiers?.[id] ? { verifier: record.state.verifiers[id] } : {}) }]
        : []
    })
  }

  /** Read the remote; apply only when it shows the effect absent and `then` allows it. */
  private async reconcile(record: WorkRecord, provider: EffectPort, intent: EffectIntent, then: 'apply-if-absent' | 'record-only'): Promise<WorkRecord> {
    let found: Reconciled
    try {
      found = await provider.reconcile(intent)
    } catch (error) {
      found = { state: 'unknown', reason: `reconciliation failed: ${(error as Error).message}` }
    }
    record = await this.append(record, {
      type: 'effect-observed',
      stepId: intent.stepId,
      operationId: intent.operationId,
      state: found.state,
      reason: found.reason,
      ...(found.state === 'applied' ? { detail: found.detail } : {}),
    })
    return found.state === 'absent' && then === 'apply-if-absent' ? this.applyEffect(record, provider, intent) : record
  }

  /** Execute and observe an effect whose intent is recorded. */
  private async applyEffect(record: WorkRecord, provider: EffectPort, intent: EffectIntent): Promise<WorkRecord> {
    return this.observeEffect(record.id, provider, intent, await this.executeEffect(provider, intent))
  }

  /** Outside the lane: apply the effect, touching no Work state. */
  private async executeEffect(provider: EffectPort, intent: EffectIntent): Promise<EffectOutcome | Error> {
    try {
      return await provider.apply(intent)
    } catch (error) {
      return error as Error
    }
  }

  /** In the lane: read the committed record again and append the outcome. */
  private async observeEffect(workId: string, provider: EffectPort, intent: EffectIntent, applied: EffectOutcome | Error): Promise<WorkRecord> {
    const record = this.require(workId)
    if (applied instanceof Error) {
      // The remote may or may not have changed: read it, and never retry here.
      const after = await this.reconcile(record, provider, intent, 'record-only')
      const effect = after.state.effects[intent.operationId]!
      if (effect.state === 'absent') return this.finish(after, 'failed', `${intent.stepId} failed: ${applied.message}; the remote shows nothing published`)
      return after
    }
    if (applied.held) {
      // Nothing was published: the merge commit awaits an operator's Approval, and the Work is held on this step.
      const absent = await this.append(record, {
        type: 'effect-observed',
        stepId: intent.stepId,
        operationId: intent.operationId,
        state: 'absent',
        reason: applied.reason,
        detail: applied.detail,
        held: applied.held,
      })
      return this.finish(absent, 'held', `${intent.stepId}: merge commit ${applied.held} awaits operator approval: ${applied.reason}`, {
        awaiting: intent.stepId,
        hold: 'approval',
      })
    }
    const failure: FailureFields | undefined =
      applied.failure ?? (applied.cause ? { kind: applied.cause } : applied.rejected === 'conflict' ? { kind: 'conflict' } : undefined)
    return this.append(record, {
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

  /** In the lane: dispatch every ready step that can start now, in Workflow file order. */
  private async step(record: WorkRecord, busy: boolean): Promise<Turn> {
    const spec = this.specOf(record)
    const epoch = this.epoch
    const retry = busy ? undefined : retryMove(record, spec)
    // A reopening that rests on a failed effect stores its verdict first.
    if (retry) record = await this.append(record, retry.verdict ? { ...retry.event, failure: await this.specs.putVerdict(retry.verdict) } : retry.event)
    const move = nextMove(record, spec, busy)
    if (move.move === 'wait') return { record, settles: [], waiting: true, epoch }
    if (move.move === 'finish') return { record: await this.finish(record, move.outcome, move.reason, move), settles: [], epoch }
    if (move.move === 'skip') {
      for (const { stepId, reason } of move.steps) record = await this.append(record, { type: 'skipped', stepId, reason })
      return this.step(record, busy)
    }
    const settles: (() => Promise<WorkRecord>)[] = []
    let waiting = false
    for (const next of move.steps) {
      let turn: Turn
      // Draining: an attempt is what an upgrade waits for, so none begins; accepting is no attempt.
      if (this.draining && (isWorkerStep(next) || isVerifyStep(next) || isEffectStep(next))) {
        waiting = true
        continue
      }
      if (this.workersHeld && isWorkerStep(next)) {
        waiting = true
        continue
      }
      if (isWorkerStep(next)) {
        const dispatched = await this.dispatchWorker(record, next)
        record = dispatched.record
        if (dispatched.blocked) {
          waiting = true
          continue
        }
        const { attempt } = dispatched
        turn = this.attemptTurn(
          dispatched.record,
          attempt &&
            (async () => {
              try {
                const execution = await this.executeWorker(attempt)
                return await this.lane(() => this.observeWorker(attempt, execution, spec))
              } finally {
                this.slots.release(attempt.worker.ref, attempt.attemptId)
              }
            }),
        )
      } else if (isVerifyStep(next)) {
        const verifying = await this.runVerifier(record, next)
        if (!verifying) {
          waiting = true
          continue
        }
        turn = verifying
      } else if (isEffectStep(next)) {
        turn = await this.runEffect(record, spec, next)
      } else {
        // Accepting decides the Work: only when nothing else is running or was started.
        if (busy || settles.length || waiting) {
          waiting = true
          continue
        }
        const accepted = acceptMove(record, spec, next)
        return { record: await this.finish(record, accepted.outcome, accepted.reason, accepted), settles, epoch }
      }
      record = turn.record
      settles.push(...turn.settles)
      if (TERMINAL.has(record.state.status)) return { record, settles, epoch }
    }
    return { record, settles, waiting: !settles.length && (waiting || busy), epoch }
  }

  private attemptTurn(record: WorkRecord, settle: (() => Promise<WorkRecord>) | undefined): Turn {
    return { record, settles: settle ? [settle] : [], epoch: this.epoch }
  }

  /** In the lane: decide from the committed record and append `dispatched`; `attempt` is absent when the step failed instead, `blocked` when its Account has no free slot. */
  private async dispatchWorker(
    record: WorkRecord,
    s: Extract<Step, { capabilities: string[] }>,
  ): Promise<{ record: WorkRecord; attempt?: WorkerAttempt; blocked?: boolean }> {
    const inputs = Object.fromEntries(Object.entries(s.inputs ?? {}).map(([name, ref]) => [name, resolveRef(record.state, ref)]))
    const takeover = record.state.steps[s.id]!.reopening
    for (const name of ['previous', 'failure', 'base'] as const) if (takeover?.[name]) inputs[name] = takeover[name]!
    const admitted = record.events[0]
    const only = takeover?.worker ?? (admitted?.type === 'admitted' ? admitted.worker : undefined)
    const waitKey = `${record.id}/${s.id}`
    const excluded = failedOutsideAccounts(record, s.id)
    const capableAny = this.capabilities.rankable(s.capabilities, only)
    if (capableAny.length > 0 && capableAny.every((w) => excluded.has(w.ref))) {
      const last = record.events.findLast((e) => e.type === 'observed' && e.stepId === s.id && e.status === 'failed')
      return { record: await this.finish(record, 'failed', last?.type === 'observed' && last.reason ? last.reason : `step ${s.id} failed`) }
    }
    // The readings are taken here, once, and recorded with the choice: replay reads the record, never the provider.
    const capable = this.capabilities.rankable(s.capabilities, only, (w) => !excluded.has(w.ref) && this.slots.hasFree(w))
    const readings = await this.readQuotas(capable)
    const route = this.accounts.route(
      this.capabilities,
      { workId: record.id, stepId: s.id, key: waitKey },
      s.capabilities,
      only,
      (w) => this.slots.hasFree(w),
      readings,
      s.prefer,
      excluded,
    )
    if (route.cpuWait) {
      // psi-1: shown durably once; running attempts go on, the step is routed again at the next retry.
      if (record.state.steps[s.id]!.waiting?.cause !== 'cpu')
        record = await this.append(record, { type: 'waiting', stepId: s.id, cause: 'cpu', reason: cpuWaitReason(route.cpuWait.percent) })
      return { record, blocked: true }
    }
    if (route.quotaWait) {
      // The wait is shown durably once, and again only when its reset changes; the step's dispatch ends it.
      const was = record.state.steps[s.id]!.waiting
      const resetsAt = route.quotaWait.resetsAt
      if (!was || was.cause !== 'quota' || was.resetsAt !== resetsAt)
        record = await this.append(record, { type: 'waiting', stepId: s.id, cause: 'quota', ...(resetsAt ? { resetsAt } : {}) })
      return { record, blocked: true }
    }
    if (route.full) {
      if (!this.waitingForSlot.has(waitKey)) this.waitingForSlot.set(waitKey, Date.now())
      return { record, blocked: true }
    }
    if (!route.selected)
      return {
        record: await this.finish(record, 'failed', `no enabled Worker ${only ? `${only} ` : ''}provides ${s.capabilities.join(', ')} for step ${s.id}`),
      }
    const attemptId = `attempt:${randomUUID()}`
    if (!this.slots.reserve(route.selected, attemptId)) return { record, blocked: true }
    const waitedMs = this.waited(Math.min(this.waitingForSlot.get(waitKey) ?? Infinity, this.accounts.waitingSince(waitKey) ?? Infinity))
    this.waitingForSlot.delete(waitKey)
    this.accounts.stop(waitKey)
    try {
      record = await this.append(record, {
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
      this.slots.release(route.selected.ref, attemptId)
      throw error
    }
    return {
      record,
      attempt: { workId: record.id, attemptId, step: s, worker: route.selected, inputs, ...(takeover?.reason ? { reopenReason: takeover.reason } : {}) },
    }
  }

  /** The quota of each of the Workers that has one; a reader that throws is an unreadable Account, never a failed step. */
  private async readQuotas(workers: readonly WorkerPort[]): Promise<Map<string, QuotaReading>> {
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

  /** `waitedMs` for a dispatch of a step that waited since `since`. */
  private waited(since: number | undefined): { waitedMs?: number } {
    const ms = since === undefined ? 0 : Date.now() - since
    return ms > 0 ? { waitedMs: ms } : {}
  }

  /** Outside the lane: run the Worker, touching no Work state. */
  private async executeWorker(attempt: WorkerAttempt): Promise<WorkerExecution> {
    const { workId, attemptId, step: s, inputs, reopenReason } = attempt
    const abort = new AbortController()
    const poll = setInterval(() => {
      if (this.cancels.get(workId)) abort.abort()
    }, CLOCKS.cancelPollMs)
    // A poll never keeps the process alive by itself.
    poll.unref()
    const progress = this.running.start({ workId, stepId: s.id, attemptId, worker: attempt.worker.ref })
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
      this.running.end(attemptId)
    }
  }

  /** In the lane: read the committed record again and append the outcome. */
  private async observeWorker(attempt: WorkerAttempt, { result, aborted }: WorkerExecution, spec: ResolvedSpec): Promise<WorkRecord> {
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
        ...s.outputs.filter((slot) => !outputs[slot] || !this.specs.exists(outputs[slot])),
        ...(s.optionalOutputs ?? []).filter((slot) => outputs[slot] && !this.specs.exists(outputs[slot])),
      ]
      if (missing.length) [status, reason] = ['failed', `the Worker reported success without stored outputs ${missing.join(', ')}`]
      // A change that is judged or published must be one: a Worker that changed nothing fails here, not three steps later.
      // Only a first output that a later verify or effect step takes as its subject, so a read-only step's `checkout` stays unchanged.
      // A step that wrote its optional output has said the Item already holds: its change is meant to be the base (Satisfied, ro-15).
      // It counts only from an attempt that started from the Task's base and changed nothing: one that was handed a previous change
      // starts from that change, so "holds at the base" says nothing about the Task's base, and one that changed files says the opposite.
      const written = (s.optionalOutputs ?? []).filter((slot) => outputs[slot])
      if (status === 'succeeded' && written.length && s.outputs[0] && !s.mayBeEmpty && isJudged(spec, s.id, s.outputs[0])) {
        const why = this.require(workId).state.steps[s.id]?.reopening?.previous
          ? "the attempt was reopened with a previous change, so it did not start from the Task's base"
          : !this.specs.unchangedBase(outputs[s.outputs[0]]!)
            ? 'the attempt changed files'
            : undefined
        if (why) {
          for (const slot of written) delete outputs[slot]
          dropped = `${written.join(', ')} dropped: ${why}`
        }
      }
      const holds = (s.optionalOutputs ?? []).some((slot) => outputs[slot])
      if (status === 'succeeded' && s.outputs[0] && !s.mayBeEmpty && !holds && isJudged(spec, s.id, s.outputs[0])) {
        const base = this.specs.unchangedBase(outputs[s.outputs[0]]!)
        if (base) {
          noChange = true
          const said = result.message?.replace(/\s+/g, ' ').trim()
          unchangedAfter = rerunOf(this.require(workId), s)
          if (unchangedAfter) {
            // The step was reopened by a failing check and changed nothing: the check runs again on the change it failed.
            outputs[s.outputs[0]] = this.require(workId).state.steps[s.id]!.reopening!.previous!
            reason = `no change: ran the check again on the same change${said ? `. The Worker said: ${said.length > 300 ? `${said.slice(0, 300)}…` : said}` : ''}`
          } else if (this.require(workId).state.steps[s.id]?.reopening?.previous) {
            // The attempt started from the change it was handed and left it as it is: the Worker confirms that change is complete.
            outputs[s.outputs[0]] = this.require(workId).state.steps[s.id]!.reopening!.previous!
            reason = `no change: the carried change is complete${said ? `. The Worker said: ${said.length > 300 ? `${said.slice(0, 300)}…` : said}` : ''}`
          } else
            [status, reason] = [
              'failed',
              `no change: the working tree is the same as the base commit ${base.slice(0, 7)}${said ? `. The Worker said: ${said.length > 300 ? `${said.slice(0, 300)}…` : said}` : ''}`,
            ]
        }
      }
    }
    if (dropped) reason = reason ? `${reason}. ${dropped}` : dropped
    // tr-1: disclosure only; a change that edits or deletes an existing test is listed with the Worker's reason, and nothing here holds the step.
    let changedTests: ReturnType<typeof withReasons> | undefined
    const changeId = status === 'succeeded' ? outputs[s.outputs[0] ?? ''] : undefined
    if (changeId && this.specs.changedTests) {
      try {
        const files = await this.specs.changedTests(changeId, this.require(workId).state.input)
        if (files?.length) changedTests = unchangedAfter ? this.require(workId).state.changedTests?.[changeId] : withReasons(files, result.message)
      } catch {
        /* a list that cannot be read is never a failure of the step */
      }
    }
    const partial = Object.fromEntries(Object.entries(result.partial ?? {}).filter(([, id]) => this.specs.exists(id)))
    // A cancel request is recorded by the drive, once every attempt of the Work has reported.
    // The attempt's failure as fields: the Runtime's own, else the web Runtime's `cause` marker, else the controller's `no-change`.
    const failure: FailureFields | undefined =
      status !== 'failed' ? undefined : (result.failure ?? (result.cause ? { kind: result.cause } : noChange ? { kind: 'no-change' } : undefined))
    const limited = status === 'failed' && !aborted && failure?.kind === 'quota'
    if (limited) {
      // Out until the reset the Runtime reported, else 5 hours: no reader failing can put it back in routing sooner.
      const resetsAt = failure?.resetsAt === undefined ? NaN : Date.parse(failure.resetsAt)
      this.accounts.limit(attempt.worker.ref, Number.isFinite(resetsAt) ? resetsAt : undefined)
      // Drop the cached reading and read it again now; an unreadable Account is never a failure.
      try {
        await attempt.worker.quota?.(true)
      } catch {
        /* routing reads it again */
      }
    }
    return this.append(this.require(workId), {
      type: 'observed',
      stepId: s.id,
      attemptId,
      status,
      outputs: status === 'succeeded' ? pick(outputs, [...s.outputs, ...(s.optionalOutputs ?? []).filter((slot) => outputs[slot])]) : {},
      reason,
      usage: usageRecord(result.usage, result.usageGap),
      ...(Object.keys(partial).length ? { partial } : {}),
      ...(result.log && this.specs.exists(result.log) ? { log: result.log } : {}),
      ...(result.prompt && this.specs.exists(result.prompt) ? { prompt: result.prompt } : {}),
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

  /** Record cancellation as terminal; a still-running step is marked lost first. */
  private async cancelled(record: WorkRecord, request: CancelRequest): Promise<WorkRecord> {
    record = await this.recover(record, { resumeEffects: false })
    const done = await this.append(record, {
      type: 'terminal',
      outcome: 'cancelled',
      reason: `cancelled by ${request.caller.type} ${request.caller.operatorId}: ${request.reason}`,
      results: {},
      caller: request.caller,
    })
    this.cancels.delete(record.id)
    return done
  }

  /** `undefined` when the verifier's check slots are all taken: the step waits for one. */
  private async runVerifier(record: WorkRecord, s: Extract<Step, { verify: unknown }>): Promise<Turn | undefined> {
    const dispatched = await this.dispatchVerifier(record, s)
    if (dispatched.blocked) return undefined
    const { attempt } = dispatched
    return this.attemptTurn(
      dispatched.record,
      attempt &&
        (async () => {
          try {
            const result = await this.executeVerifier(attempt)
            return await this.lane(() => this.observeVerifier(attempt, result))
          } finally {
            this.slots.release(checkAccount(attempt.verifier), attempt.attemptId)
          }
        }),
    )
  }

  /** In the lane: decide from the committed record and append `dispatched`; `attempt` is absent when the step failed instead, `blocked` when the verifier has no free check slot. */
  private async dispatchVerifier(
    record: WorkRecord,
    s: Extract<Step, { verify: unknown }>,
  ): Promise<{ record: WorkRecord; attempt?: VerifierAttempt; blocked?: boolean }> {
    const subject = resolveRef(record.state, s.verify.subject)
    const inputs = Object.fromEntries(Object.entries(s.verify.inputs ?? {}).map(([name, ref]) => [name, resolveRef(record.state, ref)]))
    const criteria = record.state.criteria[s.id]
    if (!criteria) return { record: await this.finish(record, 'failed', `step ${s.id} has no pinned criteria`) }
    const route = this.capabilities.routeVerifier(s.verify.capability)
    if (!route.selected) return { record: await this.finish(record, 'failed', `no enabled verifier provides ${s.verify.capability} for step ${s.id}`) }
    const verifier = route.selected
    const attemptId = `attempt:${randomUUID()}`
    if (!this.slots.reserveCheck(verifier, attemptId)) {
      const was = this.waitingForCheck.get(record.id)
      this.waitingForCheck.set(record.id, { stepId: s.id, verifier: verifier.ref, since: was?.stepId === s.id ? was.since : Date.now() })
      return { record, blocked: true }
    }
    const waiting = this.waitingForCheck.get(record.id)
    const waitedMs = this.waited(waiting?.stepId === s.id ? waiting.since : undefined)
    this.waitingForCheck.delete(record.id)
    const pin = record.state.verifiers?.[s.id]
    try {
      record = await this.append(record, {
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
      this.slots.release(checkAccount(verifier), attemptId)
      throw error
    }
    const earlier = record.events.flatMap((e) =>
      e.type === 'verified' && e.stepId === s.id && e.criteria === criteria && e.verdict !== 'pass' ? (e.evidence ?? []) : [],
    )
    return { record, attempt: { workId: record.id, attemptId, step: s, verifier, subject, criteria, inputs, earlier, pin } }
  }

  /** Outside the lane: ask the verifier, touching no Work state. */
  private async executeVerifier({ workId, attemptId, step: s, verifier, subject, criteria, inputs, earlier, pin }: VerifierAttempt): Promise<VerifyResult> {
    // A changed pin refuses the step with `error` (the merge check holds instead, for an Approval).
    const asked = await askVerifier(this.specs, {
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
        ...(Object.keys(inputs).length ? { inputs } : {}),
        ...(earlier.length ? { earlier } : {}),
      },
    })
    return 'refusal' in asked ? refusedResult(asked.refusal, subject, criteria) : asked.result
  }

  /** In the lane: read the committed record again and append the verdict. */
  private async observeVerifier({ workId, attemptId, step: s, verifier, subject, criteria }: VerifierAttempt, result: VerifyResult): Promise<WorkRecord> {
    const record = this.require(workId)
    // The second run of a check on the same change (`retry.rerunUnchanged`) settles against the first.
    const first = firstRunOf(record.events, s.id)
    const { verdictId, bound } = await settleVerdict(this.specs, { verifier, capability: s.verify.capability, subject, criteria, result, first })
    const failure: FailureFields | undefined = bound.failure ?? (result.cause ? { kind: result.cause } : undefined)
    return this.append(record, {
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
      verifier: { ref: verifier.ref, version: verifier.version },
    })
  }

  /**
   * Publish the exact subject the required verifiers passed, at most once per
   * operation: intent first, effect second, outcome third.
   */
  private async runEffect(record: WorkRecord, spec: ResolvedSpec, s: Extract<Step, { effect: unknown }>): Promise<Turn> {
    const { record: dispatched, attempt } = await this.dispatchEffect(record, spec, s)
    return this.attemptTurn(
      dispatched,
      attempt &&
        (async () => {
          const applied = await this.executeEffect(attempt.provider, attempt.intent)
          return this.lane(() => this.observeEffect(record.id, attempt.provider, attempt.intent, applied))
        }),
    )
  }

  /** In the lane: decide from the committed record and append the intent; `attempt` is absent when the step failed or is held instead. */
  private async dispatchEffect(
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
        record: await this.finish(record, 'held', `inconclusive verification needs an operator decision: ${notPass.map(([id]) => id).join(', ')}`, {
          awaiting: s.id,
          hold: 'inconclusive',
        }),
      }
    }
    if (notPass.length && !acceptedInconclusive) {
      return {
        record: await this.finish(
          record,
          'failed',
          `${s.id} needs a passing verdict on its subject: ${notPass.map(([id, v]) => `${id}=${v ?? 'missing'}`).join(', ')}`,
        ),
      }
    }
    const provider = this.capabilities.routeEffect(s.effect.capability).selected
    if (!provider) return { record: await this.finish(record, 'failed', `no enabled provider offers ${s.effect.capability} for step ${s.id}`) }
    const kind = this.specs.kindOf(subject)
    if (!kind || !provider.accepts.includes(kind))
      return { record: await this.finish(record, 'failed', `${provider.ref} publishes ${provider.accepts.join(', ')}, not ${kind ?? 'a missing Artifact'}`) }
    const changedTests = record.state.changedTests?.[subject]
    const first = record.events[0]
    const read = first?.type === 'admitted' && first.input ? this.specs.taskOf(first.input) : undefined
    const intent: EffectIntent = {
      operationId: `op:${createHash('sha256').update(`${record.id}\n${s.id}\n${subject}`).digest('hex')}`,
      workId: record.id,
      stepId: s.id,
      capability: s.effect.capability,
      subject,
      params: withBranch(s.effect.capability, s.effect.params, read?.task.branch),
      required: this.requiredOf(record, s),
      ...(changedTests ? { changedTests } : {}),
    }
    const why = provider.approval(intent)
    if (why && !decided) return { record: await this.finish(record, 'held', `${s.id} awaits operator approval: ${why}`, { awaiting: s.id, hold: 'approval' }) }
    record = await this.append(record, {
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

  /**
   * Record a human operator's decision on held Work; an approval runs it on.
   * Agent callers are refused (ADR-0004 decision 3).
   */
  async decide(workId: string, decision: Approval, command?: Command, started?: () => void): Promise<WorkRecord> {
    if (decision.caller.type !== 'human') throw new WorkError('only a human operator approves; an agent caller cannot decide')
    const release = await this.enter(workId, command)
    try {
      const denied = await this.lane(async () => {
        const record = this.require(workId)
        const stepId = record.state.status === 'held' ? record.state.awaiting : undefined
        if (!stepId) throw new WorkError(`nothing awaits a decision on ${workId} (it is ${record.state.status})`)
        const decided = await this.append(record, { type: 'decided', caller: decision.caller, stepId, decision: decision.decision, reason: decision.reason })
        return decision.decision === 'denied'
          ? this.finish(decided, 'failed', `${stepId} denied by ${decision.caller.operatorId}: ${decision.reason}`)
          : undefined
      })
      started?.()
      return denied ?? (await this.drive(workId))
    } finally {
      this.leave(workId, release)
    }
  }

  private finish(
    record: WorkRecord,
    outcome: Finish['outcome'],
    reason: string,
    { awaiting, satisfied, hold, failure }: Pick<Finish, 'awaiting' | 'satisfied' | 'hold' | 'failure'> = {},
  ): Promise<WorkRecord> {
    const results: Record<string, string> = {}
    for (const [stepId, s] of Object.entries(record.state.steps)) {
      for (const [slot, id] of Object.entries(s.outputs)) results[`${stepId}.${slot}`] = id
    }
    for (const [name, id] of Object.entries(satisfied?.evidence ?? {})) if (id) results[name] = id
    return this.append(record, {
      type: 'terminal',
      outcome,
      reason,
      results,
      ...(satisfied ? { result: satisfied.result } : {}),
      ...(awaiting ? { awaiting } : {}),
      ...(hold ? { hold } : {}),
      ...(failure ? { failure } : {}),
    })
  }
}

function lastReason(record: WorkRecord, stepId: string): string {
  const event = record.events.findLast((e) => e.type === 'effect-observed' && e.stepId === stepId)
  return event?.type === 'effect-observed' ? event.reason : 'no observation'
}

/** Whether a later verify or effect step takes `$steps.<stepId>.<slot>` as its subject. */
function isJudged(spec: ResolvedSpec, stepId: string, slot: string): boolean {
  const ref = `$steps.${stepId}.${slot}`
  return spec.steps.some((t) => (isVerifyStep(t) && t.verify.subject === ref) || (isEffectStep(t) && t.effect.subject === ref))
}

function refsOf(s: Step): string[] {
  if (isWorkerStep(s)) return Object.values(s.inputs ?? {})
  if (isVerifyStep(s)) return [s.verify.subject, ...Object.values(s.verify.inputs ?? {})]
  if (isEffectStep(s)) return [s.effect.subject]
  return []
}

function pick(outputs: Record<string, string>, slots: readonly string[]): Record<string, string> {
  return Object.fromEntries(slots.map((slot) => [slot, outputs[slot]!]))
}

/** ckt-7: the params of an effect step. When the Task names a milestone branch, `git.publish` publishes against it (`base`); that is the only capability this names, and a step's own `base` is kept. */
function withBranch(
  capability: string,
  params: Readonly<Record<string, string | number | boolean>> | undefined,
  branch: string | undefined,
): Record<string, string | number | boolean> {
  return capability === 'git.publish' && branch && !(params && 'base' in params) ? { ...params, base: branch } : { ...params }
}

/** Accounts that already failed `stepId` with a `toolchain` or `adapter` Outside failure since the last reopen (agyf-1). */
function failedOutsideAccounts(record: WorkRecord, stepId: string): Set<string> {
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
    }
  }
  return excluded
}
