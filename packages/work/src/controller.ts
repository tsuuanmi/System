/**
 * The Work Controller: one generic interpreter for every Workflow, with no
 * domain-specific branch (ADR-0002 decision 3; scheduling and recovery:
 * docs/architecture/host.md). Each attempt is three phases: dispatch and
 * observe run in the commit lane and read the latest committed record;
 * execute runs outside it and touches no Work state.
 */
import { randomUUID } from 'node:crypto'
import type { Decide } from './gate.ts'
import { canonicalJson } from '@system/artifacts/contract'
import { WorkError } from './errors.ts'
import { noLane, type Lane } from './lane.ts'
import { settled, type Finish } from './next-move.ts'
import { AccountAdmission } from './admission.ts'
import { CLOCKS } from './clocks.ts'
import type { PressureReader } from './pressure.ts'
import { DEFAULT_STALL_MINUTES, LiveAttempts, type LiveAttempt } from './live.ts'
import { Slots, type LostAttempt } from './slots.ts'
import type { Capabilities } from './registry.ts'
import { fold, workRecordSchema, type NewEvent, type Receipt, type WorkEvent, type WorkRecord, type WorkState } from './record.ts'
import { isEffectStep, isVerifyStep, isWorkerStep, type ResolvedSpec } from './workflow.ts'
import { decide } from './approval.ts'
import { cancel, drain, held, holdWorkers, notify, retry, run, runningElsewhere } from './drive.ts'
import { interrupt } from './effects-run.ts'
import { refsOf, withBranch } from './controller-helpers.ts'
import {
  resolvedSpecSchema,
  SPEC_KIND,
  SPEC_SCHEMA_VERSION,
  type Admission,
  type Approval,
  type CancelRequest,
  type Command,
  type Core,
  type RetryOptions,
  type SpecStore,
  type WorkChange,
  type WorkTable,
} from './controller-types.ts'
export { resolvedSpecSchema, SPEC_KIND, SPEC_SCHEMA_VERSION } from './controller-types.ts'
export type { Admission, Approval, CancelRequest, Command, RetryOptions, SpecStore, WorkChange, WorkTable } from './controller-types.ts'

export class WorkController implements Core {
  readonly table: WorkTable
  readonly specs: SpecStore
  readonly capabilities: Capabilities
  /** The Works being run, and the cancel request a running Work polls; the Host owns every Work, so both live in memory. */
  readonly locked = new Set<string>()
  readonly cancels = new Map<string, CancelRequest>()
  readonly lane: Lane
  /** Commands whose receipt the next `terminal` event of a Work carries. */
  readonly expected = new Map<string, Receipt[]>()
  readonly slots: Slots
  /** Changes whenever a slot is freed or a cancel is asked, so a waiting drive does not miss it. */
  epoch = 0
  /** The drives waiting for such a change, by Work. */
  readonly waiters = new Map<string, () => void>()
  private readonly listeners = new Set<(change: WorkChange) => void>()
  /** Set by `drain`: no further attempt is dispatched; a drive that would waits. */
  draining = false
  /** Set by `holdWorkers` (Item inst-2): no further Worker attempt is dispatched; verify and effect attempts still are. */
  workersHeld = false
  /** The attempts dispatched and not yet reported, counted in the lane where they are dispatched. */
  attempts = 0
  readonly quiet = new Set<() => void>()
  /** The Works a drive is advancing now. */
  readonly driving = new Set<string>()
  /** The Works whose verify step waits for a check slot, in memory only. */
  readonly waitingForCheck = new Map<string, { stepId: string; verifier: string; since: number }>()
  /** When each Worker step (`<work>/<step>`) first found every capable Account full, in memory only. */
  readonly waitingForSlot = new Map<string, number>()
  /** Quota waits, limited Accounts and today's attempt counts (ss-5). */
  readonly accounts: AccountAdmission
  /** The running Worker attempts' progress, in memory only. */
  readonly running: LiveAttempts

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
    this.accounts.onWake(() => notify(this))
    this.table = table
    this.specs = specs
    this.capabilities = capabilities
    this.lane = lane
    this.slots = slots
    slots.onFree(() => notify(this))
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

  now(): string {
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
      ...(admission.spec.steps.some(isEffectStep) ? {} : { effectless: true as const }),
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
  run(workId: string, command?: Command, started?: () => void): Promise<WorkRecord> {
    return run(this, workId, command, started)
  }

  /** Stop dispatching new attempts, and resolve once none is running. Works are still admitted and run; their drives wait. */
  drain(): Promise<void> {
    return drain(this)
  }

  /** Item inst-2: no new Worker attempt while `system update` builds a release; see `holdWorkers` in drive.ts. */
  holdWorkers(on: boolean): void {
    holdWorkers(this, on)
  }

  /** The unfinished Works a drive is advancing, once every drive has settled at the gate of a drain. */
  held(): Promise<string[]> {
    return held(this)
  }

  runningElsewhere(workId: string): boolean {
    return runningElsewhere(this, workId)
  }

  /** Cancel Work: a live host running it is asked to stop its attempt; otherwise the outcome is recorded here. */
  cancel(workId: string, request: CancelRequest, command?: Command): Promise<'requested' | WorkRecord> {
    return cancel(this, workId, request, command)
  }

  /** Take over a failed or cancelled step with a new attempt, then run (see `retry` in drive.ts). */
  retry(workId: string, options: RetryOptions, command?: Command, started?: () => void): Promise<WorkRecord> {
    return retry(this, workId, options, command, started)
  }

  /** Host start: mark the attempts never observed as lost, and reconcile effects by reading the remote. */
  interrupt(workId: string): Promise<LostAttempt[]> {
    return interrupt(this, workId)
  }

  /** Record a human operator's decision on held Work; an approval runs it on. */
  decide(workId: string, decision: Approval, command?: Command, started?: () => void): Promise<WorkRecord> {
    return decide(this, workId, decision, command, started)
  }

  require(workId: string): WorkRecord {
    const record = this.table.get(workId)
    if (!record) throw new WorkError(`no Work ${workId}`)
    return record
  }

  async append(record: WorkRecord, event: NewEvent): Promise<WorkRecord> {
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

  finish(
    record: WorkRecord,
    outcome: Finish['outcome'],
    reason: string,
    { awaiting, satisfied, hold, failure, accept }: Pick<Finish, 'awaiting' | 'satisfied' | 'hold' | 'failure' | 'accept'> = {},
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
      ...(accept ? { accept } : {}),
      ...(failure ? { failure } : {}),
    })
  }
}
