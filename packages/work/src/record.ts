/**
 * The Work record: the events of one Work in the order they happened, and what they fold to. Nothing else about a Work is
 * stored; its status, its steps and what it waits for are read off the events each time: a pure fold, and a pure
 * decision of the next move.
 */
import {
  checkVerdict,
  publicationAttempt,
  pullRequestDestination,
  gitTree,
  tier,
  unavailable,
  usage,
  criterionReport,
  workerReport,
  type GitTree,
  type WorkerReport,
  type WorkView,
} from '@system/api'
import { z } from 'zod'
import { exitStatus } from './processes.ts'
import { taskDeclaration } from './task.ts'

const at = z.string()
const id = z.string().min(1)
const sha = z.string().regex(/^[0-9a-f]{40}$/)

export const checkSchema = z.object({ name: z.string().min(1), run: z.string().min(1), timeoutSeconds: z.number().int().positive() }).strict()

export const workerStepSchema = z
  .object({
    id,
    kind: z.literal('worker'),
    capability: z.string().min(1),
    produces: z.enum(['change', 'text']).optional(),
    reads: z.array(id).optional(),
    /** `read`: the Worker of a text step gets a worktree at the commit the Work pinned, and what it changes there is thrown away. */
    repository: z.literal('read').optional(),
    /** What the Workflow tells the Worker of this step: how it is done, whatever the Task. */
    instructions: z.string().min(1).max(8192).optional(),
    /** The skills of System whose text the Worker is given too, but for one that the repository has itself. */
    skills: z
      .array(z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'not the name of a skill'))
      .min(1)
      .optional(),
    /** Pinned by `research` up to version 7 for a pool member. It is read and binds no step. */
    provider: z.string().min(1).optional(),
  })
  .strict()
export const checkStepSchema = z.object({ id, kind: z.literal('check') }).strict()
const stepSchema = z.discriminatedUnion('kind', [workerStepSchema, checkStepSchema])
/**
 * A pool as admission expanded it: each member's steps, and the fewest reports it needs, of any provider. A member is a
 * lane, `<pool>-<n>`, that any able Account takes; up to version 7 of `research` it is a provider.
 */
const poolSchema = z
  .object({
    id,
    min: z.number().int().positive(),
    members: z
      .array(
        z
          .object({ lane: id.optional(), provider: id.optional(), steps: z.array(id).min(1) })
          .strict()
          .refine((member) => (member.lane === undefined) !== (member.provider === undefined), 'a member is a lane or a provider'),
      )
      .min(1),
  })
  .strict()
/** A Workflow as a Work pins it. Task is optional only so records admitted without it remain readable. */
export const workflowSchema = z
  .object({
    id,
    version: z.number().int().positive(),
    task: taskDeclaration.optional(),
    steps: z.array(stepSchema).min(1),
    pools: z.array(poolSchema).optional(),
  })
  .strict()
  .superRefine((workflow, ctx) => {
    if (new Set(workflow.steps.map((step) => step.id)).size !== workflow.steps.length)
      ctx.addIssue({ code: 'custom', path: ['steps'], message: 'step IDs must be distinct' })
    const prose = workflow.steps.every((step) => step.kind === 'worker' && step.produces === 'text')
    const mixed = workflow.steps.some(
      (step, index) =>
        step.kind === 'worker' &&
        (step.reads !== undefined || (step.produces === 'text' && (step.repository !== 'read' || workflow.steps[index - 1]?.kind !== 'check'))),
    )
    if (!prose && mixed) {
      ctx.addIssue({
        code: 'custom',
        message: 'a Workflow cannot mix prose steps with change or check steps, except one that reads the change right after its Check',
      })
    }
    if (workflow.task) {
      const title = workflow.task.title
      if (title?.kind !== 'line' || title.required !== true)
        ctx.addIssue({ code: 'custom', path: ['task', 'title'], message: 'title must be required and of kind line' })
      const criteria = Object.entries(workflow.task).filter(([, field]) => field.kind === 'criteria')
      if (criteria.length > 1 || (prose && criteria.length))
        ctx.addIssue({ code: 'custom', path: ['task'], message: 'at most one criteria field, and none for text steps' })
    }
    workflow.steps.forEach((step, index) => {
      if (step.kind === 'worker' && step.repository !== undefined && step.produces !== 'text')
        ctx.addIssue({ code: 'custom', path: ['steps', index, 'repository'], message: 'only a step that produces a text reads a repository' })
    })
    const earlier = new Set<string>()
    for (const [index, step] of workflow.steps.entries()) {
      if (step.kind !== 'worker') continue
      const reads = step.reads ?? []
      if (new Set(reads).size !== reads.length || reads.some((read) => !earlier.has(read))) {
        ctx.addIssue({ code: 'custom', path: ['steps', index, 'reads'], message: 'reads must name unique earlier steps that produce a text' })
      }
      if (step.produces === 'text') earlier.add(step.id)
    }
  })
export type Workflow = z.infer<typeof workflowSchema>

