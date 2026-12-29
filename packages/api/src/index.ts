/**
 * The client contract: every operation a client can ask of a Host, with the shape of its parameters and of its result.
 *
 * This table is the one source of the operations. The MCP tools (packages/mcp) and the CLI commands (packages/cli) are
 * generated from it, so the two routes always offer the same operations; the Host validates against the same schemas.
 * No operation asks for a confirmation or an Approval: in the Development phase a client may run each of them directly.
 */
import { z } from 'zod'

const id = z.string().min(1)
const sha = z.string().regex(/^[0-9a-f]{40}$/)
const count = z.number().int().nonnegative()
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const slug = z.string().regex(SLUG, 'not a slug')
/** A bound of a period: a date alone (the start of that day in UTC), or a date and a time that ends with `Z` or an offset. */
const time = z
  .string()
  .refine((value) => /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2}))?$/.test(value), {
    error: 'not a time: write a date alone (2026-12-01, UTC) or a time with its zone, ending with Z or an offset (2026-12-01T08:30:00+07:00)',
    abort: true,
  })
  .refine((value) => !Number.isNaN(Date.parse(value)), { error: 'not a time', abort: true })
  // `Date.parse` reads 30 February as 2 March.
  .refine((value) => new Date(value.slice(0, 10)).toISOString().startsWith(value.slice(0, 10)), 'not a time: its month does not have that day')

/** An exact state of a repository. `parent` is the commit a captured change was made on. */
export const gitTree = z.object({ repository: z.string(), commit: sha, tree: sha, parent: sha.optional() }).strict()
export type GitTree = z.infer<typeof gitTree>

/** `running` covers a Work that waits; `waiting` on the Work then says for what. `cancelled`: a client asked for the end of the Work. */
export const workStatus = z.enum(['running', 'succeeded', 'failed', 'cancelled'])
/** How strong a model a step asks for. An Account maps each tier it offers to a model. */
export const tier = z.enum(['economy', 'standard', 'frontier'])
export type Tier = z.infer<typeof tier>
/** Why a Worker could not take an Attempt although nothing is wrong with the Task: another Worker may. */
export const unavailable = z.enum(['quota', 'signed-out', 'overloaded', 'too-long'])
export type Unavailable = z.infer<typeof unavailable>

/** The free resets of its limits that a Provider said an Account has left: how many, and of each one it named, until when. */
const quotaResets = z
  .object({
    available: z.number().int().min(0),
    /** May be shorter than `available`. A reset without `until` was said not to expire. */
    known: z.array(z.object({ name: z.string(), until: z.string().optional() }).strict()),
  })
  .strict()

/** How much of an Account's quota a Provider said was used, window by window; window names are the Provider's own. */
export const quota = z
  .object({
    observedAt: z.string(),
    windows: z.record(z.string(), z.object({ percentUsed: z.number().min(0).max(100), resetsAt: z.string().optional() }).strict()),
    resets: quotaResets.optional(),
  })
  .strict()
export type Quota = z.infer<typeof quota>
export const workerState = z.enum(['headroom', 'blind', 'over', 'signed-out', 'resting', 'paused'])
export type WorkerState = z.infer<typeof workerState>

/**
 * What a Runtime reported an Attempt used. Each figure is absent when the Runtime did not report it. `cacheReadTokens` is the
 * part of `inputTokens` that was read from the cache.
 */
export const usage = z
  .object({
    inputTokens: count.optional(),
    cacheReadTokens: count.optional(),
    outputTokens: count.optional(),
    costUsd: z.number().nonnegative().optional(),
    durationMs: count.optional(),
  })
  .strict()
export type Usage = z.infer<typeof usage>

/**
 * A Worker's report is a statement, not a Verdict. `check`: the change is complete for the criterion as far as the Worker
 * could see, and what is left is only what the Check runs, so the Check answers it and not the Worker.
 */
export const criterionReport = z.object({ id: z.string(), status: z.enum(['met', 'unmet', 'blocked', 'check']), evidence: z.string().trim().min(1) }).strict()
export type CriterionReport = z.infer<typeof criterionReport>
export const workerReport = z.object({ status: z.enum(['done', 'blocked']), reason: z.string(), criteria: z.array(criterionReport) }).strict()
export type WorkerReport = z.infer<typeof workerReport>

/** One execution of a step by a Worker or by the Check runner. `lost` is an Attempt the Host stopped under. */
export const attemptView = z
  .object({
    id,
    status: z.enum(['running', 'succeeded', 'failed', 'cancelled', 'lost']),
    worker: z.string().optional(),
    reason: z.string().optional(),
    /** Set when the Worker was out of quota or signed out: the step went on to another Worker. */
    unavailable: unavailable.optional(),
    /** Set when the Attempt reached its time limit: a change step goes on once from the change such an Attempt kept. */
    timedOut: z.boolean().optional(),
    summary: z.string().optional(),
    report: workerReport.optional(),
    /** The change kept from an Attempt that failed, was cancelled or was lost; a successful change is the Work's candidate. */
    change: gitTree.optional(),
    /** The commit it was given to start from when that is not the Work's base: the change an earlier Attempt of the step kept. */
    startedFrom: sha.optional(),
    /** Artifacts: what the Worker printed, and the prompt it was given. */
    log: id.optional(),
    prompt: id.optional(),
    output: id.optional(),
    /** What the Attempt cost, as the Runtime reported it. Absent when it reported nothing. */
    usage: usage.optional(),
    /** The model this Attempt ran: the name its CLI announced, else the one passed to it; absent when there is neither. */
    model: z.string().optional(),
    /** When the Attempt was dispatched. */
    startedAt: z.string().optional(),
    /** When its end was recorded; absent while it runs. Of a `lost` one, when a later start of the Host found that it was lost, not when it stopped. */
    endedAt: z.string().optional(),
  })
  .strict()

export const stepView = z
  .object({
    id,
    kind: z.enum(['worker', 'check']),
    state: z.enum(['pending', 'running', 'succeeded', 'failed']),
    attempts: z.array(attemptView),
    /** Why a step failed without an Attempt of its own failing: a pool member with no Worker left. */
    reason: z.string().optional(),
    /** A step of a lane: the Worker that wrote the lane's report. */
    writer: z.string().optional(),
  })
  .strict()

/** The recorded result of the one Check, for the exact commit it ran on. It covers that Check only. */
export const checkVerdict = z
  .object({
    verdict: z.enum(['pass', 'fail']),
    /** The commit the Check ran on. */
    subject: sha,
    /** The criteria: the Check as the operator approved it for the repository. */
    name: z.string(),
    run: z.string(),
    exitCode: z.number().int().nullable(),
    timedOut: z.boolean(),
    durationMs: count,
    /** Artifacts holding the end of each output stream. */
    stdout: id.optional(),
    stderr: id.optional(),
    /** The other machine it ran on, by its name on the `checks` row; absent for the Host's own. */
    machine: z.string().optional(),
    /** Which other machines were asked before, and why the Check did not end there. */
    returned: z.string().optional(),
    /** Artifacts holding the end of what the command printed on the other machine, when it ended there without a pass. */
    returnedStdout: id.optional(),
    returnedStderr: id.optional(),
  })
  .strict()

/** Pinned workspace destination; both fields are required together. */
export const pullRequestDestination = z
  .object({
    remote: z
      .string()
      .min(1)
      .regex(/^[^\s-][^\s]*$/),
    base: z
      .string()
      .min(1)
      .regex(/^[^\s-][^\s]*$/),
  })
  .strict()
export const publicationAttempt = z
  .object({
    at: z.string(),
    outcome: z.enum(['opened', 'found', 'failed']),
    reason: z.string().optional(),
    commit: sha.optional(),
    number: count.optional(),
    url: z.string().optional(),
    /** The URL of the comment that names this review or repair, or that holds the result of a research round. */
    comment: z.string().optional(),
    /** For a Work that goes on through its review: the step whose result this try published. With `commit`, for a review, the commit it read. */
    step: id.optional(),
  })
  .strict()
export const publicationView = z
  .object({
    destination: pullRequestDestination.optional(),
    owner: id.optional(),
    attempts: z.array(publicationAttempt),
    number: count.optional(),
    url: z.string().optional(),
    repository: z.string().optional(),
    /** The URL of the comment that names this review or repair, or that holds the result of a research round. */
    comment: z.string().optional(),
    /** Observed only for this response, never stored. */
    state: z.enum(['open', 'draft', 'closed', 'merged', 'unknown']).optional(),
    reason: z.string().optional(),
  })
  .strict()

