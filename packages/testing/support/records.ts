/**
 * A builder of valid Work records for tests: each call appends an event and `build()` folds the events with the controller's own
 * `fold`, so the `state` always agrees with the events (admitted, dispatched, observed, verified, effect applied, held, failed...).
 * Times count up one second from `at`, so event order is time order. A test that needs an unusual record on purpose (an invalid
 * event order, a hand-written state) builds it by hand instead.
 */
import { fold, type FailureFields, type WorkEvent } from '@system/work/contract'
import type { WorkRecord } from '@system/work'

type Kind<T extends WorkEvent['type']> = Extract<WorkEvent, { type: T }>
type Usage = Kind<'observed'>['usage']
const SPEC = `sha256:${'a'.repeat(64)}`
const CALLER = { type: 'agent' as const, operatorId: 'tan' }

/** What `observe` records for the attempt's usage: token counts, `'unknown'` (the Worker reported none) or `{}` for 10 input and 5 output tokens. */
export type UsageInput = 'unknown' | { input?: number; output?: number; cacheRead?: number; cacheWrite?: number; costUsd?: number }

const usageOf = (u: UsageInput | undefined): Usage => {
  if (u === 'unknown') return { state: 'unknown' }
  const { input = 10, output = 5, cacheRead, cacheWrite, costUsd } = u ?? {}
  return {
    state: 'observed',
    inputTokens: input,
    outputTokens: output,
    source: 'test',
    ...(cacheRead !== undefined ? { cacheReadTokens: cacheRead } : {}),
    ...(cacheWrite !== undefined ? { cacheWriteTokens: cacheWrite } : {}),
    ...(costUsd !== undefined ? { costUsd } : {}),
  }
}

export class RecordBuilder {
  private readonly events: WorkEvent[] = []
  private clock: number
  private attempts = 0
  private readonly attemptOf = new Map<string, string>()
  private readonly effects = new Map<string, string>()

  private readonly id: string

  constructor(
    id: string,
    admission: {
      at?: string
      item?: { id: string; repository?: string }
      forced?: true
      worker?: string
      source?: Kind<'admitted'>['source']
      effectless?: true
    },
  ) {
    this.id = id
    this.clock = Date.parse(admission.at ?? '2026-11-28T00:00:00.000Z')
    this.push({
      type: 'admitted',
      caller: CALLER,
      specId: SPEC,
      source: admission.source ?? { kind: 'direct-task' },
      ...(admission.item ? { item: admission.item } : {}),
      ...(admission.forced ? { forced: admission.forced } : {}),
      ...(admission.worker ? { worker: admission.worker } : {}),
      ...(admission.effectless ? { effectless: admission.effectless } : {}),
    })
  }

  private push(event: Distribute): this {
    this.events.push({ ...event, seq: this.events.length, at: new Date(this.clock).toISOString() } as WorkEvent)
    this.clock += 1000
    return this
  }

  /** The next event happens at `at` (later ones follow a second apart). */
  at(at: string): this {
    this.clock = Date.parse(at)
    return this
  }

  /** A Worker (or `executor: 'verifier'`) step starts an attempt on `account`. */
  dispatch(stepId: string, options: { account?: string; executor?: 'worker' | 'verifier' } = {}): this {
    const attemptId = `attempt:${++this.attempts}`
    this.attemptOf.set(stepId, attemptId)
    return this.push({
      type: 'dispatched',
      stepId,
      attemptId,
      executor: options.executor ?? 'worker',
      capability: 'repo.write',
      selected: options.account ?? 'claude/main',
      candidates: [],
      inputs: {},
    })
  }

  /** The step's current attempt ends (`succeeded` unless said); `extra` adds any other field of an `observed` event (`failure`, `noChange`, `limited`...). */
  observe(
    stepId: string,
    options: {
      status?: Kind<'observed'>['status']
      usage?: UsageInput
      outputs?: Record<string, string>
      reason?: string
      extra?: Partial<Kind<'observed'>>
    } = {},
  ): this {
    const attemptId = this.attemptOf.get(stepId) ?? `attempt:${++this.attempts}`
    return this.push({
      type: 'observed',
      stepId,
      attemptId,
      status: options.status ?? 'succeeded',
      outputs: options.outputs ?? {},
      usage: usageOf(options.usage),
      ...(options.reason !== undefined ? { reason: options.reason } : {}),
      ...options.extra,
    } as Distribute)
  }

  /** A verify step's verdict on `subject`. */
  verify(
    stepId: string,
    options: { verdict?: Kind<'verified'>['verdict']; verdictId?: string; subject?: string; reason?: string; extra?: Partial<Kind<'verified'>> } = {},
  ): this {
    return this.push({
      type: 'verified',
      stepId,
      attemptId: this.attemptOf.get(stepId) ?? 'verify:1',
      subject: options.subject ?? `sha256:${'b'.repeat(64)}`,
      criteria: 'tests',
      verdict: options.verdict ?? 'pass',
      reason: options.reason ?? options.verdict ?? 'pass',
      ...(options.verdictId ? { verdictId: options.verdictId } : {}),
      ...options.extra,
    } as Distribute)
  }