const admitted = z
  .object({
    type: z.literal('admitted'),
    at,
    /** The idempotency key, and the digest of the request it stands for. */
    key: z.string(),
    request: z.string(),
    workflow: workflowSchema,
    repository: z.string().optional(),
    /** The repository tree a text Work reads, separate from a change's base. */
    source: gitTree.optional(),
    base: gitTree.optional(),
    project: z.string().optional(),
    /** The topic it was submitted with; absent when none was given, also where the key names one. */
    topic: z.string().optional(),
    /** The item of the work list of its Project that a client gave, or that a repair or a review has from the Work it names. */
    item: z.string().optional(),
    /** The other machine a session submitted it from. Never written for the Host's own: a release that does not know the field refuses the record. */
    submittedFrom: z.string().optional(),
    /** The Artifact holding the instructions. */
    task: id,
    /** The Artifact holding the Project's Memory as it was at admission; absent when the Project had none. */
    memory: id.optional(),
    /** The tier the Coordinator asked for, or the one the Host gave a development Work submitted without one; absent when there is neither. */
    tier: tier.optional(),
    /** The Check as the operator approved it when the Work was admitted. A later change of the Profile does not reach this Work. */
    check: checkSchema.optional(),
    destination: pullRequestDestination.optional(),
    /** The folder that gets the answer as a file, as the settings named it then; absent for a Work that leaves none. */
    results: z.string().optional(),
    /** The label of a replay. */
    replay: z.string().optional(),
    /** A review: the pull request it reads, the head and merge base pinned for it, the evidence Artifact, the logins and refs that wrote the change, and in `newest` those of its newest change, absent when that is not known. */
    review: z
      .object({
        work: id,
        number: z.number().int().positive(),
        url: z.string(),
        repository: z.string(),
        head: gitTree,
        mergeBase: sha,
        evidence: id,
        writers: z.array(z.string()),
        newest: z.array(z.string()).optional(),
      })
      .strict()
      .optional(),
    /** A repair: the Work it repairs, its branch and pull request, and the Artifact with what its Worker is given of them; absent in a record of a release that gave none. */
    repair: z
      .object({ work: id, branch: z.string(), number: z.number().int().positive(), url: z.string(), repository: z.string(), record: id.optional() })
      .strict()
      .optional(),
  })
  .strict()
  .refine((event) => {
    const present = [event.repository, event.base, event.check].filter((value) => value !== undefined).length
    return present === 0 || present === 3
  }, 'repository, base and check must be present together or absent together')

/**
 * A report as the store holds it. A release that does not know the status `check` refuses the whole record for it, and
 * passes over a field it does not know: so such a criterion is stored as `blocked`, which that release never takes for met,
 * with `answeredBy`.
 */
const storedCriterion = criterionReport.extend({ status: criterionReport.shape.status.exclude(['check']), answeredBy: z.literal('check').optional() })
const storedReportSchema = workerReport.extend({ criteria: z.array(storedCriterion) })
type StoredReport = z.infer<typeof storedReportSchema>

/** The form in which the store holds a report. */
export const storedReport = (report: WorkerReport): StoredReport => ({
  ...report,
  criteria: report.criteria.map(({ status, ...one }) => (status === 'check' ? { ...one, status: 'blocked', answeredBy: 'check' } : { ...one, status })),
})
/** The report that a stored one stands for. */
const reportOf = (stored: StoredReport): WorkerReport => ({
  ...stored,
  criteria: stored.criteria.map(({ answeredBy, ...one }) => (answeredBy === undefined ? one : { ...one, status: answeredBy })),
})

export const laterEvent = z.discriminatedUnion('type', [
  /**
   * With `step`, a try of a Work that goes on through its review; `evidence` is what the review of that change is given, and `writers` the logins and refs that wrote it, `newest` as in a review.
   * `ends` is how the Work ends after this try, whatever is left of it: its pull request takes nothing more, or has another head.
   */
  publicationAttempt
    .extend({
      type: z.literal('published'),
      repository: z.string().optional(),
      evidence: id.optional(),
      writers: z.array(z.string()).optional(),
      newest: z.array(z.string()).optional(),
      ends: z
        .object({ status: z.enum(['succeeded', 'failed']), reason: z.string() })
        .strict()
        .optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('dispatched'),
      at,
      step: id,
      attempt: id,
      worker: z.string().optional(),
      login: z.string().optional(),
      /** The Account wrote an older part of the change it reviews. */
      older: z.literal(true).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('observed'),
      at,
      step: id,
      attempt: id,
      status: z.enum(['succeeded', 'failed', 'cancelled']),
      change: gitTree.optional(),
      output: id.optional(),
      reason: z.string().optional(),
      unavailable: unavailable.optional(),
      blocked: z.boolean().optional(),
      /** The Attempt reached its time limit. */
      timedOut: z.boolean().optional(),
      summary: z.string().optional(),
      report: storedReportSchema.optional(),
      log: id.optional(),
      prompt: id.optional(),
      usage: usage.optional(),
      model: z.string().optional(),
      cliVersion: z.string().min(1).optional(),
      /** How many important findings a review has: by its fixed line, or by its short part where that names more. */
      findings: z.object({ important: z.number().int().nonnegative() }).strict().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('verified'),
      at,
      step: id,
      attempt: id,
      ...checkVerdict.shape,
      signal: z.string().nullable(),
    })
    .strict(),
  z.object({ type: z.literal('integrated'), at, branch: z.string(), commit: sha }).strict(),
  /** The Host stopped under a running Attempt: all that is known of it is the files it left, or why they could not be kept. */
  z.object({ type: z.literal('attempt-lost'), at, step: id, attempt: id, change: gitTree.optional(), reason: z.string().optional() }).strict(),
  /** A step that no Attempt will do: a pool member's step with no Worker left, whose member drops out of its pool. */
  z.object({ type: z.literal('abandoned'), at, step: id, reason: z.string() }).strict(),
  /** A client asked for the end of the Work. From here on it makes no move but its ending: see `movesOf`. */
  z.object({ type: z.literal('cancel-requested'), at }).strict(),
  z.object({ type: z.literal('terminal'), at, status: z.enum(['succeeded', 'failed', 'cancelled']), reason: z.string().optional() }).strict(),
])
export type Admitted = z.infer<typeof admitted>
export type WorkEvent = Admitted | z.infer<typeof laterEvent>