export const workView = z
  .object({
    id,
    status: workStatus,
    /** The tier the Work was submitted with, or the one the Host gave a development Work submitted without one; absent when there is neither. */
    tier: tier.optional(),
    /** What a running Work is waiting for. */
    waiting: z.string().optional(),
    /** Why a finished Work ended as it did. */
    reason: z.string().optional(),
    workflow: z.object({ id: z.string(), version: z.number().int() }).strict(),
    repository: z.string().optional(),
    /** The repository tree a text Work reads, separate from a change's base. */
    source: gitTree.optional(),
    project: z.string().optional(),
    /** The other machine a session submitted it from, by its name in the settings; absent for the Host's own. It is published nowhere and told to no Worker. */
    submittedFrom: z.string().optional(),
    /** The commit the Task was pinned to at admission. */
    base: gitTree.optional(),
    /** The Artifact holding the Task's instructions. */
    task: id,
    /** The Artifact holding the Project's Memory pinned at admission; absent when the Project had none. */
    memory: id.optional(),
    steps: z.array(stepView),
    /** The exact change the Worker produced: one commit on the base. */
    candidate: gitTree.optional(),
    result: id.optional(),
    check: checkVerdict.optional(),
    repairs: id.optional(),
    /** The label of a replay: the Work runs a recorded Task again and is never published. */
    replay: slug.optional(),
    /** A review Work: the Work whose pull request it reads, the pull request, and the head it was pinned to. `diff`, of a diff-review alone, is the Artifact with the text its readers were given. */
    reviews: z.object({ work: id, number: count, url: z.string(), head: sha, mergeBase: sha, diff: id.optional() }).strict().optional(),
    publication: publicationView.optional(),
    /** `none` for prose; `blocked` when the Check failed; `done` when the candidate is on `branch`. */
    integration: z.object({ state: z.enum(['none', 'pending', 'blocked', 'done']), branch: z.string().optional() }).strict(),
    /** No Verifier has judged the outcome. A passing Check is not a verified outcome. */
    acceptance: z.literal('unverified'),
    /** How many events the record holds: the sequence a handoff names. */
    events: count,
    admittedAt: z.string(),
    updatedAt: z.string(),
  })
  .strict()
export type WorkView = z.infer<typeof workView>

export const receipt = z
  .object({
    work: id,
    status: workStatus,
    base: gitTree.optional(),
    /** The idempotency key the Work is recorded under. */
    key: z.string(),
    /** True when this request found the Work it had already admitted. */
    duplicate: z.boolean(),
  })
  .strict()
export type Receipt = z.infer<typeof receipt>

export const rowView = z.object({ id: z.string(), name: z.string(), state: z.enum(['mounted', 'disabled', 'not mounted']) }).strict()

export interface Operation<P extends z.ZodType = z.ZodType, R extends z.ZodType = z.ZodType> {
  /** One sentence: the MCP tool's description and the CLI command's help. */
  summary: string
  /** True when the operation changes nothing, so a client may repeat it freely. */
  read: boolean
  params: P
  result: R
  /** Repeat short reads on the command line until the result changes or its limit passes. */
  cliWait?: { limit: string; pending: string; exitStatuses: Record<string, number> }
}

/** The longest wait a caller may ask for, one year: a far larger number has no deadline the command line can send. */
const MAX_WAIT_SECONDS = 31_536_000

const operation = <P extends z.ZodType, R extends z.ZodType>(definition: Operation<P, R>): Operation<P, R> => definition

/** The Works of one kind of a Project in the report, the Attempts one provider made for it, and those the Works of one Workflow took. */
const projectWorks = z
  .object({
    works: count,
    running: count,
    waiting: count,
    toFirstDispatch: z.object({ count, medianMs: z.number().optional(), p95Ms: z.number().optional(), longestMs: z.number().optional() }).strict(),
  })
  .strict()
const providerSpent = z
  .object({
    provider: z.string(),
    attempts: count,
    inputTokens: count,
    outputTokens: count,
    costUsd: z.number().nonnegative(),
    durationMs: count,
    attemptsWithoutUsage: count,
    attemptsWithoutCost: count,
  })
  .strict()
const workflowSpent = providerSpent.omit({ provider: true }).extend({ workflow: z.string(), works: count }).strict()

/** A declared Schedule's next time and last admitted Work, including a retry. */
const scheduleView = z
  .object({
    name: z.string(),
    nextAt: z.string().optional(),
    last: z.object({ work: id, status: workStatus, retry: z.boolean() }).strict().optional(),
    reason: z.string().optional(),
    trouble: z
      .array(
        z
          .object({
            kind: z.enum(['overrun', 'missed', 'failing']),
            since: z.iso.datetime(),
            count: z.number().int().positive().optional(),
            work: id.optional(),
            message: z.string(),
          })
          .strict(),
      )
      .optional(),
  })
  .strict()

/** A list of `status`: its first items, and how many it left out. */
const cutList = <T extends z.ZodType>(item: T) => z.object({ items: z.array(item), omitted: count }).strict()
const failureClass = z.enum(['criterion-not-met', 'check-failed', 'check-no-verdict', 'attempt-lost', 'no-worker', 'branch-not-made', 'other'])
/** Each ended Work is counted once: one that succeeded and whose last publication attempt failed is `notPublished`. `cancelled` is absent, here and in `work.report`, from a Host that cannot cancel a Work. */
const endedCount = z.object({ succeeded: count, failed: count, notPublished: count, cancelled: count.optional() }).strict()

/** The name of a Project, which is also its directory under `projects/` in the Host home. */
export const projectName = z
  .string()
  .regex(/^[A-Za-z0-9_-][A-Za-z0-9._-]*$/, 'a Project name is letters, digits, ".", "_" and "-", and does not start with a dot')

/** The name the operator gives another machine that may submit Works: the settings list it, and the command of its key carries it. */
export const machineName = slug.max(40)

