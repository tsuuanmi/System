/** The types of the Work Controller and the `Core` its concern modules share; `controller.ts` re-exports the public ones. */
import { z } from 'zod'
import type { Task, Verdict } from './kinds.ts'
import type { Lane } from './lane.ts'
import type { Finish } from './next-move.ts'
import { AccountAdmission } from './admission.ts'
import { LiveAttempts } from './live.ts'
import type { VerifierPin } from './verification.ts'
import { Slots } from './slots.ts'
import type { ChangedTest } from './changed-tests.ts'
import type { Capabilities, VerifierPort, WorkerPort, WorkerResult } from './registry.ts'
import type { Caller, NewEvent, Receipt, WorkEvent, WorkRecord, WorkState } from './record.ts'
import { stepSchema, type ResolvedSpec, type Step } from './workflow.ts'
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
  /** donetest-1: the test files under `entryTests` that the Item of Task `task` names in its Done when and that the change `id` leaves as they are at the Task's base; empty when none, or the Task has no Item, base or entry tests. */
  unchangedEntryTests?(id: string, task: string): Promise<string[]>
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

/**
 * specprefer-1: a spec the previous release pinned may hold `prefer` on a Worker step (prefer-1 took the field out of the Workflow schema).
 * This is the read path of a stored `workflow-spec@1`: it accepts the field and drops it, and stays for as long as such a spec is stored
 * (a stored Artifact is not under N-1; AGENTS.md). A Workflow file with `prefer` stays refused at admission.
 */
const withoutPrefer = (steps: unknown) =>
  Array.isArray(steps)
    ? steps.map((s) => {
        if (typeof s !== 'object' || s === null || !('capabilities' in s) || !('prefer' in s)) return s
        const { prefer: _prefer, ...rest } = s as Record<string, unknown>
        return rest
      })
    : steps

/** The zod schema of a resolved spec, for the `workflow-spec@1` Artifact kind. */
export const resolvedSpecSchema = z
  .object({
    workflow: z.object({ id: z.string(), version: z.number().int().positive() }).strict(),
    steps: z.preprocess(withoutPrefer, z.array(stepSchema).min(1).max(32)),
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
export interface Turn {
  record: WorkRecord
  /** Execute outside the lane, then observe in it. */
  settles: (() => Promise<WorkRecord>)[]
  /** Nothing more can be done until an attempt reports or a slot is freed. */
  waiting?: boolean
  /** The slot epoch the decision was made at: a change since means the wait is over. */
  epoch: number
}

/** A dispatched Worker attempt: what `execute` needs and `observe` reports on. */
export interface WorkerAttempt {
  workId: string
  attemptId: string
  step: Extract<Step, { capabilities: string[] }>
  worker: WorkerPort
  inputs: Record<string, string>
  reopenReason?: string
}

/** What a Worker run produced, and whether a cancel request stopped it. */
export interface WorkerExecution {
  result: WorkerResult
  aborted: boolean
}

/** A dispatched verifier attempt; `refusal` is why it is not asked at all. */
export interface VerifierAttempt {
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

/** What the concern modules share of a `WorkController`: its state, and the few operations every concern uses. */
export interface Core {
  readonly table: WorkTable
  readonly specs: SpecStore
  readonly capabilities: Capabilities
  readonly lane: Lane
  readonly slots: Slots
  readonly accounts: AccountAdmission
  readonly running: LiveAttempts
  /** The Works being run, and the cancel request a running Work polls; the Host owns every Work, so both live in memory. */
  readonly locked: Set<string>
  readonly cancels: Map<string, CancelRequest>
  /** Commands whose receipt the next `terminal` event of a Work carries. */
  readonly expected: Map<string, Receipt[]>
  /** Changes whenever a slot is freed or a cancel is asked, so a waiting drive does not miss it. */
  epoch: number
  /** The drives waiting for such a change, by Work. */
  readonly waiters: Map<string, () => void>
  /** Set by `drain`: no further attempt is dispatched; a drive that would waits. */
  draining: boolean
  /** Set by `holdWorkers` (Item inst-2): no further Worker attempt is dispatched; verify and effect attempts still are. */
  workersHeld: boolean
  /** The attempts dispatched and not yet reported, counted in the lane where they are dispatched. */
  attempts: number
  readonly quiet: Set<() => void>
  /** The Works a drive is advancing now. */
  readonly driving: Set<string>
  /** The Works whose verify step waits for a check slot, in memory only. */
  readonly waitingForCheck: Map<string, { stepId: string; verifier: string; since: number }>
  /** When each Worker step (`<work>/<step>`) first found every capable Account full, in memory only. */
  readonly waitingForSlot: Map<string, number>
  now(): string
  specOf(record: WorkRecord): ResolvedSpec
  require(workId: string): WorkRecord
  append(record: WorkRecord, event: NewEvent): Promise<WorkRecord>
  finish(
    record: WorkRecord,
    outcome: Finish['outcome'],
    reason: string,
    extra?: Pick<Finish, 'awaiting' | 'satisfied' | 'hold' | 'failure' | 'accept'>,
  ): Promise<WorkRecord>
}