/** A record starts with the admission, once; the store refuses one that does not. */
export const recordSchema = z.object({ id, events: z.tuple([admitted]).rest(laterEvent) }).strict()
export type WorkRecord = z.infer<typeof recordSchema>

/** What `known` gave for each record that fits. The storage replaces a record and never changes it, so its answer stands. */
const fits = new WeakMap<WorkRecord, ReturnType<typeof known>>()

/**
 * A stored record as this release reads it: without the fields that no schema names, which a newer release may add to any
 * object of it. All else that does not fit is left for the schema to refuse, and is in `issues`. A record that fits is
 * checked once, however often it is read.
 */
function known(stored: WorkRecord): { record: WorkRecord; issues: z.core.$ZodIssue[] } {
  const before = fits.get(stored)
  if (before) return before
  let record = stored
  let issues = recordSchema.safeParse(stored).error?.issues ?? []
  const unknown = issues.filter((issue) => issue.code === 'unrecognized_keys')
  if (unknown.length > 0) {
    record = structuredClone(stored)
    for (const { path, keys } of unknown) {
      const object = path.reduce<any>((within, part) => within[part], record)
      for (const key of keys) delete object[key]
    }
    // An unknown field can keep the schema from looking at the rest.
    issues = recordSchema.safeParse(record).error?.issues ?? []
  }
  const answer = { record, issues }
  if (issues.length === 0) fits.set(stored, answer)
  return answer
}

/**
 * The check of a record as the store reads it. It hands on the record as it was written, unknown fields included, so the
 * next write of it keeps them. What a Host writes is checked by `recordSchema` and `laterEvent`, which take none.
 */
export const storedRecordSchema = z.custom<WorkRecord>().superRefine((record, ctx) => {
  for (const issue of known(record).issues) ctx.addIssue({ ...issue })
})

type StepView = WorkView['steps'][number]
type AttemptView = StepView['attempts'][number]

/** What the rounds of a pull request have come to: see `withRounds`. A Work whose Task asks for no review has the first alone, its change. */
export interface Rounds {
  /** The steps whose result is on the pull request, and the last tries that failed for the one that is not. */
  published: Set<string>
  failed?: { step: string; tries: number; at: string; reason?: string }
  /** The commit a local branch holds. */
  integrated?: string
  /** What the next review is given, the logins and refs that wrote a part of the pull request, and those of its newest change when that is known. */
  evidence?: string
  writers?: string[]
  newest?: string[] | undefined
  /** The last review that ended with its fixed line, the commit it read and, once posted, its comment. */
  read?: { step: string; commit: string; important: number; comment?: string }
  /** How the last try to publish ends the Work, if it does. */
  ends?: { status: 'succeeded' | 'failed'; reason: string }
}

export interface WorkState {
  /** Only for a Work that `endsPublished`. */
  rounds?: Rounds
  admitted: Admitted
  /** Whether a client asked for the end of the Work. */
  cancelled: boolean
  /** The Work as a client sees it, without `waiting`: that depends on what the Host is doing now. */
  view: WorkView
}

/** Whether a stop of the Host ended an Attempt: killed with it, or cut off or failed while it was stopping. */
export const stoppedByHost = (attempt: AttemptView) => attempt.status === 'lost' || attempt.status === 'cancelled'
/** An Attempt of a review that ended by itself without a review to act on: an Account that was unavailable was not asked. */
export const gaveNoReview = (attempt: AttemptView) => attempt.status === 'failed' && attempt.unavailable === undefined
const opensAfterStop = (step: StepView) => step.attempts.filter(stoppedByHost).length === 1

/** Whether an Attempt reached its time limit with a change on `base` that another can go on from. */
export const timedOutWithChange = (event: WorkEvent, base: GitTree | undefined): boolean =>
  event.type === 'observed' && event.timedOut === true && event.change !== undefined && event.change.commit !== base?.commit

/** The commit the next Attempt of a step starts from instead of the base: the change of its latest Attempt that kept one. */
const keptBy = (step: StepView): string | undefined => step.attempts.findLast((attempt) => attempt.change !== undefined)?.change!.commit

const short = (commit: string) => commit.slice(0, 12)

const isText = (step: Workflow['steps'][number] | undefined): boolean => step?.kind === 'worker' && step.produces === 'text'
/** Whether a Work goes on through the review of its change: its Workflow has a step that reads it. */
export const hasRounds = ({ steps }: Workflow): boolean => steps.some(isText) && steps.some((step) => step.kind === 'check')
/**
 * Whether a Work ends only once its result is on the pull request: one that has its change reviewed, and one whose Task could
 * ask for that and asked for no review. A repair, and a Work whose Task had no such field, is published after its end.
 */
const endsPublished = ({ workflow, destination, repair }: Admitted): boolean =>
  hasRounds(workflow) || (destination !== undefined && repair === undefined && workflow.task?.review !== undefined)