const line = z.string().trim().min(1)
const oneLine = line.regex(/^[^\r\n]+$/, 'not on one line')
const WORK_ID = /^w-[0-9a-f]{16}$/
const workId = z.string().regex(WORK_ID, 'not a Work ID')
/** What an entry of `until` names; undefined for one of no such form. One with the form of a day or of a Work ID is never the id of an item. */
export function awaitedOf(entry: string): { day: string } | { pull: number } | { work: string } | { item: string } | undefined {
  if (/^\d{4}-\d\d-\d\d$/.test(entry)) return z.iso.date().safeParse(entry).success ? { day: entry } : undefined
  if (WORK_ID.test(entry)) return { work: entry }
  if (SLUG.test(entry)) return { item: entry }
  const pull = Number(/^#([1-9]\d*)$/.exec(entry)?.[1])
  // A larger number makes the git host refuse the whole question it stands in.
  return pull < 2 ** 31 ? { pull } : undefined
}
/** Refused where an item is read and where one is given: it would never come. */
export const waitsForItself = {
  holds: ({ id, until }: { id: string; until?: string[] | undefined }) => until?.includes(id) === true && 'item' in (awaitedOf(id) ?? {}),
  error: 'an item does not wait for itself',
}
const notForItself = (item: Parameters<typeof waitsForItself.holds>[0]) => !waitsForItself.holds(item)
/** The fields of an item in the `TODO.yml` of a Project; `docs/operations/coordinator-notes.md` says what each holds. */
export const todoFields = {
  id: slug,
  title: line,
  when: slug,
  works: z.array(workId).optional(),
  pulls: z.array(z.int32().positive()).optional(),
  waiting: line.optional(),
  until: z
    .array(
      z.string().refine((entry) => awaitedOf(entry) !== undefined, 'not a day such as 2027-01-08, a pull request such as #688, a Work ID or the id of an item'),
    )
    .optional(),
  doing: line.optional(),
  more: z.boolean().optional(),
  done: z.iso.date().optional(),
  found: z.iso.date().optional(),
  note: z.string().optional(),
}
const todoState = z.enum(['to do', 'in progress', 'waiting', 'done', 'unknown'])
/** What both writes of the list take beside `project` and `id`. An empty value stands for a field the item does not have. */
const todoParams = {
  works: todoFields.works.describe(
    'The whole list of Work IDs that were not submitted with the key <id>/<n>; empty for none. On the command line, with commas between them.',
  ),
  pulls: todoFields.pulls.describe(
    'The whole list of numbers of pull requests that no Work of the item made; empty for none. On the command line, with commas between them.',
  ),
  waiting: z
    .string()
    .trim()
    .optional()
    .describe('The question or the cause it waits for; it holds until it is removed, unless until says what ends it. Empty for none.'),
  until: todoFields.until.describe(
    'The whole list of what ends the wait by itself, once all of it has come: a day (2027-01-08) when it begins on the Host, a pull request of the repository the Project publishes to (#688) when it is merged, a Work ID when that Work succeeded, the id of another item of the list when that is done. Until then the item is waiting, with or without the text of waiting; afterwards that text counts no more. Not a place in the list, which before and after give. Empty for none. On the command line, with commas between them.',
  ),
  doing: z.string().trim().optional().describe('Work by hand that the Host cannot see, and since when; empty for none.'),
  more: todoFields.more.describe('true when something follows, so that neither a merge nor finished research finishes the item; false for not.'),
  found: z
    .union([z.iso.date(), z.literal('')])
    .optional()
    .describe(
      'Only for a program that adds a fault System found in itself: the day it was found, such as 2026-12-23. The dashboard tells of such items on Home. Leave it out of what a person asked for; empty for none.',
    ),
  note: todoFields.note.describe('Free text, which status does not show; empty for none.'),
}
const place = (more: string) => ({
  before: slug.optional().describe(`The id of the item to stand directly before.${more}`),
  after: slug.optional().describe(`The id of the item to stand directly after.${more}`),
})
const onePlace = ({ before, after }: { before?: string | undefined; after?: string | undefined }) => before === undefined || after === undefined
const twoPlaces = { path: ['after'], error: 'give before or after, not both' }
const project = projectName.describe('The Project: the name of its directory under projects/ in the Host home.')
/** Where a result went: into the findings, into a repository by a change, or nowhere because nothing in it is of use. */
const handledTo = z.enum(['findings', 'repository', 'dropped'])
/** What `research.list` and `research.show` both say of a result. */
const researchFields = {
  work: id,
  status: workStatus,
  title: z.string().optional(),
  project: z.string().optional(),
  /** The topic the Work was submitted with, else the Schedule or the Topic that asked; absent when there is neither. */
  topic: z.string().optional(),
  admittedAt: z.string(),
  endedAt: z.string().optional(),
  /** The Workers whose reports the result was written from. */
  answeredBy: z.array(z.string()),
  conclusion: z.string().optional(),
  /** Whether what the Task's `decides` names has to change, as the first line of the synthesis states it. */
  outcome: z.enum(['change needed', 'no change needed', 'cannot tell']).optional(),
  /** How many of the points of the Task's `evidence` were found, and the name of each other one. */
  points: z
    .object({ found: count, asked: count, missing: z.array(z.string()) })
    .strict()
    .optional(),
  /** In place of these two, of a result of `research` up to version 10: whether the evidence was found. */
  evidence: z.enum(['found', 'partly found', 'not found']).optional(),
  reason: z.string().optional(),
  /** What became of the result, as `research.change` recorded it. */
  handled: z.object({ at: z.string(), to: handledTo, note: z.string().optional() }).strict().optional(),
  /** It succeeded, has no such mark, is no replay, and ended longer ago than the `overdueDays` of the `research` row. */
  overdue: z.literal(true).optional(),
  /** That it succeeded without a finding that could be read, or that a text of it could not be read or searched, and why. */
  note: z.string().optional(),
}
const findingId = z.string().regex(/^[a-z0-9-]+\/F[1-9][0-9]*$/, 'a finding ID is <topic>/F<number>')
/** One finding of a Topic, as a sort of its results wrote it: a statement, not a fact. */
export const researchFinding = z
  .object({
    id: findingId,
    finding: line,
    state: z.enum(['new', 'waiting', 'propose', 'doing', 'done', 'closed']),
    /** Why it is in this state. */
    reason: z.string(),
    /** Where the code or a document shows it. */
    passage: z.string(),
    /** The smallest change that closes it, and how one sees that it did. */
    change: z.string(),
    done: z.string(),
    /** The event it waits for. */
    admits: z.string(),
    /** The Works whose results named it. */
    seen: z.array(workId),
    /** The day of its last change. */
    changed: z.iso.date(),
    /** Closed because its time ran out, not because it was settled. */
    aged: z.boolean().optional(),
    /** The Work or the person that judged it last. */
    by: z.string().optional(),
    /** What carries it out. */
    work: z.string().optional(),
    pr: z.int32().positive().optional(),
    source: z.string().optional(),
  })
  .strict()
/** One claim that several findings support together, with its next step. */
export const researchInsight = z
  .object({
    id: z.string().regex(/^I[1-9][0-9]*$/, 'an insight ID is I<number>'),
    claim: line,
    kind: z.enum(['act', 'check', 'decide', 'drop']),
    step: z.string(),
    /** Where a check looks. */
    where: z.enum(['code', 'records']),
    /** What is done differently if it holds, and how one sees that the step worked. */
    changes: z.string(),
    done: z.string(),
    size: z.string(),
    sure: z.string(),
    gaps: z.array(findingId).min(1),
    by: z.string(),
    since: z.iso.date(),
    /** Its place in the order in which they are to be looked at; those without one come last. */
    rank: z.int32().positive().optional(),
    /** Absent while nobody took it up. */
    state: z.enum(['doing', 'done', 'closed']).optional(),
    why: z.string().optional(),
    /** What a look at it showed, and the Work that is looking now. */
    found: z.string().optional(),
    check: workId.optional(),
  })
  .strict()
/** An entry as a write gives it: the fields that change, `null` for one to take away, everything for a new entry. */
const entryOf = <T extends z.ZodRawShape>(entry: z.ZodObject<T>) =>
  z.record(z.string(), z.unknown()).describe(`Fields: ${Object.keys(entry.shape).join(', ')}.`)
/** What cleaning removes or would remove, by rule. */
const cleaning = z
  .object({
    /** Whether the settings of the Host let `research.clean` remove anything. */
    allowed: z.boolean(),
    /** True when the bytes were removed; false when this only says what would be. */
    removed: z.boolean(),
    rules: z.array(
      z
        .object({
          rule: z.string(),
          days: z.number().nonnegative(),
          artifacts: count,
          works: count,
          bytes: count,
          /** The Work of the rule that ended first. */
          oldest: id.optional(),
        })
        .strict(),
    ),
    /** Ended Works whose pull request is open, or could not be read, and of which nothing is removed for that. */
    waiting: count,
    /** Set after a removal that reached its limit or its time: about how many Artifacts are left for the next. It can count one of an earlier removal that this call ended. */
    left: count.optional(),
    /** The Artifacts that could not be removed, with the first error. The next removal tries them again. */
    failed: z.object({ artifacts: count, error: z.string() }).strict().optional(),
  })
  .strict()
const todoResult = z
  .object({
    /** The file that was changed. */
    path: z.string(),
    /** The item as the file has it, or had it, with the state that `status` derives. */
    item: z.object({ ...todoFields, state: todoState, because: z.string() }).strict(),
    removed: z.literal(true).optional(),
  })
  .strict()

const sandboxState = z.enum(['on', 'off', 'unknown'])

export const operations = {
  status: operation({
    summary:
      'Tell in one compact answer how System is doing; call it first when the operator asks. It gives the Host and its release, the running Works and what each waits for, the Works that ended in the last hours with their failures grouped by reason (not-published: the Work succeeded and its last publication attempt failed), the Accounts, the Schedules in trouble, the open pull requests with their checks, what waits for the operator, and todo: the work each Project lists in its TODO.yml as to do, in progress, waiting or done, a state that follows from the Works and pull requests of the item. ' +
      'The items of a list that wait or are in progress stand first, with those that are unknown and else wait or, without done, have doing set or a last Work that failed or was not published, then those to do, then the other unknown ones, then at most 5 done, the last done first. No other unknown item is shown while one of the earlier ones of any list is left out. At most 60 items that are not done are shown, fewer where the rest of the answer leaves them no room under 68 KB; omittedNotDone says how many of the omitted ones are not done. ' +
      'A failure group whose lastAt is before host.servingSince last happened before the Host started: tell it as that, not as a present fault, and not as repaired, which status cannot know. ' +
      'signedOutSince of an Account is the time an Attempt or a quota probe first found it signed out after the last one that succeeded: not a sign-in checked now, so it stays until one succeeds; what a probe found is lost when the Host restarts. noReadingSince is on a blind Account whose quota was asked for and could not be read: the time of the first such question since its last reading. System still uses such an Account, without knowing how much of its quota is left. operator.asked is what the notes of each Project say under "Asked of the operator", at most 1500 bytes each; unknown there means the notes do not tell, not that nothing waits. todo.unlisted names what belongs to no item: the running Works, then those that failed or were not published in the last 7 days, unless the last repair of the same change ended well, and the open pull requests. ' +
      'Every list is cut, and omitted says how many it left out, with atLeast when that is a lower bound. The git host is asked once for the open pull requests of each repository and, at the same time, once for every 100 pull requests that the items have in it, for at most 10 seconds each; nothing is stored and no Account is asked.',
    read: true,
    params: z.object({ hours: z.number().int().min(1).max(168).default(24).describe('How many hours back the ended Works go, at most 168.') }).strict(),
    result: z
      .object({
        at: z.iso.datetime(),
        host: z
          .object({
            ready: z.boolean(),
            /** The commit of the release that runs, or the path of a checkout. */
            release: z.string(),
            /** When the Host's process started: a restart moves it, also one of the same release. Absent from a Host that does not report it. */
            servingSince: z.iso.datetime().optional(),
            slots: z.number().int().min(1),
            /** Attempts of an earlier Host or of a cancelled Work, not confirmed stopped. */
            unconfirmed: cutList(z.string()),
            notMounted: cutList(z.string()),
            /** Whether each of these rows that is mounted runs with its sandbox on now; unknown where another plugin has its place. */
            sandbox: z.object({ 'claude-code': sandboxState, codex: sandboxState, checks: sandboxState }).partial().strict(),
            settings: z.object({ pendingRestart: cutList(z.string()), reason: z.string().optional() }).strict(),
          })
          .strict(),
        /** Oldest first. */
        running: cutList(
          z
            .object({
              id,
              title: z.string().optional(),
              workflow: z.string(),
              project: z.string().optional(),
              submittedFrom: z.string().optional(),
              admittedAt: z.string(),
              waiting: z.string().optional(),
            })
            .strict(),
        ),
        ended: z
          .object({
            since: z.iso.datetime(),
            /** Works a Coordinator submitted, and Works of Schedules. */
            submitted: endedCount,
            schedules: endedCount,
            /** Failures of both and what was not published, the largest group first. A reason has `<work>`, `<commit>`, `<artifact>`, `<time>`, `<number>` or `<Workers>` where Works differ only in those. `lastAt` is when the newest Work of the group ended, or for a not-published one when its last publication attempt failed; absent from a Host that does not report it. */
            failures: cutList(
              z
                .object({
                  class: z.enum([...failureClass.options, 'not-published']),
                  reason: z.string(),
                  count,
                  lastAt: z.string().optional(),
                  works: cutList(id),
                })
                .strict(),
            ),
            /** The latest a Coordinator submitted. `result` is the Artifact of a text; `pullRequest` is a URL, for a review of the one it read; `reason` says why a Work was not published. */
            latest: cutList(
              z
                .object({
                  id,
                  title: z.string().optional(),
                  workflow: z.string(),
                  project: z.string().optional(),
                  submittedFrom: z.string().optional(),
                  status: z.enum(['succeeded', 'failed', 'not-published', 'cancelled']),
                  reason: z.string().optional(),
                  endedAt: z.string(),
                  pullRequest: z.string().optional(),
                  result: id.optional(),
                })
                .strict(),
            ),
          })
          .strict(),
        /** The Accounts a Provider limits, those that need attention first. `used` is the percent used of each quota window that has not reset. */
        accounts: cutList(
          z
            .object({
              account: z.string(),
              state: workerState,
              until: z.string().optional(),
              signedOutSince: z.string().optional(),
              noReadingSince: z.string().optional(),
              used: z.record(z.string(), z.number()),
            })
            .strict(),
        ),
        schedules: z
          .object({
            total: count,
            troubled: cutList(
              z.object({ name: z.string(), nextAt: z.string().optional(), reason: z.string().optional(), trouble: z.array(z.string()) }).strict(),
            ),
          })
          .strict(),
        /** One entry for each repository; `unknown` says why its pull requests are not given. With `atLeast` more are open than were read, and `omitted` is a lower bound. */
        pullRequests: cutList(
          z
            .object({
              repository: z.string(),
              open: cutList(
                z
                  .object({ number: count, title: z.string(), url: z.string(), draft: z.boolean(), checks: z.enum(['passed', 'failing', 'pending', 'none']) })
                  .strict(),
              )
                .extend({ atLeast: z.literal(true).optional() })
                .optional(),
              unknown: z.string().optional(),
            })
            .strict(),
        ),
        operator: z
          .object({
            signedOut: cutList(z.object({ account: z.string(), since: z.string().optional() }).strict()),
            /** Why an edit of the settings was refused. */
            settings: z.string().optional(),
            /** What the notes of each Project say was asked. `omitted` counts the characters cut from `text`. `unknown` beside `items` says why the directories of notes could not be listed. */
            asked: cutList(
              z
                .object({
                  project: z.string(),
                  changedAt: z.string().optional(),
                  text: z.string().optional(),
                  omitted: count.optional(),
                  unknown: z.string().optional(),
                })
                .strict(),
            ).extend({ unknown: z.string().optional() }),
          })
          .strict(),
        /** The work each Project lists in its `TODO.yml`: the `list`, `none` without the file, or `unknown` with what is wrong with it. `unknown` beside `items` says why the directories of notes could not be listed. */
        todo: cutList(
          z
            .object({
              project: z.string(),
              /** What waits or is in progress first, with what is unknown and else waits, then what is to do, then what else is unknown, each in the order of the file, then what is done, the last done first. `omittedNotDone` of the `omitted` items are not done. `because` is what the state rests on, `released` whether the commit the Host runs contains what was merged. `doneEarlier` counts the items done more than 7 days ago. */
              list: cutList(
                z
                  .object({
                    id,
                    title: z.string(),
                    when: z.string(),
                    state: todoState,
                    because: z.string(),
                    released: z.enum(['yes', 'no', 'unknown']).optional(),
                  })
                  .strict(),
              )
                .extend({ omittedNotDone: count, doneEarlier: count })
                .optional(),
              none: z.literal(true).optional(),
              unknown: z.string().optional(),
            })
            .strict(),
        ).extend({
          unknown: z.string().optional(),
          /** Works a Coordinator submitted and open pull requests, as `owner/name#number`, that belong to no item. The Works that run, oldest first, then those that failed or were not published in the last 7 days, the last one first, without those of a change whose last repair ended well. `unknown` names the repositories whose open pull requests were not read. */
          unlisted: z
            .object({ works: cutList(id), pullRequests: cutList(z.string()).extend({ atLeast: z.literal(true).optional() }), unknown: z.string().optional() })
            .strict(),
        }),
      })
      .strict(),
  }),
  'host.status': operation({
    summary:
      'Report whether the Host is ready, the directory its code runs from, the rows its Profile mounted, how many Works it holds, and the state of its Schedules.',
    read: true,
    params: z.object({}).strict(),
    result: z
      .object({
        ready: z.boolean(),
        root: z.string(),
        pid: z.number().int().positive(),
        rows: z.array(rowView),
        slots: z.number().int().min(1),
        unconfirmed: z.array(z.string()),
        schedules: z.array(scheduleView),
        settings: z
          .object({ pendingRestart: z.array(z.string()), reason: z.string().optional() })
          .strict()
          .optional(),
        works: z.object({ total: count, running: count }).strict(),
      })
      .strict(),
  }),
  'project.list': operation({
    summary:
      'List the Projects of this Host by name, each with its description where it has one, whether it is a workspace (a repository the operator registered, which Works may read and change), and its research topics. Call it before you ask for research: use the Project and the topic that fit, and add one with project.add or topic.add only when none does. ' +
      'A topic has a title where one is known, whether a report stands in its file under learning, how many research results succeeded and the day, in UTC, on which the last did; unknown says what could not be read. Research without a topic is not counted. ' +
      'The topics with the latest results come first: 20 of each Project, or 200 with project, and omitted counts the rest. It gives 20 Projects unless limit says otherwise; when there are more, the answer has next: pass it as after for the ones that follow.',
    read: true,
    params: z
      .object({
        project: id.optional().describe('Only this Project, with up to 200 of its topics.'),
        after: id.optional().describe('The next of the answer before: list the Projects that follow it.'),
        limit: z.number().int().min(1).max(100).default(20).describe('The most Projects to give.'),
      })
      .strict(),
    result: z
      .object({
        projects: z.array(
          z
            .object({
              name: z.string(),
              description: z.string().optional(),
              workspace: z.boolean(),
              /** `last` is absent without a result. `unknown`, of a topic as of a Project, says what of it could not be read. */
              topics: cutList(
                z
                  .object({
                    topic: z.string(),
                    title: z.string().optional(),
                    report: z.enum(['yes', 'no', 'unknown']),
                    results: count,
                    last: z.iso.date().optional(),
                    unknown: z.string().optional(),
                  })
                  .strict(),
              ),
              unknown: z.string().optional(),
            })
            .strict(),
        ),
        /** Set when there are more Projects: what to pass as `after`. */
        next: id.optional(),
        /** What keeps the list from being whole, such as a directory that could not be read. */
        unknown: z.string().optional(),
      })
      .strict(),
  }),
  'project.add': operation({
    summary:
      'Add a Project for research: a name and a description, with an empty work list, known at once without a restart of the Host. Call project.list first and add one only when none there fits. A Project that is there already, also in other letter case, is refused and stays as it is. ' +
      'This registers no repository and no Check: a Project with a repository is registered by the operator, in the settings of the Host.',
    read: false,
    params: z
      .object({
        project: projectName.max(100).describe('The name of the new Project, which is also its directory in the Host home.'),
        description: oneLine.max(500).describe('What the Project is for, on one line, so that another session can tell whether it fits.'),
      })
      .strict(),
    result: z.object({ project: z.string(), description: z.string() }).strict(),
  }),
  'topic.add': operation({
    summary:
      'Add a research topic to a Project: a slug and a title, known at once and without a report. Call project.list first and add one only when no topic there fits. A topic that has a file already is refused, and the file stays as it is. This asks no question and submits no Work.',
    read: false,
    params: z
      .object({
        project,
        topic: slug.max(100).describe('A lower-case slug, new in the Project. It never changes.'),
        title: oneLine.max(200).describe('What the topic is about, on one line.'),
      })
      .strict(),
    result: z.object({ project: z.string(), topic: z.string(), title: z.string() }).strict(),
  }),
  'todo.list': operation({
    summary:
      'List the work of one Project, its TODO.yml, whole and in the order of the file: each item with the state and because that status gives, byHand when that state rests on words written in the list (waiting, doing or done), found with the day when System found it by itself, doneAt when it was done, its Works newest first (ID, Workflow, status, and what each repairs or reviews) and its pull requests with their state. work.show then gives the steps of a Work. ' +
      'A page covers 50 items of the file unless limit says otherwise; when there are more, the answer has next: pass it as after for the ones that follow. Items done more than 7 days ago are left out unless earlier is true, and doneEarlier counts those left out of this page (foundEarlier those of them with found), so a page can hold fewer items than limit, or none, and still have next. ' +
      'Texts are cut and emails taken out as in status. The git host is asked once for every 100 pull requests of the page, and of what its items wait for, in each repository, for at most 10 seconds each; nothing is stored.',
    read: true,
    params: z
      .object({
        project,
        after: id.optional().describe('The next of the answer before: list the items that follow it.'),
        limit: z.number().int().min(1).max(200).default(50).describe('The most items of one page.'),
        earlier: z.boolean().default(false).describe('true also gives the items done more than 7 days ago.'),
      })
      .strict(),
    /** `none` without a TODO.yml, `unknown` with what is wrong with it; in both there are no `items`. */
    result: z
      .object({
        project: z.string(),
        items: z
          .array(
            z
              .object({
                id,
                title: z.string(),
                when: z.string(),
                state: todoState,
                because: z.string(),
                released: z.enum(['yes', 'no', 'unknown']).optional(),
                byHand: z.enum(['waiting', 'doing', 'done']).optional(),
                /** The day System found it by itself, as the list has it. */
                found: todoFields.found,
                /** When a done item was done: the time of its last merge or of the end of its last Work, or the day in the list; packages/api/README.md says which. */
                doneAt: z.string().optional(),
                /** Newest first. `repairs` is the first Work of the change, `reviews` the Work that is read. A result that is still being published is `running`, as in `status`. */
                works: z.array(z.object({ id, workflow: z.string(), status: workStatus, repairs: id.optional(), reviews: id.optional() }).strict()),
                /** `state`, or `unknown` with why it could not be read. Without `repository` the Project publishes to none that is known. */
                pulls: z.array(
                  z
                    .object({
                      repository: z.string().optional(),
                      number: count,
                      state: z.enum(['open', 'closed', 'merged']).optional(),
                      unknown: z.string().optional(),
                    })
                    .strict(),
                ),
              })
              .strict(),
          )
          .optional(),
        next: id.optional(),
        doneEarlier: count.optional(),
        /** How many of `doneEarlier` have `found`; absent for none. */
        foundEarlier: count.optional(),
        none: z.literal(true).optional(),
        unknown: z.string().optional(),
      })
      .strict(),
  }),
  'todo.add': operation({
    summary:
      'Add one item to the work list of a Project, its TODO.yml, in the order of priority: before or after another item, or by default after the last item with the same when, else at the end. ' +
      'It answers with the item, the state that follows from its Works and pull requests, and the path of the file. A state is never given: to have a Work move the item, submit it with the key <id>/<n>. This submits no Work and commits nothing.',
    read: false,
    params: z
      .object({
        project,
        id: todoFields.id.describe('A lower-case slug, new in the list. It never changes.'),
        title: todoFields.title.describe('What the work is, on one line.'),
        when: todoFields.when.describe('A slug of your choice, such as now or before-12-30.'),
        ...todoParams,
        ...place(''),
      })
      .strict()
      .refine(onePlace, twoPlaces)
      .refine(notForItself, { path: ['until'], error: waitsForItself.error }),
    result: todoResult,
  }),
  'todo.change': operation({
    summary:
      'Change one item of the work list of a Project, its TODO.yml: set the fields given, with an empty value to remove an optional one; move it with before or after; or delete it with remove. A comment directly above an item, or directly under it and farther in, goes with it; everything else in the file stays as it is. ' +
      'It answers with the item, the state that follows from its Works and pull requests, and the path of the file. A state is never given: set done only where nothing else closes the item. This stops no Work and commits nothing.',
    read: false,
    params: z
      .object({
        project,
        id: todoFields.id.describe('The id of the item, which cannot be changed.'),
        title: todoFields.title.optional().describe('What the work is, on one line.'),
        when: todoFields.when.optional().describe('A slug of your choice. Changing it does not move the item.'),
        ...todoParams,
        done: z
          .union([z.iso.date(), z.literal('')])
          .optional()
          .describe('The date, such as 2026-12-23, only where nothing else closes the item; empty for none.'),
        ...place(' This moves it.'),
        remove: z.boolean().optional().describe('true deletes the item; give nothing else with it.'),
      })
      .strict()
      .refine(onePlace, twoPlaces)
      .refine(notForItself, { path: ['until'], error: waitsForItself.error })
      .refine(({ project: _project, id: _id, remove, ...rest }) => !remove || Object.values(rest).every((value) => value === undefined), {
        path: ['remove'],
        error: 'an item that is removed takes no other field and no place',
      }),
    result: todoResult,
  }),
  'work.submit': operation({
    summary:
      'Admit one Work: Workers produce a repository change with development, or text Artifacts with brainstorm; investigate answers from repository files at a pinned commit; research asks Accounts, by default two or more and preferably of different providers, for web reports and synthesizes the checked reports; attest checks a report written elsewhere against its sources; sort merges the research results in its Task and says which findings are new, reading no repository; engineering says whether a running system keeps the limits of a case in the repository. ' +
      'The same key returns the Work already admitted instead of a second one; without a key, the same request does so only while the commit it pins has not moved. ' +
      'Before a research call project.list: a new one is refused without a project.',
    read: false,
    params: z
      .object({
        repository: z.string().min(1).optional().describe('Absolute path of a repository the operator approved in the Host Profile.'),
        task: z.record(z.string(), z.unknown()).describe('Task fields declared by the Workflow.'),
        workflow: z
          .enum(['development', 'brainstorm', 'review', 'diff-review', 'investigate', 'research', 'attest', 'sort', 'engineering'])
          .default('development')
          .describe(
            'The Workflow: development changes a repository; brainstorm produces proposals and a synthesis; review reads the pull request of a Work; diff-review has Workers without a checkout, such as those of a website, read the Task and the diff of the open pull request of a Work in a public repository: its Task is title and reviews (the Work ID), it needs an Account whose capabilities name review.diff, one reading for each provider, and its findings stand in the comment on the pull request and do not count for the merge; investigate answers from repository files at a pinned commit; research asks Accounts, by default two or more and preferably of different providers, for web reports and synthesizes the checked reports; attest ties the claims of a report written elsewhere to passages of its sources and checks them; sort merges research results given in the Task into findings and says which are new, reading no repository, and its Task can go to outside websites; engineering runs the measure and faults commands of a case at a pinned commit, named by its ID (cases/<id>.yml) or by the path of its file (<directories>/cases/<id>.yml), and gives each limit as met, broken or not measured.',
          ),
        project: z
          .string()
          .min(1)
          .optional()
          .describe(
            'The Project the Work is for: the Work is listed under it (work.list shows it, research.list filters by it), and a prose Work uses its Memory, except diff-review. It is the name of an approved workspace or, but for a review or diff-review, of a directory under projects/ in the Host home, which needs no entry in the settings and no restart. A new research needs it: call project.list first and use a Project that fits; add one with project.add only when none does. A research Task with `round` needs a workspace that names a pull request destination: the Host posts the result there. Omit with repository.',
          ),
        topic: slug
          .max(100)
          .optional()
          .describe(
            'The topic of the Project that a research belongs to: a lower-case slug, only for research and only with project. project.list shows those there are: use one that fits. It is part of the request, and goes before a topic that the key names.',
          ),
        ref: z
          .string()
          .min(1)
          .optional()
          .describe(
            'The commit, branch or tag the Task starts from, default HEAD for development, investigate and engineering. It is pinned to a commit at admission.',
          ),
        tier: tier
          .optional()
          .describe(
            'How strong a model the Worker uses: economy, standard or frontier. Without one, a development Work gets frontier, or with repairs the tier of the change it repairs, where a Worker offers that; any other Work runs the standard model of the Account.',
          ),
        reports: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe(
            'How many reports a research asks for, each of another Account, preferably of different providers: at least 1. Without a number, one for each provider of a regular Account (stand-by ones are counted only when those are fewer than 2), and at least 2. A busy Account of an unused provider is waited for only while fewer than 2 providers have a report running or done.',
          ),
        replay: slug
          .optional()
          .describe(
            'Run the Task again as a replay with this label: a Work of its own that is never published and is counted apart by label in the report. The same Task on the same commit with the same label is that Work again.',
          ),
        key: z
          .string()
          .min(1)
          .optional()
          .describe(
            'An idempotency key. Without one, the request and the commit it pins make the key, so the same request finds the same Work only while that commit has not moved; pass a new key to run the same Task again.',
          ),
      })
      .strict(),
    result: receipt,
  }),
  'work.show': operation({
    summary: 'Reopen a Work by ID: its status, what it waits for, its Attempts, the candidate or text result, the Check Verdict and its Artifacts.',
    read: true,
    params: z.object({ work: id.describe('The Work ID from the receipt.') }).strict(),
    result: workView,
  }),
  'work.wait': operation({
    summary:
      'Wait up to 20 seconds for a Work to end; returns only its ID, status and optional reason. If running, call again. A development Work that opens a pull request publishes, reviews and repairs its change before it ends; any other Work is published after its end, which this does not wait for. The CLI repeats until --limit seconds (default 3600), exiting 0 for succeeded, 4 for failed, 5 for still running, 6 for cancelled.',
    read: true,
    params: z
      .object({
        work: id.describe('The Work ID from the receipt.'),
        limit: z
          .number()
          .positive()
          .max(MAX_WAIT_SECONDS, { error: (issue) => `the limit ${issue.input} s is over the bound of ${MAX_WAIT_SECONDS} s` })
          .default(3600)
          .describe(`Limit in seconds, at most ${MAX_WAIT_SECONDS}: the CLI waits this long overall; one Host or MCP call waits at most 20 seconds.`),
      })
      .strict(),
    result: z.object({ id, status: workStatus, reason: z.string().optional() }).strict(),
    cliWait: { limit: 'limit', pending: 'running', exitStatuses: { succeeded: 0, failed: 4, running: 5, cancelled: 6 } },
  }),
  'work.cancel': operation({
    summary:
      'End a Work that is no longer wanted. One that runs nothing ends cancelled at once; a running Attempt or Check is asked to stop, and the Work ends cancelled once it has: the answer then says running, and work.wait tells the end. Nothing already made is deleted: a branch, a pull request and a kept change stay. Repairs and reviews that are Works of their own go on. A Work that has ended is refused. To start the same Task again, submit it with a new key.',
    read: false,
    params: z.object({ work: id.describe('The Work ID to cancel.') }).strict(),
    result: z.object({ id, status: workStatus, reason: z.string().optional(), waiting: z.string().optional() }).strict(),
  }),
  'work.publish': operation({
    summary:
      'Try publishing a finished Work again: a passed candidate to its recorded pull request destination, a review or the result of a research round as a comment on its pull request, each safely finding what is already there first.',
    read: false,
    params: z.object({ work: id.describe('The Work ID to publish.') }).strict(),
    result: workView,
  }),
  'work.list': operation({
    summary:
      'List the Works the Host holds, newest first, each with the title of its Task, its Workflow and its Project. It gives 50 at a time unless limit says otherwise; when there are more, the answer has next: pass it as after for the ones that follow.',
    read: true,
    params: z
      .object({
        after: id.optional().describe('The next of the answer before: list the Works that follow it.'),
        limit: z.number().int().min(1).max(200).default(50).describe('The most Works to give.'),
      })
      .strict(),
    result: z
      .object({
        works: z.array(
          z
            .object({
              id,
              status: workStatus,
              title: z.string().optional(),
              workflow: z.string().optional(),
              project: z.string().optional(),
              repository: z.string().optional(),
              reviews: z.object({ number: count, url: z.string() }).strict().optional(),
              admittedAt: z.string(),
              reason: z.string().optional(),
            })
            .strict(),
        ),
        /** Set when there are more Works: what to pass as `after`. */
        next: id.optional(),
      })
      .strict(),
  }),
  'research.list': operation({
    summary:
      'List the results of research Works and of the brainstorm Works that a Schedule asked for, newest first, by Project, topic, time, status or words, each with its outcome (whether a change is needed), its conclusion, how many of the points asked for were found and which are missing, and how many findings and checked quotations it has. A result of research up to version 10 has evidence (found, partly found or not found) in place of the outcome and the points; one of a scheduled brainstorm has neither outcome nor points. A note says that a result gives no finding or could not be read. Replays are left out. It gives 20 at a time unless limit says otherwise; when there are more, the answer has next: pass it as after, with the same filters, for the ones that follow.',
    read: true,
    params: z
      .object({
        project: projectName.optional().describe('Only the results of this Project.'),
        topic: id.optional().describe('Only the results of this topic, as the list names it: the one given with the Work, or its Schedule or Topic.'),
        status: workStatus.optional().describe('Only Works with this status; without it running, failed and cancelled ones are listed too.'),
        handled: z
          .enum(['yes', 'no', 'overdue'])
          .optional()
          .describe(
            'yes: only results marked as handled. no: only those that succeeded and are not marked. overdue: of these, the ones that have waited too long.',
          ),
        since: time
          .optional()
          .describe(
            'Include Works admitted at or after this time: a date alone (2026-12-01) is the start of that day in UTC; a time ends with Z or an offset (2026-12-01T08:30:00+07:00).',
          ),
        until: time.optional().describe('Include Works admitted before this time, written as since is.'),
        text: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe(
            'Only results whose title or final text holds these words, whatever their case and whether their accents are composed or decomposed in Unicode, and those whose final text cannot be read, with a note.',
          ),
        after: id.optional().describe('The next of the answer before: list the results that follow it.'),
        limit: z.number().int().min(1).max(100).default(20).describe('The most results to give.'),
      })
      .strict(),
    result: z
      .object({
        /** `conclusion` is cut to 400 characters here, and so are the missing points together. */
        results: z.array(z.object({ ...researchFields, findings: count, citations: z.object({ found: count, total: count }).strict() }).strict()),
        /** Set when there are more results: what to pass as `after`. */
        next: id.optional(),
      })
      .strict(),
  }),
  'research.show': operation({
    summary:
      'See one research result field by field: the question and what it decides, the outcome (whether a change is needed), the conclusion, how many of the points asked for were found and which are missing, the findings, and every quotation with its source and whether the citation check found it there. A result of research up to version 10 has evidence (found, partly found or not found) in place of the outcome and the points; one of a scheduled brainstorm has neither outcome nor points. A note says that a result gives no finding or could not be read. The findings are proposals of a Worker, not facts.',
    read: true,
    params: z.object({ work: id.describe('The Work ID, as research.list gives it.') }).strict(),
    result: z
      .object({
        ...researchFields,
        question: z.object({ goal: z.string().optional(), decides: z.string().optional(), evidence: z.string().optional() }).strict(),
        /** What the synthesis says beside `evidence`, mostly what is missing. */
        missing: z.string().optional(),
        findings: z.array(z.string()),
        /** One for each passage. `reason` says why a page was `not opened`; `unchecked` is a passage no check speaks of. */
        citations: z.array(
          z
            .object({
              quote: z.string(),
              source: z.string().optional(),
              state: z.enum(['found', 'not found', 'not opened', 'unchecked']),
              reason: z.string().optional(),
            })
            .strict(),
        ),
        /** The Artifacts of the Task and of the whole final text. */
        task: id,
        result: id.optional(),
      })
      .strict(),
  }),
  'research.change': operation({
    summary:
      'Mark research results as handled, once what they say was read and used or set aside. The mark says where it went; the time a website report is kept starts at it. A later mark, also the one research.record makes for handled, replaces it and its note.',
    read: false,
    params: z
      .object({
        works: z.array(id).min(1).describe('The Work IDs, as research.list gives them. On the command line, with commas between them.'),
        handled: z
          .enum([...handledTo.options, 'no'])
          .describe(
            'findings: its findings are in the list of the Topic. repository: a change to a repository came of it. dropped: nothing in it is of use. no: take the mark away.',
          ),
        note: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe(
            'One line on what was done with it: the link of what came of it, a page or a pull request, so that another session finds it with research.list or research.show, and what a person corrected or added there that the stored result does not hold.',
          ),
      })
      .strict(),
    result: z.object({ changed: z.array(id) }).strict(),
  }),
  'research.findings': operation({
    summary:
      'List the findings that the results of research were sorted into, by Topic and number, each with its state and reason, the passage it is about, the smallest change and the results that named it. A finding is a proposal, not a fact.',
    read: true,
    params: z
      .object({
        project: projectName.describe('The Project the findings are about.'),
        topic: slug.optional().describe('Only the findings of this Topic.'),
        state: researchFinding.shape.state.optional().describe('Only findings in this state.'),
        text: z.string().trim().min(1).optional().describe('Only findings that hold these words in any field, whatever their case.'),
        after: findingId.optional().describe('The next of the answer before: list the findings that follow it.'),
        limit: z.number().int().min(1).max(100).default(50).describe('The most findings to give.'),
      })
      .strict(),
    result: z.object({ findings: z.array(researchFinding), next: findingId.optional() }).strict(),
  }),
  'research.insights': operation({
    summary:
      'List the insights of a Project: each one claim that several findings support together, with its one next step, by rank and then by number. Without state it lists those that are not done or closed.',
    read: true,
    params: z
      .object({
        project: projectName.describe('The Project the insights are about.'),
        state: z.enum(['open', 'doing', 'done', 'closed', 'all']).default('open').describe('open: not done and not closed.'),
      })
      .strict(),
    result: z.object({ insights: z.array(researchInsight) }).strict(),
  }),
  'research.record': operation({
    summary:
      'Write findings and insights of a Project. An entry with a known id changes only the fields it gives, and null takes an optional one away. One with a new id must be whole; a finding without an id gives its topic instead and gets the next number, an insight without one gets the next too. Every entry is checked before one is written, and all are written or none.',
    read: false,
    params: z
      .object({
        project: projectName.describe('The Project the entries are about.'),
        entries: z
          .object({
            findings: z.array(entryOf(researchFinding)).max(200).optional(),
            insights: z.array(entryOf(researchInsight)).max(200).optional(),
            handled: z.array(id).max(200).optional(),
          })
          .strict()
          .describe(
            'The findings and insights to write, and in handled the Work IDs of the results they were sorted from, marked as research.change does with findings.',
          ),
      })
      .strict(),
    /** The IDs, in the order the entries were given. */
    result: z.object({ findings: z.array(findingId), insights: z.array(z.string()) }).strict(),
  }),
  'research.cleanable': operation({
    summary:
      'Say what research.clean would remove now, by rule, and remove nothing. Only raw text is ever named: the logs and prompts of Attempts, and the separate reports of websites once their result was handled. Works that run or have an open pull request are left out.',
    read: true,
    params: z.object({}).strict(),
    result: cleaning,
  }),
  'research.clean': operation({
    summary:
      'Remove the raw text that research.cleanable names. Without delete it removes nothing and gives the same answer. The removal cannot be undone, and is refused until the settings of the Host allow it. Tasks, final results with their quotations, findings, reviews, Check outputs and Work records are never removed.',
    read: false,
    params: z
      .object({
        delete: z.boolean().default(false).describe('true to remove for good what the answer names; only when the operator asked for it.'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(5000)
          .default(1000)
          .describe(
            'The most Artifacts to remove in one call, beside those that an earlier removal left unfinished. A call also stops after about 15 seconds: call again while the answer has left.',
          ),
      })
      .strict(),
    result: cleaning,
  }),
  'evolution.start': operation({
    summary:
      'Start the run that carries one finding through its check and its change, which has its own review and repairs, up to a draft pull request that waits for the operator. The same finding with the same Task finds its run. ' +
      'Refused while the operator has the row evolution off, and while three runs are open. It merges nothing.',
    read: false,
    params: z
      .object({
        project,
        finding: findingId.describe('The ID of the finding, <topic>/F<number>.'),
        task: z.record(z.string(), z.unknown()).describe('The Task of the check: the fields of the Workflow investigate.'),
        proposedBy: workId.optional().describe('The Work that proposed the finding: a check by the same provider is then asked again.'),
      })
      .strict(),
    result: z.object({ run: id, duplicate: z.boolean() }).strict(),
  }),
  'evolution.list': operation({
    summary:
      'List the runs of findings, newest first: of each its state, the reason, the pull request, and every step with its Work. A run that is ready waits for the operator. next, sent as after, gives those that follow.',
    read: true,
    params: z
      .object({
        run: id.optional().describe('Only this run.'),
        after: id.optional().describe('The run after which the page starts.'),
        limit: z.number().int().min(1).max(100).default(20).describe('The most runs to return, at most 100.'),
      })
      .strict(),
    result: z
      .object({
        /** Whether the operator has the row on. While it is off, no run goes on. */
        on: z.boolean(),
        runs: z.array(
          z
            .object({
              run: id,
              finding: z.string(),
              project: z.string(),
              proposedBy: id.optional(),
              state: z.enum(['running', 'waiting', 'ready', 'merged', 'closed', 'stopped']),
              /** Why it waits or how it ended. */
              reason: z.string().optional(),
              began: z.string(),
              ended: z.string().optional(),
              pullRequest: z.string().optional(),
              steps: z.array(z.object({ step: z.string(), work: id, status: workStatus }).strict()),
            })
            .strict(),
        ),
        next: id.optional(),
      })
      .strict(),
  }),
  'work.report': operation({
    summary:
      'Report what the Works of a period cost, how many of their pull requests were merged without a repair, how many acceptance criteria the first Works reported met (the statement of the Workers themselves, which moves only with Works that failed on a criterion and with criteria left to the Check), how long a Task took to reach its merge, why Works failed, what the Works of each Workflow took, what each Project ran, has waiting and used, and which due times of each Schedule were missed or skipped, and what each Account had used of each week that ended in the period and lost at its reset; replays are counted apart, by label. ' +
      'Computed when asked from the Work records, the git host and the quota readings the Host keeps for 90 days; the report itself is not stored. A Work is in the period by its admission time; a pull request is in it by the Work that opened it and holds every repair that names that Work, whenever admitted.',
    read: true,
    params: z
      .object({
        since: time
          .optional()
          .describe(
            'Include Works admitted at or after this time: a date alone (2026-12-01) is the start of that day in UTC; a time ends with Z or an offset (2026-12-01T08:30:00+07:00).',
          ),
        until: time
          .optional()
          .describe(
            'Include Works admitted before this time: a date alone (2026-12-01) is the start of that day in UTC; a time ends with Z or an offset (2026-12-01T08:30:00+07:00).',
          ),
      })
      .strict(),
    result: z
      .object({
        schedules: z.array(
          z
            .object({
              name: z.string(),
              questionsEnded: count,
              firstFailures: count,
              unanswered: count,
              cancelled: count.optional(),
              pendingQuestions: count,
              failedPendingQuestions: count,
              retries: count,
              running: count,
              duration: z.object({ count, medianMs: z.number().optional(), p95Ms: z.number().optional(), longestMs: z.number().optional() }).strict(),
              /** The failed Works of the Schedule in the period, retries included, counted by the classes of `failures`; absent from a Host that does not report them. */
              failures: z.record(z.string(), count).optional(),
              /** Those of class `other`, counted by the ID of the failed step that ended the Work, or `(no failed step)`; absent from a Host that does not report them. */
              otherSteps: z.record(z.string(), count).optional(),
            })
            .strict(),
        ),
        /**
         * What became of the due times of the period, one entry for each Schedule the Host has or had, and one named
         * `(removed Schedules)` when their state files cannot be listed. `due` and `unreported` are absent
         * when they cannot be told, and `unknown` says why. A gap covers every due time from `since` through `until`.
         */
        dueTimes: z
          .array(
            z
              .object({
                name: z.string(),
                due: count.optional(),
                /** Due times with neither a Work nor a gap, and the first twenty of them. */
                unreported: count.optional(),
                unreportedAt: z.array(z.string()).optional(),
                unknown: z.string().optional(),
                gaps: z.array(
                  z
                    .object({
                      kind: z.enum(['missed', 'overrun', 'refused', 'uncertain', 'calendar', 'delayed', 'idle', 'dropped']),
                      since: z.iso.datetime(),
                      until: z.iso.datetime(),
                      count: z.number().int().positive().optional(),
                      work: id.optional(),
                      message: z.string(),
                    })
                    .strict(),
                ),
                /** Older gaps of the period that are left out of `gaps`. */
                gapsOmitted: count.optional(),
              })
              .strict(),
          )
          .optional(),
        scheduleDuration: z.object({ count, medianMs: z.number().optional(), p95Ms: z.number().optional(), longestMs: z.number().optional() }).strict(),
        works: z
          .object({
            total: count,
            byWorkflow: z.record(z.string(), count),
            byStatus: z.object({ succeeded: count, failed: count, cancelled: count.optional(), running: count }).strict(),
          })
          .strict(),
        pullRequests: z
          .object({
            recorded: count,
            open: count,
            merged: count,
            closed: count,
            mergedWithoutRepair: count,
            /** Of the merged ones that were repaired, those whose every repair ran inside the Work that opened them. */
            mergedRepairedInside: count.optional(),
            repairWorks: count,
            repairsPerPullRequest: z.number().nonnegative(),
            /** Pull requests whose state the git host could not give, with the Work that opened each and why. They are in no count of a state. A long list is cut, and the reason of its last entry ends with how many are left out. */
            unknown: z.array(z.object({ work: id, url: z.string().optional(), reason: z.string() }).strict()),
          })
          .strict(),
        acceptedOutcomes: z
          .object({
            count,
            inputTokens: count,
            outputTokens: count,
            costUsd: z.number().nonnegative(),
            durationMs: count,
            attempts: count,
            attemptsWithoutUsage: count,
            attemptsWithoutCost: count,
          })
          .strict(),
        criteria: z.object({ declared: count, met: count, worksWithoutReport: count }).strict(),
        timeToMerge: z.object({ count, medianMs: z.number().optional(), longestMs: z.number().optional() }).strict(),
        failures: z.array(z.object({ class: failureClass, works: z.array(id), reason: z.string().optional() }).strict()),
        /** Each Worker that made an Attempt in a Work of the period, by its ref: Attempts by how they ended, the times it was unavailable by kind, and the median duration of those that report one. */
        workers: z.array(
          z
            .object({
              worker: z.string(),
              attempts: count,
              byStatus: z.record(z.string(), count),
              unavailable: z.record(z.string(), count),
              medianDurationMs: z.number().nonnegative().optional(),
            })
            .strict(),
        ),
        /** One entry for each Workflow with Works in the period, by its ID; absent from a Host that does not report them. */
        workflows: z.array(workflowSpent).optional(),
        /** One entry for each Project with Works in the period, `project` null for the Works that name none; absent from a Host that does not report them. */
        projects: z
          .array(z.object({ project: z.string().nullable(), direct: projectWorks, scheduled: projectWorks, providers: z.array(providerSpent) }).strict())
          .optional(),
        /**
         * One entry for each Account and each week (`seven_day`) that ended in the period, from the kept quota readings,
         * and one with only `unknown` for an Account of which no week is known. `percentUsed` and `observedAt` are of the
         * last reading before the reset, and `lost` is what was left then, in points. `unknown` stands in place of `lost`
         * and says why. A week reset early has no `lost`, and `resetEarlyBy` is the
         * time that the reading which showed it counts from: its date or an estimate, which can lie before it was taken.
         * Absent from a Host that does not report them.
         */
        weeks: z
          .array(
            z
              .object({
                account: z.string(),
                resetsAt: z.string().optional(),
                percentUsed: z.number().optional(),
                observedAt: z.string().optional(),
                lost: z.number().optional(),
                resetEarlyBy: z.string().optional(),
                unknown: z.string().optional(),
              })
              .strict(),
          )
          .optional(),
        /** Replays of the period, one entry for each label; they are in none of the figures above. */
        replays: z.array(
          z
            .object({
              label: slug,
              works: count,
              byStatus: z.object({ succeeded: count, failed: count, cancelled: count.optional(), running: count }).strict(),
              failed: z.array(id),
              criteria: z.object({ declared: count, met: count, worksWithoutReport: count }).strict(),
              checksPassed: count,
              cost: z
                .object({
                  count,
                  inputTokens: count,
                  outputTokens: count,
                  costUsd: z.number().nonnegative(),
                  durationMs: count,
                  attempts: count,
                  attemptsWithoutUsage: count,
                  attemptsWithoutCost: count,
                })
                .strict(),
            })
            .strict(),
        ),
      })
      .strict(),
  }),
  'worker.list': operation({
    summary:
      'List the Workers ready on this Host, each with what it can do, its state (headroom, blind, over the quota ceiling, signed out, resting after an overloaded answer, or paused because its provider blocked another Account), the last quota reading and, when over, resting or signed out, until when if that is known.',
    read: true,
    params: z.object({}).strict(),
    result: z
      .object({
        workers: z.array(
          z
            .object({
              ref: z.string(),
              runtime: z.string(),
              capabilities: z.array(z.string()),
              standby: z.array(z.string()).optional().describe('Capabilities it offers only as a stand-by, when no regular Worker is left.'),
              state: workerState,
              quota: quota.optional(),
              quotaCeilingPercent: z
                .number()
                .optional()
                .describe(
                  'The ceiling in force, in percent used: its own, else that of the `work` row. Absent for a Worker with no reading that cannot be asked for one.',
                ),
              until: z.string().optional(),
            })
            .strict(),
        ),
      })
      .strict(),
  }),
  'account.list': operation({
    summary:
      'List the website Accounts of this Host, each with the email the operator declared, the email the website says its credential is signed in as, whether it is signed in, and warnings: two Accounts on one login, a login other than the declared one, or a sign-in to renew and the email to use. ' +
      'Each website that can say is asked now, without a turn; nothing is stored.',
    read: true,
    params: z.object({}).strict(),
    result: z
      .object({
        accounts: z.array(
          z
            .object({
              ref: z.string(),
              provider: z.string(),
              /** `unknown`: the website cannot say, or did not answer. */
              state: z.enum(['signed-in', 'signed-out', 'unknown']),
              email: z.string().optional(),
              /** As the website writes it, which may be masked. */
              reportedEmail: z.string().optional(),
              warnings: z.array(z.string()),
            })
            .strict(),
        ),
      })
      .strict(),
  }),
  'artifact.read': operation({
    summary: 'Read an Artifact as text, such as a Task, a Worker log or the output of the Check. A long one is read in parts with offset.',
    read: true,
    params: z
      .object({
        artifact: id.describe('The Artifact ID, as a Work names it.'),
        offset: count.default(0).describe('The byte to start from.'),
        maxBytes: z.number().int().min(1).max(262144).default(65536).describe('The most bytes to return, or one whole character where that is longer.'),
      })
      .strict(),
    result: z
      .object({
        id,
        kind: z.string(),
        bytes: count,
        offset: count,
        text: z.string(),
        more: z.boolean(),
        next: count.optional().describe('The offset of the next part, when there is more.'),
      })
      .strict(),
  }),
} as const

export type OperationName = keyof typeof operations
export type Params<N extends OperationName> = z.output<(typeof operations)[N]['params']>
/** What a client sends: fields with a default may be left out. */
export type Input<N extends OperationName> = z.input<(typeof operations)[N]['params']>
export type Result<N extends OperationName> = z.output<(typeof operations)[N]['result']>
export const operationNames = Object.keys(operations) as OperationName[]
/** What a session on another device may ask to read: what changes nothing, less `account.list`, which shows the emails of Accounts. */
export const readOnlyOperations: readonly OperationName[] = operationNames.filter((name) => operations[name].read && name !== 'account.list')
/** What a machine the settings name may ask: the Host refuses it anything else. */
export const machineOperations: readonly OperationName[] = [...readOnlyOperations, 'work.submit', 'todo.add', 'todo.change', 'project.add', 'topic.add']

/** Why an operation was not carried out. `not_connected` and `not_answering` are raised by the client's side of a transport. */
export type ErrorCode = 'invalid_params' | 'unknown_operation' | 'not_found' | 'refused' | 'internal' | 'not_connected' | 'not_answering'

export class ApiError extends Error {
  readonly code: ErrorCode
  constructor(code: ErrorCode, message: string) {
    super(message)
    this.name = 'ApiError'
    this.code = code
  }
}

/**
 * A failed operation as both client routes give it: its code, and one line that starts with it. `not_connected` is
 * written in words, `not connected`.
 */
export function errorLine(error: unknown): { code: ErrorCode; line: string } {
  const code = error instanceof ApiError ? error.code : 'internal'
  const message = (error instanceof Error ? error.message : String(error)).replace(/\s*\n\s*/g, ' ').trim()
  if (code !== 'not_connected') return { code, line: `${code}: ${message}` }
  return { code, line: message.startsWith('not connected') ? message : `not connected: ${message}` }
}

/** Every Work of a Host, newest first: the pages of `work.list` followed to the end. */
export async function everyWork(list: (params: Input<'work.list'>) => Promise<Result<'work.list'>>): Promise<Result<'work.list'>['works']> {
  const works: Result<'work.list'>['works'] = []
  let after: string | undefined
  do {
    const page = await list({ limit: 200, ...(after === undefined ? {} : { after }) })
    works.push(...page.works)
    after = page.next
  } while (after !== undefined)
  return works
}

/** What a Host supplies: one function per operation. */
export type Handlers = { [N in OperationName]: (params: Params<N>, signal?: AbortSignal) => Promise<Result<N>> | Result<N> }

/**
 * Carry out one operation by name: the parameters are checked against the contract before the handler sees them, and the
 * result is checked before the caller does.
 */
export async function perform(handlers: Handlers, name: string, params: unknown, signal?: AbortSignal): Promise<unknown> {
  if (!Object.hasOwn(operations, name)) throw new ApiError('unknown_operation', `unknown operation ${name}; the operations are ${operationNames.join(', ')}`)
  const definition = operations[name as OperationName] as Operation
  const parsed = definition.params.safeParse(params ?? {})
  if (!parsed.success) throw new ApiError('invalid_params', `invalid parameters for ${name}: ${z.prettifyError(parsed.error)}`)
  const result = await (handlers[name as OperationName] as (params: unknown, signal?: AbortSignal) => unknown)(parsed.data, signal)
  const checked = definition.result.safeParse(result)
  if (!checked.success) throw new ApiError('internal', `the Host's result for ${name} does not fit the contract: ${z.prettifyError(checked.error)}`)
  return checked.data
}