  /** An effect step intends and observes a publish: `applied` and merged into `dev` (with `mergeCommit`) by default. */
  publish(
    stepId: string,
    options: {
      state?: Kind<'effect-observed'>['state']
      merged?: boolean
      mergeCommit?: string
      reason?: string
      extra?: Partial<Kind<'effect-observed'>>
    } = {},
  ): this {
    const operationId = this.effects.get(stepId) ?? `op:${this.effects.size + 1}`
    this.effects.set(stepId, operationId)
    const state = options.state ?? 'applied'
    const detail =
      state === 'applied' && options.merged !== false ? { merged: 'true', ...(options.mergeCommit ? { mergeCommit: options.mergeCommit } : {}) } : undefined
    this.push({
      type: 'effect-intended',
      stepId,
      operationId,
      capability: 'git.publish',
      subject: `sha256:${'b'.repeat(64)}`,
      params: {},
      provider: { ref: 'git/github', version: '1' },
    })
    return this.push({
      type: 'effect-observed',
      stepId,
      operationId,
      state,
      reason: options.reason ?? state,
      ...(detail ? { detail } : {}),
      ...options.extra,
    } as Distribute)
  }

  /** The Work ends: `succeeded` unless said. A held Work names `awaiting` and `hold` through `extra`. */
  finish(
    outcome: Kind<'terminal'>['outcome'] = 'succeeded',
    options: { reason?: string; results?: Record<string, string>; extra?: Partial<Kind<'terminal'>> } = {},
  ): this {
    return this.push({ type: 'terminal', outcome, reason: options.reason ?? outcome, results: options.results ?? {}, ...options.extra } as Distribute)
  }

  /** Any other event, as the schema has it (without `seq` and `at`). */
  event(event: Distribute): this {
    return this.push(event)
  }

  build(): WorkRecord {
    const stepIds = [...new Set(this.events.flatMap((e) => ('stepId' in e ? [e.stepId] : [])))]
    return { id: this.id, events: [...this.events], state: fold(stepIds, this.events) }
  }
}

/** An event before it is numbered and timed; distributes over the union so each kind keeps its fields. */
type Distribute = WorkEvent extends infer E ? (E extends WorkEvent ? Omit<E, 'seq' | 'at'> : never) : never

/** A Work record admitted at `at` (default 2026-11-28T00:00:00Z), for `item` if given; chain events, then `.build()`. */
export const workRecord = (
  id = 'work:1',
  admission: {
    at?: string
    item?: { id: string; repository?: string }
    forced?: true
    worker?: string
    source?: Kind<'admitted'>['source']
    /** The pinned spec has no effect step. */
    effectless?: true
  } = {},
): RecordBuilder => new RecordBuilder(id, admission)

/** A Work that ran one Worker step on `account` and merged its change into `dev` as `mergeCommit`. */
export const mergedWork = (
  id: string,
  options: { account?: string; mergeCommit?: string; item?: { id: string; repository?: string }; at?: string; usage?: UsageInput } = {},
): WorkRecord =>
  workRecord(id, { ...(options.at ? { at: options.at } : {}), ...(options.item ? { item: options.item } : {}) })
    .dispatch('implement', { ...(options.account ? { account: options.account } : {}) })
    .observe('implement', { ...(options.usage ? { usage: options.usage } : {}) })
    .publish('publish', { mergeCommit: options.mergeCommit ?? 'abc1234' })
    .finish('succeeded')
    .build()

/** A Work whose one Worker attempt failed with `reason` (and the `failure` fields a Runtime would have written) at `at`, and ended `failed`. */
export const failedWork = (
  id: string,
  options: { at?: string; item?: { id: string; repository?: string }; reason?: string; failure?: FailureFields; account?: string } = {},
): WorkRecord => {
  const reason = options.reason ?? 'checks failed'
  return workRecord(id, { ...(options.at ? { at: options.at } : {}), ...(options.item ? { item: options.item } : {}) })
    .dispatch('implement', { ...(options.account ? { account: options.account } : {}) })
    .observe('implement', { status: 'failed', usage: 'unknown', reason, ...(options.failure ? { extra: { failure: options.failure } } : {}) })
    .finish('failed', { reason })
    .build()
}

/** A Work held for an operator's Approval since `heldAt`. */
export const heldWork = (id: string, options: { at?: string; heldAt: string; item?: { id: string; repository?: string }; reason?: string }): WorkRecord =>
  workRecord(id, { ...(options.at ? { at: options.at } : {}), ...(options.item ? { item: options.item } : {}) })
    .at(options.heldAt)
    .finish('held', { reason: options.reason ?? 'awaits operator approval', extra: { hold: 'approval' } })
    .build()