/** Whether a stored Work is one of the Workflow `diff-review`, which this release cannot run: its readers had the diff of a pull request and no repository. Its record has the fields of a review, and it is none. */
export const readsDiff = ({ review, workflow }: Admitted): boolean => review !== undefined && workflow.id === 'diff-review'
/** Whether a step repairs what a review of the same Work found. */
export const isRepair = (workflow: Workflow, id: string): boolean => {
  const at = workflow.steps.findIndex((step) => step.id === id)
  return at > 0 && hasRounds(workflow) && workflow.steps[at]!.kind === 'worker' && !isText(workflow.steps[at])
}

/** Read the state of a Work off its events. */
export function fold(stored: WorkRecord): WorkState {
  // The view and the admission go on to clients and into new records, which take no unknown field.
  const { record } = known(stored)
  const [first, ...later] = record.events
  const steps: StepView[] = first.workflow.steps.map((step) => ({ id: step.id, kind: step.kind, state: 'pending', attempts: [] }))
  const rounds: Rounds | undefined = endsPublished(first) ? { published: new Set() } : undefined
  // The steps of a round are part of the Work once the review before them asks for a repair.
  let reached = hasRounds(first.workflow) ? first.workflow.steps.findIndex(isText) + 1 : steps.length
  const view: WorkView = {
    id: record.id,
    status: 'running',
    workflow: { id: first.workflow.id, version: first.workflow.version },
    ...(first.repository === undefined ? {} : { repository: first.repository, base: first.base }),
    ...(first.source === undefined ? {} : { source: first.source }),
    ...(first.project === undefined ? {} : { project: first.project }),
    ...(first.item === undefined ? {} : { item: first.item }),
    ...(first.submittedFrom === undefined ? {} : { submittedFrom: first.submittedFrom }),
    task: first.task,
    ...(first.repair ? { repairs: first.repair.work } : {}),
    ...(first.replay === undefined ? {} : { replay: first.replay }),
    ...(first.destination ? { publication: { destination: first.destination, owner: first.repair?.work ?? record.id, attempts: [] } } : {}),
    ...(first.review
      ? {
          reviews: {
            work: first.review.work,
            number: first.review.number,
            url: first.review.url,
            head: first.review.head.commit,
            mergeBase: first.review.mergeBase,
            ...(readsDiff(first) ? { diff: first.review.evidence } : {}),
          },
          publication: { owner: record.id, attempts: [], number: first.review.number, url: first.review.url, repository: first.review.repository },
        }
      : {}),
    ...(first.memory === undefined ? {} : { memory: first.memory }),
    steps,
    integration: { state: first.repository === undefined ? 'none' : 'pending' },
    acceptance: 'unverified',
    events: record.events.length,
    admittedAt: first.at,
    updatedAt: record.events.at(-1)!.at,
    ...(first.tier === undefined ? {} : { tier: first.tier }),
  }
  let cancelled = false
  const find = (stepId: string, attemptId: string): { step: StepView; attempt: AttemptView } => {
    const step = steps.find((candidate) => candidate.id === stepId)
    const attempt = step?.attempts.find((candidate) => candidate.id === attemptId)
    if (!step || !attempt) throw new Error(`the record of Work ${record.id} names Attempt ${attemptId} of step ${stepId} before dispatching it`)
    return { step, attempt }
  }

  for (const event of later) {
    switch (event.type) {
      case 'dispatched': {
        const step = steps.find((candidate) => candidate.id === event.step)
        if (!step) throw new Error(`the record of Work ${record.id} dispatches step ${event.step}, which its Workflow does not have`)
        const kept = keptBy(step)
        step.state = 'running'
        step.attempts.push({
          id: event.attempt,
          status: 'running',
          startedAt: event.at,
          ...(event.worker === undefined ? {} : { worker: event.worker }),
          ...(kept === undefined ? {} : { startedFrom: kept }),
        })
        break
      }
      case 'observed': {
        const { step, attempt } = find(event.step, event.attempt)
        // A step that leaves the commit it was given has produced nothing to check or integrate. Of a repair the report says why.
        const from = view.candidate ?? first.base
        const same = from !== undefined && event.change?.commit === from.commit
        const unchanged = same && step.kind === 'worker' && event.status === 'succeeded'
        attempt.status = unchanged ? 'failed' : event.status
        attempt.endedAt = event.at
        const reason = !unchanged
          ? event.reason
          : view.candidate
            ? 'the writer changed nothing for the open findings, so whoever submitted the Work decides'
            : 'the Worker finished without changing anything'
        if (reason !== undefined) attempt.reason = reason
        // A Worker that was out of quota or signed out says nothing about the Task: the step is open again, for
        // another Worker or, outside a pool, once more for one that was out of quota or overloaded, when it is back.
        const open = step.kind === 'worker' && event.status === 'failed' && event.unavailable !== undefined
        if (open) attempt.unavailable = event.unavailable
        // One that reached the time limit with a change is gone on from once; the next to reach it ends the step, whatever else ended it.
        const secondLimit = event.timedOut === true && step.attempts.some((other) => other !== attempt && other.timedOut === true && other.change !== undefined)
        const goesOn = timedOutWithChange(event, from)
        if (secondLimit)
          attempt.reason = `${event.reason ?? 'the Attempt reached the time limit'}; an earlier Attempt of the step had already reached the time limit with a change`
        if (event.status !== 'succeeded' && event.change !== undefined && !same) attempt.change = event.change
        const {
          type: _,
          at: _at,
          step: _step,
          attempt: _attempt,
          status: _status,
          change: _change,
          reason: _reason,
          unavailable: _unavailable,
          blocked: _blocked,
          findings,
          report,
          ...told
        } = event
        Object.assign(attempt, told, report === undefined ? {} : { report: reportOf(report) })
        const text = isText(first.workflow.steps[steps.indexOf(step)])
        // A review that gave no fixed line is asked for once more, of another Account.
        const unread = rounds !== undefined && text && attempt.status === 'failed' && step.attempts.filter(gaveNoReview).length === 1
        step.state =
          attempt.status === 'succeeded'
            ? 'succeeded'
            : !secondLimit && (open || goesOn || unread || (attempt.status === 'cancelled' && opensAfterStop(step)))
              ? 'pending'
              : 'failed'
        if (step.kind === 'worker' && attempt.status === 'succeeded' && event.change) view.candidate = event.change
        if (rounds && text && attempt.status === 'succeeded') {
          rounds.read = { step: step.id, commit: view.candidate!.commit, ...(findings ?? { important: 1 }) }
          if (rounds.read.important > 0) reached = Math.min(steps.length, steps.indexOf(step) + 4)
        }
        // One lane of a pool is not the answer of a Work.
        if (!rounds && step === steps.at(-1) && !inPool(first.workflow, step.id) && attempt.status === 'succeeded' && event.output !== undefined)
          view.result = event.output
        break
      }
      case 'verified': {
        const { step, attempt } = find(event.step, event.attempt)
        const { type: _, at: _at, step: _step, attempt: _attempt, signal: _signal, ...verdict } = event
        view.check = verdict
        attempt.endedAt = event.at
        if (event.verdict === 'pass') {
          attempt.status = 'succeeded'
          step.state = 'succeeded'
        } else {
          attempt.status = 'failed'
          attempt.reason = event.timedOut
            ? `timed out after ${Math.round(event.durationMs / 1000)} s`
            : event.exitCode === null
              ? `ended by ${event.signal ?? 'a signal'}`
              : exitStatus(event.exitCode)
          step.state = 'failed'
          // A repair that fails its Check leaves the pull request at the commit before it.
          if (view.integration.state !== 'done') view.integration = { state: 'blocked' }
        }
        break
      }
      case 'integrated':
        // The pull request keeps the branch it was opened from.
        view.integration = { state: 'done', branch: view.integration.branch ?? event.branch }
        if (rounds) rounds.integrated = event.commit
        break
      case 'abandoned': {
        const step = steps.find((candidate) => candidate.id === event.step)
        if (!step) throw new Error(`the record of Work ${record.id} abandons step ${event.step}, which its Workflow does not have`)
        step.state = 'failed'
        step.reason = event.reason
        break
      }
      case 'attempt-lost': {
        const { step, attempt } = find(event.step, event.attempt)
        attempt.status = 'lost'
        attempt.endedAt = event.at
        attempt.reason = `the Host stopped while the Attempt was running${event.reason === undefined ? '' : `; ${event.reason}`}`
        if (event.change !== undefined) attempt.change = event.change
        step.state = opensAfterStop(step) ? 'pending' : 'failed'
        break
      }
      case 'published': {
        const { type: _, repository, evidence, writers, newest, ends, ...attempt } = event
        view.publication ??= { attempts: [] }
        view.publication.attempts.push(attempt)
        if (event.number !== undefined) view.publication.number = event.number
        if (event.url !== undefined) view.publication.url = event.url
        if (repository !== undefined) view.publication.repository = repository
        if (event.comment !== undefined) view.publication.comment = event.comment
        if (event.file !== undefined) view.publication.file = event.file
        if (event.reason !== undefined) view.publication.reason = event.reason
        else delete view.publication.reason
        if (!rounds || event.step === undefined) break
        if (ends !== undefined) rounds.ends = ends
        if (event.comment !== undefined && rounds.read?.step === event.step) rounds.read.comment = event.comment
        if (event.outcome === 'failed') {
          rounds.failed = {
            step: event.step,
            tries: (rounds.failed?.step === event.step ? rounds.failed.tries : 0) + 1,
            at: event.at,
            ...(event.reason === undefined ? {} : { reason: event.reason }),
          }
          break
        }
        rounds.published.add(event.step)
        delete rounds.failed
        if (evidence !== undefined) rounds.evidence = evidence
        if (writers !== undefined) Object.assign(rounds, { writers, newest })
        break
      }
      case 'cancel-requested':
        cancelled = true
        break
      case 'terminal':
        view.status = event.status
        if (event.status === 'succeeded' && first.repository && !first.destination)
          view.publication = {
            attempts: [],
            reason:
              first.replay === undefined
                ? 'no pull request is opened because the workspace names no destination'
                : 'no pull request is opened because the Work is a replay',
          }
        if (event.reason !== undefined) view.reason = event.reason
        // A Work that ended on an Attempt the Host stopped gives the reason of that Attempt: its step failed and is not open.
        if (event.status === 'failed' && !steps.some((step) => step.state === 'failed'))
          for (const step of steps) {
            const last = step.attempts.at(-1)
            if (step.state !== 'pending' || last === undefined || !stoppedByHost(last)) continue
            const { reason } = last
            if (reason !== undefined && [reason, `step ${step.id} failed: ${reason}`, `the Check gave no Verdict: ${reason}`].includes(event.reason!))
              step.state = 'failed'
          }
        break
    }
  }
  // A text that `quotations` could not complete is asked for once more: its first failure opens that step again, with the
  // step it reads until that one is dispatched again. An ended Work reads as it ended.
  if (view.status === 'running')
    first.workflow.steps.forEach((definition, index) => {
      if (definition.kind !== 'worker' || definition.capability !== 'citations.quote') return
      const quotations = steps[index]!
      // Only an abandoned step has a reason of its own, and that one stays failed.
      if (quotations.reason !== undefined) return
      const failures = quotations.attempts.filter((attempt) => attempt.status === 'failed' && attempt.unavailable === undefined)
      const text = steps.find((step) => step.id === definition.reads?.[0])
      if (text === undefined || quotations.attempts.at(-1)?.status !== 'failed' || failures.length !== 1) return
      quotations.state = 'pending'
      if (text.state === 'succeeded' && text.attempts.filter((attempt) => attempt.status === 'succeeded').length === 1) text.state = 'pending'
    })
  for (const { member } of lanesOf(first.workflow)) {
    const writer = steps.find((step) => step.id === member.steps[0])?.attempts.find((attempt) => attempt.status === 'succeeded')?.worker
    if (writer !== undefined) for (const step of steps) if (member.steps.includes(step.id)) step.writer = writer
  }
  view.steps = steps.slice(0, reached)
  return { admitted: first, cancelled, view, ...(rounds ? { rounds } : {}) }
}

type Pool = NonNullable<Workflow['pools']>[number]
/** Who answers a Worker's steps: the part of its ref before the slash. */
export const providerOf = (ref: string): string => ref.split('/')[0]!
/**
 * Whether a Worker is a program of the Host, which answers for no provider and has no Account: those of `packages/verification`.
 * `engineering` is none of this release: it is here for the Works of that Workflow that a Host has stored.
 */
export const isProgram = (ref: string): boolean => ['citations', 'operations', 'engineering'].includes(providerOf(ref))

/** Every lane of a Workflow's pools, with its pool. */
export const lanesOf = (workflow: Workflow): { pool: Pool; member: Pool['members'][number] }[] =>
  (workflow.pools ?? []).flatMap((pool) => pool.members.filter((member) => member.lane !== undefined).map((member) => ({ pool, member })))

/** Whether a step belongs to a member of a pool, which goes on without it when it has no Worker left. */
export const inPool = (workflow: Workflow, step: string): boolean =>
  workflow.pools?.some((pool) => pool.members.some((member) => member.steps.includes(step))) === true

/**
 * The name a later step reads a text under, which the labels of its passages carry. A lane's text goes by who wrote its
 * report, as in `gemini-website/2.report`: no two lanes have one Account, so the name is unique in the Work.
 */
function textName(workflow: Workflow, view: WorkView, stepId: string): string {
  const lane = lanesOf(workflow).find(({ member }) => member.steps.includes(stepId))?.member.lane
  const writer = view.steps.find((step) => step.id === stepId)?.writer
  return lane === undefined || writer === undefined ? stepId : `${writer}${stepId.slice(lane.length)}`
}

export type Move =
  | { kind: 'none' }
  /** An Attempt of this step is running in this Host. */
  | { kind: 'wait'; step: string }
  /** `tried` are the Workers this step does not ask again: see `triedOf`. */
  | {
      kind: 'worker'
      step: string
      capabilities: string[]
      instructions?: string
      skills?: string[]
      produces?: 'text'
      repository?: 'read'
      inputs?: { step: string; output: string }[]
      kept?: string
      attempt: string
      tried: string[]
    }
  | { kind: 'check'; step: string; attempt: string; subject: GitTree }
  | { kind: 'integrate'; candidate: GitTree }
  /** Put the result of this step on the pull request; `again` when tries of it failed, the last one then. */
  | { kind: 'publish'; step: string; again?: { tries: number; at: string; reason?: string } }
  | { kind: 'finish'; status: 'succeeded' | 'failed' | 'cancelled'; reason?: string }

/**
 * For each pool whose reports, two or more, are all by one provider, the sentence that names it. A report counts when
 * every step of its lane succeeded: those are the ones a later step reads.
 */
function oneProvider({ admitted, view }: WorkState): string[] {
  return (admitted.workflow.pools ?? []).flatMap((pool) => {
    const lanes = pool.members.map((member) => view.steps.filter((step) => member.steps.includes(step.id)))
    const writers = lanes
      .filter((steps) => steps.every((step) => step.state === 'succeeded'))
      .flatMap(([first]) => (first?.writer === undefined ? [] : [providerOf(first.writer)]))
    return writers.length > 1 && new Set(writers).size === 1 ? [`all ${pool.id} are by one provider: ${writers[0]}`] : []
  })
}

/**
 * The steps a Work goes on without: every step of a pool member that has a failed step, while `min` reports can
 * still come from the others; `went` says so for each such pool. Below `min` nothing drops out, and `short` says for each
 * failed step how many reports its pool needs and how many it has: those of the members whose every step succeeded.
 */
function dropped(workflow: Workflow, view: WorkView): { steps: Set<string>; went: string[]; short: Map<string, string> } {
  const steps = new Set<string>()
  const went: string[] = []
  const short = new Map<string, string>()
  for (const pool of workflow.pools ?? []) {
    const stepOf = (id: string) => view.steps.find((step) => step.id === id)!
    const out = pool.members.filter((member) => member.steps.some((id) => stepOf(id).state === 'failed'))
    const left = pool.members.filter((member) => !out.includes(member))
    if (left.length < pool.min) {
      const has = left.filter((member) => member.steps.every((id) => stepOf(id).state === 'succeeded')).length
      for (const member of out)
        for (const step of member.steps) short.set(step, `the pool ${pool.id} needs ${pool.min} report${pool.min === 1 ? '' : 's'} and has ${has}`)
      continue
    }
    if (out.length === 0) continue
    for (const member of out) member.steps.forEach((step) => steps.add(step))
    const names = out.map((member) => member.lane ?? member.provider).join(', ')
    const how = out[0]!.lane === undefined ? 'without' : `with ${left.length} of ${pool.members.length} reports, ${out.length} missing:`
    went.push(`the pool ${pool.id} went on ${how} ${names}`)
  }
  return { steps, went, short }
}

/** The failed step that ends the Work: the first in Workflow order that is not of a pool member the Work goes on without. */
export const endingStep = ({ admitted, view }: WorkState, pools = dropped(admitted.workflow, view)): StepView | undefined =>
  view.steps.find((step) => step.state === 'failed' && !pools.steps.has(step.id))

/**
 * The Workers whose Attempt of a step was unavailable, lost or cancelled. Outside a pool, one that was out of quota or
 * overloaded is among them only after a second such Attempt: until then the step may ask it once more, when it is back.
 * A program that was lost or cancelled is never among them: no other Worker offers its step, and a stop says nothing of it.
 */
function triedOf(workflow: Workflow, step: StepView): string[] {
  const away = step.attempts.filter((attempt) => attempt.unavailable === 'quota' || attempt.unavailable === 'overloaded')
  const onceMore = (attempt: AttemptView) =>
    away.includes(attempt) && !inPool(workflow, step.id) && away.filter((other) => other.worker === attempt.worker).length === 1
  // A stop of the Host says nothing of the Account, and a pull request under review has few: its writer, and who did not write.
  const kept = hasRounds(workflow) && step.id !== workflow.steps[0]!.id
  // A Worker that answered may be asked again, as the one `citations/quote` Worker is.
  const spent = (attempt: AttemptView, worker: string) =>
    attempt.unavailable !== undefined ? !onceMore(attempt) : stoppedByHost(attempt) && !isProgram(worker) && !kept
  return step.attempts.flatMap((attempt) => (attempt.worker !== undefined && spent(attempt, attempt.worker) ? attempt.worker : []))
}

/** How long after a failed try to publish a result of a Work that goes on through its review the next one is made, by how many failed. The try after the last is the last one. */
export const PUBLISH_AGAIN_MS = [60_000, 5 * 60_000]

/** The result that has to be on the pull request before the Work goes on: that of a change once its Check passed, or a review. */
export function toPublish({ admitted, view, rounds }: WorkState): string | undefined {
  if (!rounds) return undefined
  for (const [index, step] of view.steps.entries()) {
    if (step.state !== 'succeeded') return undefined
    const owner = step.kind === 'check' ? view.steps[index - 1]!.id : isText(admitted.workflow.steps[index]) ? step.id : undefined
    if (owner !== undefined && !rounds.published.has(owner)) return owner
  }
  return undefined
}

/** A reason with what the last review left open on the pull request behind it, so that an operator can decide on it. */
export function withOpen({ view, rounds }: WorkState, reason: string): string {
  const number = view.publication?.number
  if (!rounds?.read?.important || number === undefined) return reason
  const { important, commit, comment } = rounds.read
  return `${reason}; ${important} important finding${important === 1 ? ' is' : 's are'} open on pull request #${number}, in the review of ${short(commit)}${comment === undefined ? '' : `; the comment on it is ${comment}`}`
}

/**
 * What the controller can do now for a Work, in step order. A pure decision: it reads the state and changes nothing.
 * In a Workflow of text steps a step waits only for the steps it reads, so steps that read nothing of each other run at once;
 * in any other Workflow a step waits for the one before. A failed step ends the Work once no other step of it runs, unless
 * its pool member drops out and the pool goes on: a step that reads the pool then reads the members left.
 */
export function nextMoves(state: WorkState): Move[] {
  return movesOf(state).map((move) => (move.kind === 'finish' && move.status === 'failed' ? { ...move, reason: withOpen(state, move.reason ?? '') } : move))
}

function movesOf(state: WorkState): Move[] {
  const { admitted, cancelled, view, rounds } = state
  if (view.status !== 'running') return [{ kind: 'none' }]
  // Before all else: a stopped step is open again, a Worker may still succeed, and the next Host reads only the record.
  if (cancelled) {
    const running = view.steps.find((step) => step.state === 'running')
    return [running ? { kind: 'wait', step: running.id } : { kind: 'finish', status: 'cancelled', reason: 'a client cancelled the Work' }]
  }
  const prose = admitted.workflow.steps.every((step) => step.kind === 'worker' && step.produces === 'text')
  const pools = dropped(admitted.workflow, view)
  const running = view.steps.find((step) => step.state === 'running')
  const failed = endingStep(state, pools)
  if (failed) {
    if (running) return [{ kind: 'wait', step: running.id }]
    const last = failed.attempts.at(-1)
    const below = pools.short.get(failed.id)
    const why = `${failed.reason ?? last?.reason ?? 'no reason was recorded'}${below === undefined ? '' : `; ${below}`}`
    if (failed.kind === 'check' && view.check?.verdict === 'fail') {
      return [
        {
          kind: 'finish',
          status: 'failed',
          reason: `the Check "${view.check.name}" failed on ${short(view.check.subject)} (${why}); ${view.integration.state === 'done' ? 'the pull request stays at the commit before' : 'integration is blocked'}`,
        },
      ]
    }
    if (failed.kind === 'check') return [{ kind: 'finish', status: 'failed', reason: `the Check gave no Verdict: ${why}` }]
    return [{ kind: 'finish', status: 'failed', reason: last?.status === 'lost' ? why : `step ${failed.id} failed: ${why}` }]
  }
  if (rounds?.ends) return [{ kind: 'finish', ...rounds.ends }]
  const due = toPublish(state)
  if (due !== undefined && rounds) {
    if (!isText(admitted.workflow.steps.find((step) => step.id === due)) && rounds.integrated !== view.candidate!.commit)
      return [{ kind: 'integrate', candidate: view.candidate! }]
    const { failed } = rounds
    if (failed && failed.tries > PUBLISH_AGAIN_MS.length)
      return [
        {
          kind: 'finish',
          status: 'failed',
          reason: `the result of step ${due} could not be put on the pull request in ${failed.tries} tries: ${failed.reason ?? 'no reason was recorded'}`,
        },
      ]
    return [{ kind: 'publish', step: due, ...(failed ? { again: failed } : {}) }]
  }
  const moves: Move[] = []
  for (const [index, step] of view.steps.entries()) {
    if (step.state === 'succeeded' || pools.steps.has(step.id)) continue
    if (step.state === 'running') {
      if (prose) continue
      return [{ kind: 'wait', step: step.id }]
    }
    const definition = admitted.workflow.steps[index]!
    const reads = definition.kind === 'worker' ? (definition.reads ?? []).filter((read) => !pools.steps.has(read)) : []
    if (prose && !reads.every((read) => view.steps.find((one) => one.id === read)!.state === 'succeeded')) continue
    // A reopened step retains every Attempt.
    const attempt = `${view.id}.${step.id}.${step.attempts.length + 1}`
    if (definition.kind === 'worker') {
      // The tier is of who writes; a review of the change is read by the standard model.
      const asked = rounds && definition.produces === 'text' ? undefined : admitted.tier
      const kept = keptBy(step)
      moves.push({
        kind: 'worker',
        step: step.id,
        capabilities: [definition.capability, ...(asked === undefined ? [] : [`tier.${asked}`])],
        ...(definition.instructions === undefined ? {} : { instructions: definition.instructions }),
        ...(definition.skills === undefined ? {} : { skills: definition.skills }),
        ...(definition.produces !== 'text'
          ? {}
          : {
              produces: 'text' as const,
              ...(definition.repository === undefined ? {} : { repository: definition.repository }),
              inputs: reads.map((step) => ({
                step: textName(admitted.workflow, view, step),
                output: view.steps.find((one) => one.id === step)!.attempts.at(-1)!.output!,
              })),
            }),
        ...(kept === undefined ? {} : { kept }),
        attempt,
        tried: triedOf(admitted.workflow, step),
      })
      if (prose) continue
      return moves
    }
    // A Check runs on the candidate and on nothing else; without one there is nothing it could pass.
    if (!view.candidate) return [{ kind: 'finish', status: 'failed', reason: 'there is no candidate for the Check to run on' }]
    return [{ kind: 'check', step: step.id, attempt, subject: view.candidate }]
  }
  if (moves.length) return moves
  if (running) return [{ kind: 'wait', step: running.id }]
  const went = [...pools.went, ...oneProvider(state)].join('; ')
  if (view.integration.state === 'none') return [{ kind: 'finish', status: 'succeeded', ...(went ? { reason: went } : {}) }]
  if (view.integration.state !== 'done') {
    if (!view.candidate) return [{ kind: 'finish', status: 'failed', reason: 'every step succeeded and none produced a candidate' }]
    return [{ kind: 'integrate', candidate: view.candidate }]
  }
  if (rounds?.read?.important) return [{ kind: 'finish', status: 'failed', reason: 'no repair is left and the last review is not clean' }]
  return [{ kind: 'finish', status: 'succeeded' }]
}

/** The first of the moves the controller can make now for a Work. */
export const nextMove = (state: WorkState): Move => nextMoves(state)[0]!

/**
 * Since when a step that can start now could: the time of the event after which it was never anything but ready or
 * running. Its own Attempts that left it open, and events of steps it does not wait for, do not move that time, but for
 * one that reached the time limit with a change: the step could start again from its end.
 */
export function readySince(record: WorkRecord, step: string): string {
  const [first, ...later] = record.events
  let since = record.events.at(-1)!.at
  for (let count = later.length; count >= 0; count--) {
    const state = fold({ ...record, events: [first, ...later.slice(0, count)] })
    if (state.view.steps.find((one) => one.id === step)?.state !== 'running' && !nextMoves(state).some((move) => move.kind === 'worker' && move.step === step))
      break
    const event = record.events[count]!
    since = event.at
    if (event.type === 'observed' && event.step === step && timedOutWithChange(event, state.view.candidate ?? first.base)) break
  }
  return since
}
