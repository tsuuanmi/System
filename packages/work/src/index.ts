/**
 * The `work` row: provides `ctx.work`, the Work Controller with its ledger. It admits a Work, pins what the Work is about,
 * moves it through the steps of its Workflow one move at a time, and answers what a Work is doing. Workers and the Check
 * runner are other rows; they register here and carry out one Attempt when asked.
 *
 * The records live in the storage domain `system_work`, and the quota readings of the Accounts in one of their own
 * (`readings.ts`). A Work ID is derived from the idempotency key, one key for two different requests is refused, and a
 * restart keeps a running Attempt until its port confirms it stopped.
 */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { basename, isAbsolute, join, posix, resolve as resolvePath } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import type { Context } from '@deepseek-ai/cordis'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { attemptsIn, criterionLabel, evidenceOf, leftOver, newestAttempt, partsOf, wroteWith } from '@system/api/evidence'
import {
  ApiError,
  projectName as projectNameSchema,
  pullRequestDestination,
  type Params,
  type Quota,
  type Receipt,
  type Unavailable,
  type Result,
  type Tier,
  type WorkView,
} from '@system/api'
import { canonicalJson, hashDomain, type Artifacts } from '@system/artifacts'
import { createBranch, git, GitError, resolve, snapshot, snapshotFolder, toplevel, type GitTree } from '@system/git'
import { z } from 'zod'
import { fitFigures, mustFit, usableCheck } from './fit.ts'
import { laterEvent } from './record.ts'
import { listAccounts } from './accounts.ts'
import { countingWindows, rankByHeadroom } from './headroom.ts'
import { boundedLog } from './log.ts'
import { openReadings, weeksOf } from './readings.ts'
import type { Checker, Left, Registry, Worker, WorkerRequest, WorkerResult } from './ports.ts'
import { places } from './places.ts'
import { hasNotes, projectsThere } from './projects.ts'
import { dropStaged, inHostHome, placeResult, resultNames, sweepStaged } from './results.ts'
import {
  checkSchema,
  endingStep,
  fold,
  gaveNoReview,
  hasRounds,
  inPool,
  isRepair,
  lanesOf,
  nextMove,
  nextMoves,
  providerOf,
  readsDiff,
  readySince,
  recordSchema,
  stoppedByHost,
  storedRecordSchema,
  storedReport,
  timedOutWithChange,
  toPublish,
  PUBLISH_AGAIN_MS,
  withOpen,
  type Admitted,
  type Move,
  type WorkEvent,
  type WorkRecord,
  type WorkState,
} from './record.ts'
import { expandPools, lineOf, reportsRefusal, runsUncontained, shapeOf, withRounds, workflows } from './workflows.ts'
import {
  destinationRepository,
  findPullRequest,
  findingsOf,
  newestHead,
  postSummary,
  readPullRequest,
  publishCandidate,
  publicationBody,
  publicationGuard,
  refuseLeftOut,
  Refused,
  repairHead,
  repositoryPaths,
  reviewHead,
  shownFinding,
  summaryBody,
  withoutMemory,
  type Entry,
} from './publish.ts'
import { NO_WORKER, report as buildReport, opensPullRequest, scheduleKey } from './report.ts'
import { heldPullRequests, pullRequestStates } from './pull-requests.ts'
import { sharedText } from './shared.ts'
import { taskErrors, taskCriteria, taskInstructions, reportErrors, shownStatus, unmetCriteria, type Task } from './task.ts'

export { countingWindows } from './headroom.ts'
export { destinationRepository, openPullRequests, pullRequestStates, type PullRequestState } from './publish.ts'
export { pullRequestStates as recordedPullRequestStates } from './pull-requests.ts'
export { failureClass, scheduleKey } from './report.ts'
export { hasNotes } from './projects.ts'
export type { Check, Checker, CheckRequest, CheckResult, EndedAttempt, Left, Registry, Worker, WorkerRequest, WorkerResult } from './ports.ts'

export const name = 'work'
export const inject = ['storageDomain', 'artifacts']

/** The end of the name of a snapshot of a folder, behind its Project. Nothing else in the directory is touched. */
const SNAPSHOT = /-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.git$/

/** Some 24 days: with the 20 s that the Check runner adds to the limit, still under the longest timer. */
const MAX_CHECK_SECONDS = 2_147_463

/** Whether a git pathspec, behind its magic such as `:(glob)` or `:!`, names nothing outside the folder it is asked in. */
function staysInside(pattern: string): boolean {
  const path = posix.normalize(pattern.replace(/^:(?:\([^)]*\)|[!^/]*:?)/, ''))
  return !posix.isAbsolute(path) && path !== '..' && !path.startsWith('../')
}

const configSchema = z
  .object({
    slots: z.number().int().min(1).default(1),
    checks: z.number().int().min(1).default(1),
    /** The repositories this Host may work in, each with its one Check, and the folders it may read. The operator approves one by listing it. */
    workspaces: z
      .array(
        z
          .object({
            path: z.string().refine(isAbsolute, 'a workspace path is absolute'),
            /** The Project's name: the directory of its Memory under `projects/` in the Host home. Without one, the last segment of `path`. */
            name: projectNameSchema.optional(),
            /** With these git pathspecs `path` is a folder, and its present files that match are read. No Work changes it. */
            files: z
              .array(z.string().min(1).refine(staysInside, 'files: a pattern stays in the folder, so it is relative and does not lead out with ..'))
              .min(1)
              .optional(),
            /** The folder that gets the answer of each `investigate` Work as a new file. Only this file names it. */
            results: z
              .string()
              .refine(isAbsolute, 'results: an absolute path')
              .refine((path) => !isAbsolute(path) || !inHostHome(path), 'results: a folder outside the Host home')
              .optional(),
            pullRequest: pullRequestDestination.optional(),
            // A timer of Node lasts 2^31-1 ms, and ends at once when it is asked for more. Not in `checkSchema`: a stored record stays readable.
            check: checkSchema.extend({ timeoutSeconds: checkSchema.shape.timeoutSeconds.max(MAX_CHECK_SECONDS).default(600) }).optional(),
          })
          .strict()
          .refine(({ files, check }) => files !== undefined || check !== undefined, {
            path: ['check'],
            message: 'check: required, but for a folder with files',
          })
          .refine(({ files, pullRequest }) => files === undefined || pullRequest === undefined, {
            path: ['pullRequest'],
            message: 'pullRequest: a folder with files is only read, so nothing of it is published',
          }),
      )
      .default([]),
    /** An Account whose quota is used this far (percent, in any window) takes no step until the window resets or a later reading is under it. A Worker's own `quotaCeilingPercent` comes before it. */
    quotaCeilingPercent: z.number().min(1).max(100).default(80),
  })
  .strict()
export type Config = z.input<typeof configSchema>

/**
 * When a quota probe last gave a reading, and when one first said signed out after the last probe or Attempt that succeeded.
 * `noReadingSince` is when the first probe was made that brought neither a reading nor a refusal, since the last reading of a probe or an Attempt.
 */
export interface Probed {
  readAt?: string
  signedOutAt?: string
  noReadingSince?: string
}

export interface Facts {
  /** Every Work with its events, in no order; `publishing` while a try to publish it goes on; `title` reads the Task. */
  works: { view: WorkView; events: readonly WorkEvent[]; publishing: boolean; title(): Promise<string | undefined> }[]
  /** The Workers that spend an Account, with its login and what quota probes said of it since the Host started. A Worker without a login is a program. */
  accounts: ({ ref: string; login: string } & Probed)[]
  projects: { name: string; path: string; pullRequest?: { remote: string; base: string } | undefined }[]
}

/** What binds the request of a client. */
export interface Client {
  /** The other machine it comes from, and the most Works of that machine that may run or wait at once; absent for the Host's own. */
  machine?: { name: string; works: number }
  /**
   * What the Work is for. Asked once the request has no Work yet and its Project is known, with the item of the Work that
   * it repairs or reviews; it throws the refusal. What it gives is called just before the Work is recorded.
   */
  place(project: string | undefined, inherited: string | undefined): () => Taken | undefined | Promise<Taken>
}
/** The item of the work list that a Work is recorded with. `undo` is there when the item was added for it, and takes it away again. */
export interface Taken {
  item: string
  undo?: () => Promise<void>
}

export interface WorkService extends Registry {
  /** Admit a Work, or find the one this request already admitted. Without a `client` a program of the Host asks, such as a Schedule, and `item` is not looked at. */
  submit(params: Params<'work.submit'>, client?: Client): Promise<Receipt>
  show(id: string): WorkView | undefined
  wait(id: string, seconds: number, signal?: AbortSignal): Promise<Result<'work.wait'>>
  /**
   * Ask for the end of a Work. The answer comes once the request is recorded and the running Attempts of the Work are asked
   * to stop; for a Work that runs and publishes nothing, once the Work has ended.
   */
  cancel(id: string): Promise<Result<'work.cancel'>>
  /** What `show` gives, with what is read for this answer alone: the state of the pull request, and what each review said of the criteria. */
  inspect(id: string): Promise<WorkView | undefined>
  publish(id: string): Promise<WorkView>
  /** A page of the Works, newest first, each with the title of its Task. */
  list(params: Params<'work.list'>): Promise<Result<'work.list'>>
  /** The report over the Works of a period; the git host is asked once for each repository of the recorded pull requests. */
  report(params: Params<'work.report'>): Promise<Result<'work.report'>>
  /**
   * Run a change that takes Workers out and registers others, as one step: until it ends the registered Workers are the
   * ones before it, and no step starts on one or fails for want of one. What is known of an Account is kept while its
   * `ref` keeps its login. Running Attempts go on.
   */
  replaceWorkers(change: () => Promise<void>): Promise<void>
  /**
   * Every row is mounted and the Host is about to serve: from now on the lane starts moves and asks what became of the
   * Attempts of an earlier Host. The succeeded Works with something to publish and no recorded try are published now.
   */
  rowsMounted(): void
  /** The registered Workers, in the order they registered, with what routing knows about each. */
  workers(): Result<'worker.list'>['workers']
  /** The Accounts of the registered Workers that have an email, each website asked now. */
  accounts(): Promise<Result<'account.list'>['accounts']>
  /** What the records, the Workers and the settings hold and no other method gives, for `status`. Nothing is asked. */
  facts(): Facts
  counts(): { total: number; running: number }
  capacity(): { slots: number; unconfirmed: string[] }
  /**
   * The Host was told to stop: from this turn on no move starts, and a move, an Attempt or a Check that fails ends no
   * Work, because the signal may have killed its processes too. Admissions and running Attempts go on until `stop()`.
   */
  holdMoves(): void
  /** Stop starting moves, cancel every active Attempt, and wait until all their outcomes are recorded. */
  stop(): Promise<void>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    work: WorkService
  }
}

const domainSpec = defineDomain({ name: 'system_work', version: 1, tables: { work: domainTable<string, WorkRecord>(storedRecordSchema) } })

/** The Work a key admits: the ID is derived, so a request sent again finds its Work without a second index. */
export function workIdOf(key: string): string {
  return `w-${hashDomain('system.work/v1', key).slice('sha256:'.length, 'sha256:'.length + 16)}`
}

/** A write that the ledger's storage refused: the record is as it was, so the same write can be made again. */
class WriteFailed extends Error {}
/** How long the lane waits before it makes a failed write again. */
const WRITE_RETRY_MS = 1_000
/** The longest pause between two tries of moves in a repository that fail for a reason that passes; the first is WRITE_RETRY_MS, and each next one twice as long. */
const MOVE_PAUSE_MAX_MS = 30_000

/** The most characters of a Work's reason in its row of `work.list`: a page of 200 rows stays within the reply limit. */
const ROW_REASON = 1_000
/** How long what routing learned about a Worker's quota is fresh. */
const SETTLE_INTERVAL_MS = 1_000
const QUOTA_TTL_MS = 10 * 60_000
/** How long what routing learned about a Worker over the ceiling is fresh: a provider can give quota back before the reset it announced, and asking can cost a small prompt. */
const OVER_TTL_MS = 30 * 60_000
/** How long an Account rests after a failure that names no end; each further failure in a row doubles it, up to `REST_DOUBLINGS` times. */
const REST_MS = 10 * 60_000
const REST_DOUBLINGS = 4
/** The state of a Worker that rests, by the failure it rests after. */
const REST_STATE = { overloaded: 'resting', quota: 'over', 'signed-out': 'signed-out' } as const
type AccountFailure = keyof typeof REST_STATE
const ofAccount = (unavailable: Unavailable | undefined): unavailable is AccountFailure => unavailable !== undefined && unavailable !== 'too-long'
/** The tier of a development Work submitted without one, where a Worker offers it. */
const DEVELOPMENT_TIER: Tier = 'frontier'
type Attempt = WorkView['steps'][number]['attempts'][number]
/** The Attempt that changed a pull request last, the commit it left, the login that made it and the tier its Work was recorded with. */
interface LastChange {
  attempt: string
  commit: string
  login: string | undefined
  tier: Tier | undefined
  at: number
}
interface Rest {
  state: (typeof REST_STATE)[AccountFailure]
  /** When the last failure that counted was seen, and until when the Account rests, in milliseconds since the epoch. */
  began: number
  until: number
  /** The failures in a row, 0 after a success. */
  failures: number
  /** A digest of the login the failed Attempt began with, or of the one held as a block was said, never the login. `null`: a block of the records, whose login the lane has not looked for yet. */
  login?: string | undefined | null | Promise<string | undefined>
  /** When another login last ended a rest without a success since: a command can change its login each time it is refused. */
  renewed?: number | undefined
  /** When the provider last said that it blocked the Account, which pauses the provider until another login or a success. */
  blocked?: number | undefined
  /** When the last block that has ended was said: one said by an Attempt that began before says nothing new. */
  ended?: number | undefined
}
/** How long after a step became ready it may still wait for a Worker that is known to be back. */
const RETURN_MS = 60 * 60_000
/** Whether a Work that succeeds has something to put on a pull request or into a folder. A stored research can name a destination and no repository: nothing of it is published. */
const publishesAtEnd = ({ admitted }: WorkState): boolean =>
  admitted.review !== undefined || admitted.results !== undefined || (admitted.destination !== undefined && admitted.repository !== undefined)
const UNFINISHED = 'no finished candidate that passed its Check is available to publish'
/** The longest delay a Node timer keeps; it fires at once for a longer one. */
const TIMER_MAX_MS = 2 ** 31 - 1

/** The most of a Memory that reaches a Worker. */
const MEMORY_BYTES = 16 * 1024
/** The most a repair or a review is given of the earlier Works on its pull request, and the most a repair is given of the reviews of its head. */
const RECORD_BYTES = 128 * 1024
/** The most bytes of the verdicts of one review in an answer: the socket carries at most 1 MiB in one. */
const VERDICT_BYTES = 64 * 1024
/** What a newer text of that record leaves to each older one, while there is room. */
const PART_BYTES = 16 * 1024

/**
 * A text within the bound: a longer one is cut at the last line that fits, or inside the next line when that is longer
 * than half the bound, and a line says how much was left out.
 */
function bounded(text: string, most: number, name: string): string {
  const bytes = Buffer.from(text, 'utf8')
  if (bytes.length <= most) return text
  let end = bytes.subarray(0, most).lastIndexOf(0x0a) + 1
  const next = bytes.indexOf(0x0a, end)
  if ((next === -1 ? bytes.length : next) - end > most / 2) {
    // Without this line little would be kept: cut it between characters.
    end = most
    while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end--
  }
  const kept = bytes.subarray(0, end).toString('utf8')
  return `${kept}${kept.endsWith('\n') ? '' : '\n'}[${name} is cut here: ${bytes.length - end} bytes were left out.]\n`
}

/** One text of the record of a pull request; `name` begins the line that says it was cut or left out. */
interface Part {
  name: string
  text: string
}

/**
 * The parts, oldest first, as one text of about RECORD_BYTES. The newest takes its room first and leaves each older one
 * up to PART_BYTES, so a long part is cut before a short one is.
 */
function boundedParts(parts: readonly Part[]): string {
  const sizes = parts.map(({ text }) => Buffer.byteLength(text))
  let older = sizes.reduce((sum, size) => sum + Math.min(size, PART_BYTES), 0)
  let left = RECORD_BYTES
  return parts
    .map(({ name, text }, index) => ({ name, text, size: sizes[index]! }))
    .reverse()
    .map(({ name, text, size }) => {
      older -= Math.min(size, PART_BYTES)
      const most = Math.min(size, left, Math.max(PART_BYTES, left - older))
      left -= most
      return bounded(text, most, name)
    })
    .reverse()
    .join('\n')
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
const now = () => new Date().toISOString()

const projectName = (workspace: { path: string; name?: string | undefined }) => workspace.name ?? basename(workspace.path)

/** The config of the row. It throws for one that does not fit, and starts nothing. */
export function rowConfig(raw: unknown): z.output<typeof configSchema> {
  const parsed = configSchema.safeParse(raw ?? {})
  if (!parsed.success) throw new Error(`the config of the work row is not valid: ${z.prettifyError(parsed.error)}`)
  const config = parsed.data
  for (const [index, one] of config.workspaces.entries()) {
    const twin = config.workspaces.slice(0, index).find((earlier) => projectName(earlier) === projectName(one))
    if (twin) throw new Error(`the workspaces ${twin.path} and ${one.path} are both the Project ${projectName(one)}; give one of them a name`)
  }
  return config
}

export async function apply(ctx: Context, raw: Config | undefined): Promise<void> {
  const config = rowConfig(raw)
  const artifacts: Artifacts = ctx.artifacts
  const domain = await ctx.storageDomain.open(domainSpec)
  const readings = await openReadings(ctx.storageDomain)
  const close = async () => {
    await readings.close()
    await domain.close().catch((error: unknown) => {
      process.stderr.write(`work: closing the ledger failed: ${message(error)}\n`)
    })
  }
  // A dispose requested during the open has already disabled new effects on this fiber.
  if (ctx.fiber.uid === null) return close()
  const table = domain.table('work')

  /** The identity of a repository: its resolved git common directory. */
  const repositoryKey = async (path: string): Promise<string> =>
    realpathSync(resolvePath(path, (await git(path, ['rev-parse', '--git-common-dir'])).replace(/\n$/, '')))

  /** Replaced, never mutated, so a reader can tell that it changed across an await. */
  let workers: readonly Worker[] = []
  /** The Workers registered once the replacement in progress ends. */
  let staged: readonly Worker[] | undefined
  /** Set by `rowsMounted()`: a boot that does not serve never gets there, so it starts no move, settles no Attempt and publishes nothing. */
  let complete = false
  /** Workers whose Account an edit took out: a Work they wrote for may still be published, so their credentials stay guarded. */
  let retired: readonly Worker[] = []
  /** Finds the login values of the listed and the retired Workers in a text. A guard made elsewhere could leave the retired out. */
  const loginGuard = () => publicationGuard([...workers, ...retired])
  let checkRunner: Checker | undefined
  const stopping = new AbortController()
  /** Set by `holdMoves()`: the lane starts no move, a move that fails is not recorded, and an Attempt that fails is recorded cancelled. */
  let holding = false
  let pumping: Promise<void> | undefined
  let requested = false
  /** The admissions in progress, which a stop waits for. */
  const admitting = new Set<Promise<unknown>>()
  /** The tail of the admissions' records, one at a time: two requests with one key must not both find the key unused. */
  let recorded: Promise<unknown> = Promise.resolve()
  const inTurn = <T>(record: () => Promise<T>): Promise<T> => {
    const turn = recorded.then(record)
    recorded = turn.catch(() => {})
    return turn
  }
  const executing = new Map<string, Promise<void>>()
  /** By Attempt of `executing`, what asks that one to stop because its Work was cancelled. */
  const cancels = new Map<string, AbortController>()
  /**
   * By Attempt, the end that its Worker gave after its Work was cancelled, and that Worker, until a `settle` says that nothing of
   * it is left: it can run on, as on another machine that does not answer. Until then it is unconfirmed like one of an
   * earlier Host. A stop of the Host drops this, and the next Host asks.
   */
  const ending = new Map<string, { event: Extract<WorkEvent, { type: 'observed' }>; worker: Worker }>()
  const settling = new Set<string>()
  /** Each stays in the queue until it is written. */
  const outcomes: (() => Promise<unknown>)[] = []
  /** The lane's next pass after a failed write, while it waits for it. */
  let retrying: Promise<void> | undefined
  const retryLater = (): void => {
    retrying ??= new Promise<void>((done) => setTimeout(done, WRITE_RETRY_MS)).then(() => {
      retrying = undefined
      kick()
    })
  }
  let settleRequested = true
  /**
   * By Work, its next move, which failed, or was passed over, for a reason that passes: since when, in milliseconds since
   * the epoch, the turn of its last try (0 for none) and what `waiting` says. `again`: the repository was usable when
   * asked after the failure, so the move is made once more, in no pause and no turn, before its error is final. Only a
   * Work with a base commit has an entry, and it has one move at a time.
   */
  const stalled = new Map<string, { repository: string; since: number; tried: number; why: string; again?: true }>()
  /** By repository, after such a failure: no move there is tried before `next`, a time of `performance.now()`. */
  const paused = new Map<string, { next: number; pause: number; error: string }>()

  /** What each stored record folds to. The storage replaces a record and never changes it, so its state stands as long as it does; nobody changes a state. */
  const folded = new WeakMap<WorkRecord, WorkState>()
  const stateOf = (record: WorkRecord): WorkState => {
    let work = folded.get(record)
    if (!work) folded.set(record, (work = fold(record)))
    return work
  }
  const state = (id: string): WorkState | undefined => {
    const record = table.get(id)
    return record && stateOf(record)
  }
  /** The Works not yet seen ended. An ended Work never runs again, so the lane looks at it once. */
  const open = new Set(table.keys())
  /** The running Attempts, kept until a record or the Workers change: the lane asks for them for each Worker and each move. */
  let active: { of: readonly Worker[]; list: ReturnType<typeof listAttempts> } | undefined
  /**
   * The last change on the pull request of each unfinished repair, read by the lane before it decides. A repair starts from
   * a pinned head, so the answer stands. `failed` says why the last read gave none and `since` when the reads began to
   * fail: it is read again, no longer than RETURN_MS.
   */
  const lastChanges = new Map<string, { change: LastChange | undefined; failed?: string; since?: number }>()
  /** Who waits for the end of a Work: `append` wakes them once that end is recorded. */
  const waiters = new Map<string, Set<() => void>>()
  /** The Works whose last write failed: that is said once, not at each retry. */
  const unwritten = new Set<string>()
  const shownPullRequests = heldPullRequests()
  /** The next show of the Work reads its pull request afresh. */
  const dropPullRequest = (id: string): void => {
    const { repository, number } = state(id)?.view.publication ?? {}
    if (repository !== undefined && number !== undefined) shownPullRequests.drop(repository, number)
  }
  const append = async (id: string, event: Exclude<WorkEvent, Admitted>): Promise<void> => {
    mustFit(laterEvent, event)
    try {
      await table.update(id, (record) => ({ ...record, events: [...record.events, event] }))
    } catch (error) {
      if (!unwritten.has(id)) process.stderr.write(`work: a write to the ledger for Work ${id} failed: ${message(error)}\n`)
      unwritten.add(id)
      throw new WriteFailed(message(error), { cause: error })
    }
    unwritten.delete(id)
    active = undefined
    // The Work has moved on: what its last move waited for says nothing about the next one.
    const left = stalled.get(id)
    if (left && (event.type === 'dispatched' || event.type === 'integrated' || event.type === 'terminal')) {
      stalled.delete(id)
      // A pause ends with the last entry of its repository that leaves so. A move not tried for another reason keeps it.
      if (![...stalled.values()].some((other) => other.repository === left.repository)) paused.delete(left.repository)
    }
    if (event.type === 'published') dropPullRequest(id)
    if (event.type === 'terminal') for (const wake of waiters.get(id) ?? []) wake()
  }
  const add = async (record: WorkRecord): Promise<void> => {
    mustFit(recordSchema, record)
    await table.put(record.id, record)
    open.add(record.id)
    active = undefined
  }
  // Match the Schedule key dialect used by reports; a prefix alone does not identify a Firing.
  const scheduled = (work: WorkState): boolean => scheduleKey(work.admitted) !== null
  /** Unfinished Works: direct first, then Schedules, oldest first within each group. */
  const running = (): WorkState[] =>
    [...open]
      .flatMap((id) => {
        const work = state(id)
        if (work?.view.status === 'running') return [work]
        open.delete(id)
        return []
      })
      .sort(
        (a, b) =>
          Number(scheduled(a)) - Number(scheduled(b)) ||
          (a.view.admittedAt < b.view.admittedAt ? -1 : a.view.admittedAt > b.view.admittedAt ? 1 : a.view.id < b.view.id ? -1 : 1),
      )

  /**
   * The newest reading of each Worker, by its ref, and `taken`, the time it was taken, or that of the newest one when a
   * failure dropped it and none is left. `at` is the time from which the age of what is known counts: of the reading, the
   * last question or the last `quota` failure, whichever is latest. In memory: a restart asks every Worker afresh.
   */
  const known = new Map<string, { reading?: Quota; taken: number; at: number }>()
  /** What the quota probes said of each Worker's sign-in, by its ref: unlike `known` it does not expire, and routing does not read it. In memory. */
  const probed = new Map<string, Omit<Probed, 'noReadingSince'>>()
  /** By the ref of a Worker, when its last reading arrived or, once a later question brought none, its `noReadingSince`. In memory. */
  const unanswered = new Map<string, { readAt: number; since?: never } | { since: string; readAt?: never }>()
  /** The last rest of each Worker, also once it has ended: the next failure in the row is counted on it. */
  const rests = new Map<string, Rest>()
  /** The Accounts in the settings that the provider of `ref` has blocked: while there is one, the provider is paused. */
  const blockedBeside = (ref: string): string[] =>
    workers.map((worker) => worker.ref).filter((other) => rests.get(other)?.blocked && providerOf(other) === providerOf(ref))
  /** The rest of an Account, or the pause of its provider. A blocked Account has its own rest: after a restart it is tried once. */
  const restOf = (ref: string) => (rests.get(ref)?.blocked || blockedBeside(ref).length === 0 ? rests.get(ref) : { state: 'paused' as const, until: Infinity })
  const used = new Map<string, number>()
  let turn = 0
  /** Wakes the lane when the first Worker that may take a waiting step is back or is asked its quota again, `nextReturn` in milliseconds since the epoch. */
  let returnTimer: NodeJS.Timeout | undefined
  let nextReturn = Infinity
  /** Whether the Account a Worker spends is still registered under its ref, by this Worker or by one that replaced it. */
  const registered = (worker: Worker): boolean => workers.some((other) => other.ref === worker.ref && login(other) === login(worker))
  /** The ceiling in force of an Account: its own, else that of the row. */
  const ceilingOf = (ref: string): number => workers.find((worker) => worker.ref === ref)?.quotaCeilingPercent ?? config.quotaCeilingPercent
  /** Whether a Worker has every capability, as a regular Worker or as a stand-by. */
  const offers = (worker: Worker, required: readonly string[]): boolean =>
    required.every((capability) => worker.capabilities.includes(capability) || worker.standby?.includes(capability) === true)
  /** Whether a Worker offers something the step asks for only as a stand-by. */
  const standsBy = (worker: Worker, required: readonly string[]): boolean => required.some((capability) => !worker.capabilities.includes(capability))
  /**
   * The Workers with every capability, less those of a passed-over provider and those whose login is barred, or is the one that
   * a barred ref has now: who is barred from a review is so with each Account that shares its login, and an Account keeps its
   * ref when the operator changes its login setting.
   */
  const capable = (required: readonly string[], barred: readonly string[] = [], passed: ReadonlyMap<string, string> = new Map()): Worker[] => {
    const logins = new Set([...barred, ...workers.filter((worker) => barred.includes(worker.ref)).map(login)])
    return workers.filter((worker) => offers(worker, required) && !logins.has(login(worker)) && !passed.has(providerOf(worker.ref)))
  }
  /** When a step is the first of a lane: the first step of each other lane of its pool. */
  const otherLanes = (work: WorkState, step: string): WorkView['steps'] | undefined => {
    const lanes = lanesOf(work.admitted.workflow)
    const own = lanes.find(({ member }) => member.steps[0] === step)
    if (!own) return undefined
    const others = lanes.filter(({ pool, member }) => pool === own.pool && member !== own.member).map(({ member }) => member.steps[0])
    return work.view.steps.filter(({ id }) => others.includes(id))
  }
  /**
   * The logins another lane of the step's pool was given, each with that lane's step: one Account gives a pool one answer.
   * An Account that was unavailable or stopped gave none. Empty for a step that is not the first of a lane.
   */
  const laneLogins = (work: WorkState, step: string): ReadonlyMap<string, string> =>
    new Map(
      (otherLanes(work, step) ?? []).flatMap((first) =>
        first.attempts
          .filter((attempt) => attempt.unavailable === undefined && attempt.status !== 'cancelled' && attempt.status !== 'lost')
          .flatMap((attempt) => {
            const login = loginOf(work, attempt)
            return login === undefined ? [] : [[login, first.id] as const]
          }),
      ),
    )
  /** The logins and refs that wrote the change a step reviews, and of them those of its newest change when that is known. */
  const wroteFor = (work: WorkState, move: Extract<Move, { kind: 'worker' }>): { writers?: string[]; newest?: string[] | undefined } =>
    work.admitted.review ?? (move.produces === 'text' ? work.rounds : undefined) ?? {}
  /** The Providers that wrote the newest change a step reviews, or any part of the change when who wrote the newest is not known; empty for a step that reviews no change. A login that is no ref adds a name that no Provider has. */
  const writerProviders = (work: WorkState, move: Extract<Move, { kind: 'worker' }>): ReadonlySet<string> => {
    const { writers = [], newest = writers } = wroteFor(work, move)
    return new Set(newest.map(providerOf))
  }
  /**
   * The logins and refs that may not take a step: those that wrote the change under review, those that gave no review of it, and
   * the logins of the other lanes. When no Account that wrote nothing can take the review, now or once it is idle, only those of the newest change are left of the writers.
   */
  const barredFor = (work: WorkState, move: Extract<Move, { kind: 'worker' }>, at: number): string[] => {
    const { writers = [], newest } = wroteFor(work, move)
    const others = [...(work.rounds && move.produces === 'text' ? gaveNone(work, move.step) : []), ...laneLogins(work, move.step).keys()]
    const someoneElse = () => candidates(work, move, [...writers, ...others], passedOver(work, move, at), at).length > 0
    return [...(newest === undefined || someoneElse() ? writers : newest), ...others]
  }
  /**
   * Prefer an unused provider among regular Accounts before considering stand-bys. Wait for its busy Account only
   * while fewer than two providers write or wrote reports; after that prefer an idle Account of an unused provider.
   */
  const lanePasses = (
    work: WorkState,
    move: Extract<Move, { kind: 'worker' }>,
    firsts: WorkView['steps'],
    refused: ReadonlyMap<string, string>,
    at: number,
  ): ReadonlyMap<string, string> => {
    const taken = new Map(
      firsts.flatMap(({ id, attempts }) => {
        const last = attempts.at(-1)
        return last?.worker !== undefined && (last.status === 'succeeded' || last.status === 'running') ? [[providerOf(last.worker), id] as const] : []
      }),
    )
    const barred = barredFor(work, move, at)
    const fresh = candidates(work, move, barred, new Map([...taken, ...refused]), at).find((worker) => taken.size < 2 || !busy(worker))
    const [any] = candidates(work, move, barred, refused, at)
    if (fresh && any && (!standsBy(fresh, move.capabilities) || standsBy(any, move.capabilities))) return taken
    return new Map()
  }
  /**
   * The providers a step does not go to, each with why: for a lane those of the others, and those that refused its text as too long,
   * whose every Account has the same limit.
   */
  const passedOver = (work: WorkState, move: Extract<Move, { kind: 'worker' }>, at: number): ReadonlyMap<string, string> => {
    const refused = new Map(
      work.view.steps
        .find((step) => step.id === move.step)!
        .attempts.filter((attempt) => attempt.unavailable === 'too-long')
        .map((attempt) => [providerOf(attempt.worker!), `the text is too long for ${providerOf(attempt.worker!)}, as ${attempt.worker} said`]),
    )
    const others = otherLanes(work, move.step)
    return new Map([
      ...[...(others ? lanePasses(work, move, others, refused, at) : [])].map(([provider, step]) => [provider, `the provider that answered ${step}`] as const),
      ...refused,
    ])
  }
  /** Every function below that takes `at` reads the clock there only: one decision about a step is made at one time. */
  const rank = (list: readonly Worker[], at: number) =>
    rankByHeadroom(
      list.map((worker) => {
        const reading = known.get(worker.ref)?.reading
        const rest = restOf(worker.ref)
        return {
          ref: worker.ref,
          ceiling: worker.quotaCeilingPercent,
          used: used.get(worker.ref) ?? 0,
          ...(reading === undefined ? {} : { reading }),
          ...(rest === undefined ? {} : { rest }),
        }
      }),
      config.quotaCeilingPercent,
      at,
    )
  /** The Workers a step was given to, by their refs. */
  const askedFor = (work: WorkState, step: string) => work.view.steps.find((one) => one.id === step)!.attempts.map((attempt) => attempt.worker)
  /**
   * The Workers that can take a step, best first: a week about to reset, then the most headroom, then blind ones; never one over, signed out, or that already tried.
   * Stand-by Workers only when no regular one is among them that is idle, or busy and not asked for this step yet.
   */
  const candidates = (
    work: WorkState,
    move: Extract<Move, { kind: 'worker' }>,
    barred: readonly string[],
    passed: ReadonlyMap<string, string>,
    at: number,
  ): Worker[] => {
    const { order } = rank(capable(move.capabilities, barred, passed), at)
    const left = order.filter((ref) => !move.tried.includes(ref)).map((ref) => workers.find((worker) => worker.ref === ref)!)
    const regular = left.filter((worker) => !standsBy(worker, move.capabilities))
    const asked = askedFor(work, move.step)
    return regular.some((worker) => !asked.includes(worker.ref) || !busy(worker)) ? regular : left
  }

  /** When a Worker can take a step, `from` or later, by what is known; undefined when nobody can say. */
  const returnOf = (worker: Worker, from: number): number | undefined => {
    let at = from
    for (;;) {
      const { state, until } = rank([worker], at).states[worker.ref]!
      if (state === 'headroom' || state === 'blind') return at
      // A signed-out Account is tried again then, but only a person brings it back.
      if (until === undefined || state === 'signed-out') return undefined
      // A rest can end before the window of the same Account resets.
      at = Date.parse(until)
    }
  }
  /** The untried Workers a step may go to whose return is known, the first one back first. */
  const returns = (work: WorkState, move: Extract<Move, { kind: 'worker' }>, from: number): { worker: Worker; at: number }[] =>
    capable(move.capabilities, barredFor(work, move, from), passedOver(work, move, from))
      .filter((worker) => !move.tried.includes(worker.ref))
      .flatMap((worker) => {
        const at = returnOf(worker, from)
        return at === undefined ? [] : [{ worker, at }]
      })
      .sort((a, b) => a.at - b.at)
  /** When a step became ready, or its Attempt reached the time limit with a change. The record says it, so a restart keeps it. */
  const readyAt = (work: WorkState, step: string): number => Date.parse(readySince(table.get(work.view.id)!, step))
  /** For a repair, the last change on its pull request: by the record of the Work that made it, or as the lane read it for a repair Work. */
  const changeBefore = (work: WorkState, move: Extract<Move, { kind: 'worker' }>): LastChange | undefined =>
    work.admitted.repair ? lastChanges.get(work.view.id)?.change : isRepair(work.admitted.workflow, move.step) ? ownChange(work) : undefined
  /**
   * For a repair, the Worker of the login that changed the pull request last, as a regular Worker or as a stand-by, while
   * that login can take the step: now or when a place of it is free, or at `back`, when its rest ends in time. The repair
   * goes to no other then. Undefined when that login is out of quota, signed out, tried, gone or resting for longer.
   */
  const writerFor = (work: WorkState, move: Extract<Move, { kind: 'worker' }>, at: number): { worker: Worker; back?: number } | undefined => {
    const last = changeBefore(work, move)
    if (!last) return undefined
    const own = workers.filter((worker) => login(worker) === last.login && offers(worker, move.capabilities) && !move.tried.includes(worker.ref))
    const { order, states } = rank(own, at)
    if (order.length > 0) return { worker: own.find((worker) => worker.ref === order[0])! }
    const resting = own.filter((worker) => states[worker.ref]!.state === 'resting')
    if (resting.length === 0) return undefined
    // The wait for a place of that login has no bound, so it uses none of the time: once asked, the login has it from then,
    // or from the end of a later Attempt that reached the time limit with a change.
    const asked = table
      .get(work.view.id)!
      .events.findLast((event) => event.type === 'dispatched' && event.step === move.step && (event.login ?? event.worker) === last.login)
    const latest = Math.max(readyAt(work, move.step) + RETURN_MS, asked ? Date.parse(asked.at) + RETURN_MS : 0)
    const [first] = resting
      .flatMap((worker) => {
        const back = returnOf(worker, at)
        return back === undefined || back > latest ? [] : [{ worker, back }]
      })
      .sort((a, b) => a.back - b.back)
    return first
  }
  /**
   * The Worker a step outside a pool waits for when none it may go to can work now: the first one back, unless that is
   * later than RETURN_MS after the step became ready. A repair waits for the login that wrote the change, whoever can work now, as `writerFor` says.
   */
  const awaited = (
    work: WorkState,
    move: Extract<Move, { kind: 'worker' }>,
    at: number,
  ): { ref: string; step: string; at: number; wrote?: true } | undefined => {
    if (inPool(work.admitted.workflow, move.step)) return undefined
    const own = writerFor(work, move, at)
    if (own) return own.back === undefined ? undefined : { ref: own.worker.ref, step: move.step, at: own.back, wrote: true }
    if (candidates(work, move, barredFor(work, move, at), passedOver(work, move, at), at).length > 0) return undefined
    const [first] = returns(work, move, at)
    return first && first.at <= readyAt(work, move.step) + RETURN_MS ? { ref: first.worker.ref, step: move.step, at: first.at } : undefined
  }
  /** When what is known of a Worker's quota is stale, so that it is asked again; never for one that cannot say. */
  const staleAt = (worker: Worker): number => {
    if (!worker.quota || blockedBeside(worker.ref).length > 0) return Infinity
    const last = rests.get(worker.ref)
    const rested = last?.state === 'resting' ? last.until : -Infinity
    const entry = known.get(worker.ref)
    if (!entry) return rested
    // The state its knowledge gave at the time it counts from: a window that has reset since then no longer counts as over now.
    const { state, until } = rankByHeadroom(
      [{ ref: worker.ref, ceiling: worker.quotaCeilingPercent, used: 0, ...entry, ...(last === undefined || last.state === 'resting' ? {} : { rest: last }) }],
      config.quotaCeilingPercent,
      entry.at,
    ).states[worker.ref]!
    // A success can end this rest early, which is no reason to ask again at once.
    if (state === 'signed-out') return Math.max(Date.parse(until!), entry.at + QUOTA_TTL_MS)
    if (state === 'over') return Math.max(rested, Math.min(entry.at + OVER_TTL_MS, until === undefined ? Infinity : Date.parse(until)))
    return Math.max(rested, entry.at + QUOTA_TTL_MS)
  }
  /** The untried idle Workers a step may go to that are over their ceiling or rest: an answer can bring one back before its known return. */
  const away = (work: WorkState, move: Extract<Move, { kind: 'worker' }>, at: number): Worker[] =>
    capable(move.capabilities, barredFor(work, move, at), passedOver(work, move, at)).filter(
      (worker) => !move.tried.includes(worker.ref) && !busy(worker) && ['over', 'resting'].includes(rank([worker], at).states[worker.ref]!.state),
    )
  /**
   * A waiting step is looked at again when an idle one of its Workers is back, or is to be asked its quota again. The end
   * of an Attempt wakes the lane for a busy one, and a time that has passed wakes nothing.
   */
  const wakeAtReturn = (work: WorkState, move: Extract<Move, { kind: 'worker' }>, now: number): void => {
    const back = returns(work, move, now)
      .filter(({ worker }) => !busy(worker))
      .map(({ at }) => at)
    nextReturn = Math.min(nextReturn, ...[...back, ...away(work, move, now).map(staleAt)].filter((at) => at > now))
  }

  /** The login a Worker holds now, as a digest: compared in memory, never stored or shown. Undefined when it cannot say one. */
  const loginDigest = async (worker: Worker): Promise<string | undefined> => {
    const values = (await worker.secrets?.()) ?? []
    return values.length === 0 ? undefined : hashDomain('system.login/v1', [...values].sort())
  }
  /**
   * Rest an Account after a failure seen at `at`, of an Attempt or a question that began at `begun`. One that began before
   * the last counted failure ran beside it and is the same failure: it lengthens nothing, and rests the Account again only
   * when the rest has ended. With `named` the service said when the Account is back, and its reading keeps it until then.
   * A block outlasts time and every later failure, whatever that says, and stays of the login it was said of.
   */
  const rest = (ref: string, failure: AccountFailure, begun: { at: number; login?: Rest['login'] }, at: number, named = false, blocked = false): void => {
    const before = rests.get(ref)
    const beside = before !== undefined && begun.at <= before.began
    if (blocked && begun.at < (before?.ended ?? -Infinity)) return
    const held = blocked ? at : before?.blocked
    const rested = beside && before.until > at
    // A named end replaces a guess of the same kind only: it says nothing of a login or of an overloaded service.
    if (rested && failure !== 'signed-out' && !(named && before.state === 'over')) return
    const failures = beside ? Math.max(before.failures, 1) : (before?.failures ?? 0) + 1
    const until = held ? Infinity : named ? at : rested ? before.until : at + REST_MS * 2 ** Math.min(failures - 1, REST_DOUBLINGS)
    rests.set(ref, {
      state: REST_STATE[held ? 'signed-out' : failure],
      began: at,
      until,
      failures,
      login: before?.blocked && (!blocked || begun.at <= before.blocked) ? before.login : begun.login,
      renewed: before?.renewed,
      blocked: held,
      ended: before?.ended,
    })
  }
  /** A success ends the row of failures: the next rest is the shortest again. It also shows a login that works, but not after a block that was said since it began. */
  const succeeded = (ref: string, begun: { at: number }, at = Date.now()): void => {
    const last = rests.get(ref)
    if (last?.blocked && begun.at <= last.blocked) return
    if (last)
      rests.set(ref, {
        ...last,
        failures: 0,
        renewed: undefined,
        ...(last.blocked ? { blocked: undefined, ended: last.blocked } : {}),
        ...(last.state === 'signed-out' ? { until: Math.min(last.until, at) } : {}),
      })
  }
  /** Take in what an Attempt or a question found. `read` is when its reading was taken: for a question, at the latest when it was asked. `attempt` is the one whose result gave it; a question has none. */
  const learn = (
    ref: string,
    found: { quota?: Quota; unavailable?: Unavailable; blocked?: boolean },
    begun: { at: number; login?: Rest['login'] },
    read = begun.at,
    attempt?: string,
  ): void => {
    // Only what the Worker gave, before what is known of the Account decides what of it counts.
    if (found.quota !== undefined) {
      readings.keep(ref, found.quota, attempt)
      unanswered.set(ref, { readAt: Date.now() })
    } else if (attempt === undefined && found.unavailable === undefined) {
      const last = unanswered.get(ref)
      // A reading that an Attempt brought while the question was out is later than the question.
      if (last?.since === undefined && (last?.readAt ?? -Infinity) <= begun.at) unanswered.set(ref, { since: new Date(begun.at).toISOString() })
    }
    const at = Date.now()
    const last = known.get(ref)
    const before = last?.reading
    // A reading that names no time is as old as its Attempt or question, and none is of later than now.
    const observed = Date.parse(found.quota?.observedAt ?? '')
    const taken = Math.min(at, Number.isNaN(observed) ? begun.at : observed)
    const ceiling = ceilingOf(ref)
    const full = (one: Quota | undefined) => countingWindows(one, at).filter((window) => window.percentUsed >= ceiling)
    const returns = (one: Quota | undefined) => full(one).some((window) => window.resetsAt !== undefined)
    // A reading taken before the last failure does not replace one that names a return. A quota failure settles that below.
    const failed = rests.get(ref)
    if (
      found.quota !== undefined &&
      found.unavailable !== 'quota' &&
      found.unavailable !== 'signed-out' &&
      failed !== undefined &&
      failed.state !== 'signed-out' &&
      read < failed.began &&
      returns(before)
    ) {
      if (found.unavailable === undefined) return
      found = { unavailable: found.unavailable }
    }
    // Nor does an older reading replace a newer one, or one that a failure dropped, unless it alone names the return of the `quota` failure it came with.
    if (last !== undefined && taken < last.taken && !(found.unavailable === 'quota' && returns(found.quota) && !returns(before)))
      found = { ...found, quota: undefined }
    // The reading of a login that was refused says nothing of the one that comes after it.
    let reading = found.quota ?? (found.unavailable === 'signed-out' ? undefined : before)
    if (ofAccount(found.unavailable)) {
      const names = (one: Quota | undefined) => found.unavailable === 'quota' && returns(one)
      // An answer that names no return does not end one that is known.
      if (!names(reading) && names(before)) reading = before
      const named = names(reading)
      // A full window that does not say when it resets would keep the Account over after its rest.
      if (found.unavailable === 'quota' && !named && full(reading).length > 0) reading = undefined
      rest(ref, found.unavailable, begun, at, named, found.blocked)
    }
    // A later reading says more of the quota than a rest without one.
    const rested = rests.get(ref)
    if (found.unavailable === undefined && rested?.state === 'over' && rested.began < read && countingWindows(found.quota, at).length > 0)
      rests.set(ref, { ...rested, until: Math.min(rested.until, at, read) })
    // An answer counts from now, whatever time it names, so that nobody is asked at every step; an overloaded service gave none.
    const answered = attempt === undefined && (found.unavailable !== 'overloaded' || found.quota !== undefined)
    const fresh = answered || found.unavailable === 'quota' ? at : found.quota !== undefined ? taken : -Infinity
    // An Attempt that brings neither a reading nor a failure of the login or the quota leaves what is known as it is.
    if (fresh === -Infinity && found.unavailable !== 'signed-out') return
    known.set(ref, {
      ...(reading === undefined ? {} : { reading }),
      taken: found.quota === undefined || (before !== undefined && reading === before) ? (last?.taken ?? -Infinity) : taken,
      at: Math.max(last?.at ?? -Infinity, fresh),
    })
  }
  /** End the rest of each signed-out Account that holds another login than the refused one, and each block likewise. A login that cannot be read is no other. */
  const endRenewed = async (): Promise<void> => {
    for (const worker of workers) {
      const last = rests.get(worker.ref)
      if (!last || !(last.blocked || (last.state === 'signed-out' && last.until > Date.now()))) continue
      if (last.renewed !== undefined && Date.now() - last.renewed < REST_MS) continue
      const [held, refused] = [await loginDigest(worker), await last.login]
      if (rests.get(worker.ref) !== last || (refused !== null && (held === undefined || held === refused))) continue
      rests.set(worker.ref, {
        ...last,
        ...(refused === null
          ? { login: held }
          : { until: Date.now(), renewed: Date.now(), ...(last.blocked ? { blocked: undefined, ended: last.blocked } : {}) }),
      })
      // What is known is of the refused login: the new one is asked before it gets a step.
      known.delete(worker.ref)
    }
  }

  /** Ask each Worker that can say how much quota is used, does not rest and whose knowledge is stale at `asked`, all at once. Whether any was asked. */
  const refresh = async (list: readonly Worker[], asked: number): Promise<boolean> => {
    const stale = list.filter((worker) => worker.quota && asked >= staleAt(worker))
    await Promise.all(
      stale.map(async (worker) => {
        const begun = { at: asked, login: await loginDigest(worker) }
        let found: Awaited<ReturnType<NonNullable<Worker['quota']>>>
        try {
          found = fitFigures(await worker.quota!(stopping.signal), `the Worker ${worker.ref}`)
        } catch {
          found = {}
        }
        if (!registered(worker) || stopping.signal.aborted) return
        learn(worker.ref, found, begun)
        if (found.unavailable === 'signed-out') probed.set(worker.ref, { signedOutAt: now(), ...probed.get(worker.ref) })
        else if (found.quota !== undefined) probed.set(worker.ref, { readAt: now() })
      }),
    )
    return stale.length > 0
  }

  /** Store what an Attempt printed. Text that cannot be stored is not worth losing the Attempt's outcome for. */
  const keep = async (kind: string, text: string | undefined, work: string, attempt: string): Promise<string | undefined> => {
    if (text === undefined) return undefined
    try {
      return (await artifacts.putText({ kind, text, work, attempt })).id
    } catch (error) {
      process.stderr.write(`work: the ${kind} of Attempt ${attempt} could not be stored: ${message(error)}\n`)
      return undefined
    }
  }

  /** Store the text of a text step. It is the step's result, so a store that fails is asked again until it takes it. */
  const keepOutput = async (text: string, work: string, attempt: string): Promise<string> => {
    for (let said = false; ; said = true) {
      try {
        return (await artifacts.putText({ kind: 'worker-output', text, work, attempt })).id
      } catch (error) {
        if (!said) process.stderr.write(`work: the worker-output of Attempt ${attempt} could not be stored and is tried again until it is: ${message(error)}\n`)
        // Between two tries the event loop is free, so a caller can bound a stop that waits here.
        await new Promise<void>((done) => setTimeout(done, WRITE_RETRY_MS))
      }
    }
  }

  /** What the Worker returned, bound to the repository: a success is exactly one commit on the base, or the base itself. */
  const bind = async (result: WorkerResult, base: GitTree): Promise<WorkerResult> => {
    if (result.status !== 'succeeded') return result
    const change = result.change
    if (!change) return { ...result, status: 'failed', reason: 'the Worker reported success and returned no change' }
    const refuse = (why: string): WorkerResult => ({
      ...result,
      status: 'failed',
      change: undefined,
      reason: `the Worker returned a change that is not usable: ${why}`,
    })
    if (change.repository !== base.repository) return refuse(`it is in ${change.repository}`)
    const tree = await resolve(base.repository, change.commit, 'tree')
    if (tree === undefined || tree !== change.tree) return refuse(`commit ${change.commit} with tree ${change.tree} is not in the repository`)
    if (change.commit === base.commit) return result
    const parents = [await resolve(base.repository, `${change.commit}^1`), await resolve(base.repository, `${change.commit}^2`)]
    if (parents[0] !== base.commit || parents[1] !== undefined) return refuse(`commit ${change.commit} is not one commit on the base ${base.commit}`)
    return { ...result, change: { repository: base.repository, commit: change.commit, tree, parent: base.commit } }
  }

  /** The commit a Worker step is given: the Work's base for a change, its candidate for a repair of it, what it reads for a text step that names a repository. */
  const baseOf = ({ admitted, view }: WorkState, step: { produces?: 'text' | 'change'; repository?: 'read' }): GitTree | undefined =>
    step.produces !== 'text'
      ? (view.candidate ?? admitted.base)
      : step.repository === 'read'
        ? (admitted.source ?? admitted.review?.head ?? view.candidate)
        : undefined

  const runWorker = async (
    work: WorkState,
    move: Extract<Move, { kind: 'worker' }>,
    worker: Worker,
    signal: AbortSignal,
    continues?: WorkerRequest['continues'],
  ): Promise<Exclude<WorkEvent, Admitted>> => {
    const { id } = work.view
    const task = await artifacts.readText(work.admitted.task)
    if (!task) throw new Error(`the Task ${work.admitted.task} is missing from the Artifact store`)
    if (!work.admitted.workflow.task) throw new Error('the pinned Workflow declares no Task')
    const structured = JSON.parse(task.text) as Task
    const criteria = taskCriteria(structured, work.admitted.workflow.task)
    const memory = work.admitted.memory === undefined ? undefined : await artifacts.readText(work.admitted.memory)
    if (work.admitted.memory !== undefined && !memory) throw new Error(`the Memory ${work.admitted.memory} is missing from the Artifact store`)
    const pinned = work.admitted.repair?.record
    const readsChange = move.produces === 'text' && move.repository === 'read'
    const given = work.admitted.review?.evidence ?? work.rounds?.evidence
    const begun = { at: Date.now(), login: await loginDigest(worker) }
    let result: WorkerResult
    let written: string | undefined
    let findings: { important: number } | undefined
    try {
      const evidence = given !== undefined && readsChange ? (await artifacts.readText(given))?.text : undefined
      if (given !== undefined && readsChange && evidence === undefined) throw new Error(`the evidence ${given} is missing from the Artifact store`)
      const stored = pinned === undefined ? undefined : (await artifacts.readText(pinned))?.text
      if (pinned !== undefined && stored === undefined) throw new Error(`the record ${pinned} is missing from the Artifact store`)
      const record =
        stored === undefined
          ? isRepair(work.admitted.workflow, move.step)
            ? await ownRecord(work)
            : undefined
          : (JSON.parse(stored) as NonNullable<WorkerRequest['record']>)
      // The step of a review Work in this one: its Task is to read the pull request, not to do what this Work's Task says.
      const reading = work.rounds && readsChange ? await readingTask(work) : undefined
      const inputs =
        move.produces !== 'text'
          ? undefined
          : await Promise.all(
              (move.inputs ?? []).map(async ({ step, output }) => {
                const artifact = await artifacts.readText(output)
                if (!artifact) throw new Error(`the output ${output} of step ${step} is missing from the Artifact store`)
                return { step, text: artifact.text }
              }),
            )
      const base = baseOf(work, move)
      const shared = await sharedText(move.skills ?? [], base && { ...base, commit: move.kept ?? base.commit })
      const instructions = [move.instructions?.trimEnd(), shared].filter(Boolean).join('\n\n')
      result = fitFigures(
        await worker.run({
          work: id,
          attempt: move.attempt,
          step: move.step,
          instructions: reading ? taskInstructions(reading, workflows.review!.task) : taskInstructions(structured, work.admitted.workflow.task),
          task: reading ?? structured,
          ...(memory === undefined ? {} : { memory: memory.text }),
          ...(instructions === '' ? {} : { stepInstructions: instructions }),
          ...(move.produces === 'text' || !criteria.length ? {} : { criteria: criteria.map(({ id }) => id) }),
          ...(move.produces === 'text'
            ? {
                produces: 'text' as const,
                inputs,
                ...(move.repository === 'read' ? { base: baseOf(work, move) } : {}),
                ...(evidence === undefined ? {} : { evidence }),
              }
            : { base: baseOf(work, move), check: work.admitted.check, ...(move.kept === undefined ? {} : { kept: move.kept }) }),
          ...(continues === undefined ? {} : { continues }),
          ...(work.view.steps.find(({ id }) => id === move.step)!.attempts.some(stoppedByHost) ? { stoppedBefore: true as const } : {}),
          ...(record === undefined ? {} : { record }),
          // The tier is of who writes the change: a review inside the Work is read by the standard model.
          ...(work.admitted.tier === undefined || reading ? {} : { tier: work.admitted.tier }),
          signal,
        }),
        `Attempt ${move.attempt}`,
      )
      if (move.produces === 'text') {
        if (result.status === 'succeeded') {
          if (result.text === undefined || result.text.trim() === '')
            result = { ...result, status: 'failed', reason: 'the Worker finished without writing anything' }
          else if (Buffer.byteLength(result.text, 'utf8') > 256 * 1024)
            result = { ...result, status: 'failed', reason: 'the Worker text exceeds the limit of 256 KiB' }
        }
        // A review without its line is kept too: the operator can read what it says.
        if (result.status === 'succeeded') written = result.text
        if (work.rounds && result.status === 'succeeded') {
          const line = evidenceOf(result.text!)
          if (line) findings = { important: line.important }
          else result = { ...result, status: 'failed', reason: 'the review does not end with its fixed line, so what it found is not known' }
        }
      } else {
        if (result.status === 'succeeded' || result.report !== undefined) {
          const errors = reportErrors(result.report?.criteria, criteria)
          const unmet = errors.length || result.report === undefined ? [] : unmetCriteria(result.report.criteria)
          // The change stays with the failed Attempt. One stopped at the time limit says so first.
          if (errors.length)
            result = {
              ...result,
              report: undefined,
              status: 'failed',
              reason: `${result.timedOut && result.reason ? `${result.reason}; ` : ''}invalid structured final result: ${errors.join('; ')}`,
            }
          else if (unmet.length) {
            const reason = result.reason || (result.report?.status === 'blocked' ? `the Worker is blocked: ${result.report.reason}` : 'the Worker is blocked')
            result = { ...result, status: 'failed', reason: `${reason}; criteria not met: ${unmet.join(', ')}` }
          }
        }
        const returned = result
        result = await bind(returned, baseOf(work, move)!).catch(
          (error): WorkerResult => ({ ...returned, status: 'failed', reason: `the change of the Worker could not be checked: ${message(error)}` }),
        )
      }
    } catch (error) {
      result = { status: 'failed', reason: `the Worker could not be run: ${message(error)}` }
    }
    const away = result.status === 'failed' ? result.unavailable : undefined
    const blocked = away === 'signed-out' && result.blocked ? { blocked: true } : {}
    // A CLI can renew its login as it runs, so a block is of the one held now, or, when none can be read, of the one the Attempt began with.
    const refused =
      'blocked' in blocked
        ? {
            ...begun,
            login: loginDigest(worker).then(
              (held) => held ?? begun.login,
              () => begun.login,
            ),
          }
        : begun
    if (registered(worker)) used.set(worker.ref, ++turn)
    if (registered(worker) && result.status === 'succeeded') probed.delete(worker.ref)
    if (registered(worker) && (result.status !== 'cancelled' || result.quota !== undefined))
      learn(
        worker.ref,
        { ...(result.quota === undefined ? {} : { quota: result.quota }), ...(away === undefined ? {} : { unavailable: away }), ...blocked },
        refused,
        Date.parse(result.quota?.observedAt ?? ''),
        move.attempt,
      )
    if (registered(worker) && result.status === 'succeeded') succeeded(worker.ref, begun)
    // Outside the `try` above: a store that fails is no failure of the Worker. Before the log and the prompt, so that they find the store working again.
    const output = written === undefined ? undefined : await keepOutput(written, id, move.attempt)
    const log = await keep('worker-log', result.log === undefined ? undefined : boundedLog(result.log), id, move.attempt)
    const prompt = await keep('worker-prompt', result.prompt, id, move.attempt)
    return {
      type: 'observed',
      at: now(),
      step: move.step,
      attempt: move.attempt,
      status: result.status,
      ...(move.produces === 'text' || result.change === undefined ? {} : { change: result.change }),
      ...(output === undefined ? {} : { output }),
      ...(findings === undefined ? {} : { findings }),
      ...(result.reason === undefined ? {} : { reason: result.reason }),
      ...(away === undefined ? {} : { unavailable: away }),
      ...blocked,
      ...(result.timedOut ? { timedOut: true } : {}),
      ...(result.report === undefined ? {} : { report: storedReport(result.report) }),
      ...(result.summary === undefined ? {} : { summary: result.summary }),
      ...(log === undefined ? {} : { log }),
      ...(prompt === undefined ? {} : { prompt }),
      ...(result.usage === undefined ? {} : { usage: result.usage }),
      ...(result.model === undefined ? {} : { model: result.model }),
      ...(result.cliVersion ? { cliVersion: result.cliVersion } : {}),
    }
  }

  const runCheck = async (
    work: WorkState,
    move: Extract<Move, { kind: 'check' }>,
    runner: Checker,
    signal: AbortSignal,
  ): Promise<Exclude<WorkEvent, Admitted>> => {
    const { id } = work.view
    const check = work.admitted.check!
    const failed = (reason: string): Exclude<WorkEvent, Admitted> => ({
      type: 'observed',
      at: now(),
      step: move.step,
      attempt: move.attempt,
      status: 'failed',
      reason,
    })
    let result
    try {
      result = await runner.run({ work: id, attempt: move.attempt, subject: move.subject, check, signal, hostPlace: hostPlaces.take })
      usableCheck(result)
    } catch (error) {
      return failed(`the Check could not be run: ${message(error)}`)
    }
    // Read once: the Verdict is of the exit code that is recorded.
    const { exitCode, timedOut } = result
    // A result for another commit says nothing about this candidate.
    if (result.commit !== move.subject.commit) {
      return failed(`the Check ran on ${result.commit}, not on the candidate ${move.subject.commit}`)
    }
    const stdout = await keep('check-stdout', result.stdout, id, move.attempt)
    const stderr = await keep('check-stderr', result.stderr, id, move.attempt)
    const returnedStdout = await keep('check-stdout', result.returnedStdout, id, move.attempt)
    const returnedStderr = await keep('check-stderr', result.returnedStderr, id, move.attempt)
    return {
      type: 'verified',
      at: now(),
      step: move.step,
      attempt: move.attempt,
      verdict: exitCode === 0 && !timedOut ? 'pass' : 'fail',
      subject: result.commit,
      name: check.name,
      run: check.run,
      exitCode,
      signal: result.signal,
      timedOut,
      durationMs: Math.max(0, Math.round(result.durationMs)),
      ...(stdout === undefined ? {} : { stdout }),
      ...(stderr === undefined ? {} : { stderr }),
      ...(result.machine === undefined ? {} : { machine: result.machine }),
      ...(result.returned === undefined ? {} : { returned: result.returned }),
      ...(returnedStdout === undefined ? {} : { returnedStdout }),
      ...(returnedStderr === undefined ? {} : { returnedStderr }),
    }
  }

  /** The name of the branch a Work makes for its candidate. */
  const ownBranch = async (work: WorkState): Promise<string> => {
    const { id } = work.view
    const task = await artifacts.readText(work.admitted.task)
    if (!task) throw new Error(`the Task ${work.admitted.task} is missing from the Artifact store`)
    const requested = (JSON.parse(task.text) as Task).branch
    return typeof requested === 'string' ? `${requested}-w${id.slice(2, 10)}` : `system/${id}`
  }

  /**
   * Why a Work cannot make its branch, when it is there already. Asked before a Worker starts and after `createBranch`
   * refused, which accepts a branch at the candidate: a Host that died before recording the integration leaves that.
   * A repair is not looked at: this would look up its own `system/<work id>`, not the branch of its pull request.
   */
  const branchThere = async (work: WorkState): Promise<string | undefined> => {
    if (work.view.integration.state !== 'pending' || work.admitted.repair) return undefined
    const branch = await ownBranch(work)
    const commit = await resolve(work.admitted.base!.repository, `refs/heads/${branch}`)
    return commit === undefined
      ? undefined
      : `the branch ${branch} already exists at ${commit}, and the record of this Host does not say how it was made, as after a backup is restored: read the result on that branch, or send the Task again under another key`
  }

  /** Put the candidate on its own branch. This is the integration of the slice, and it happens only behind a passing Check on this exact commit. */
  const integrate = async (work: WorkState, candidate: GitTree): Promise<void> => {
    const { id, check } = work.view
    if (check?.verdict !== 'pass' || check.subject !== candidate.commit) {
      throw new Error(`refusing to integrate ${candidate.commit}: the Check has not passed on it`)
    }
    // A branch is never moved, so a repair's commit is held by one of its own, as that of a repair Work is.
    const branch = work.view.integration.branch === undefined ? await ownBranch(work) : `${work.view.integration.branch}-${toPublish(work)}`
    try {
      await createBranch(candidate.repository, branch, candidate.commit)
    } catch (error) {
      const there = await branchThere(work)
      // A git killed by the stop may have made the branch already: the next Host finds it at the candidate.
      if (there === undefined || holding) throw error
      await append(id, { type: 'terminal', at: now(), status: 'failed', reason: there })
      return
    }
    await append(id, { type: 'integrated', at: now(), branch, commit: candidate.commit })
  }

  /**
   * Whether what failed a move of this Work passes: its repository cannot be read, or no ref can be written beside its
   * branch. Where both work, the error is of the move itself.
   */
  const passes = async (work: WorkState): Promise<boolean> => {
    const { base } = work.admitted
    const branch = base && (await ownBranch(work).catch(() => undefined))
    if (!base || branch === undefined) return false
    const names = branch.split('/')
    try {
      // A branch named like a directory of this one stays in its way, and in the way of every ref beside it.
      for (let end = 1; end < names.length; end++) {
        if ((await resolve(base.repository, `refs/heads/${names.slice(0, end).join('/')}`)) !== undefined) return false
      }
      // Takes the lock of a ref and lets it go: no ref is made.
      const beside = ['refs/heads', ...names.slice(0, -1), `probe-${work.view.id}`].join('/')
      await git(base.repository, ['update-ref', '--stdin'], {}, { input: `start\ncreate ${beside} ${base.commit}\nprepare\nabort\n` })
      return false
    } catch {
      return true
    }
  }

  const login = (worker: Worker) => worker.login ?? worker.ref
  const listAttempts = () =>
    running().flatMap((work) =>
      work.view.steps.flatMap((step) => {
        const attempt = step.attempts.at(-1)
        if (step.state !== 'running' || !attempt) return []
        const dispatch = table.get(work.view.id)!.events.findLast((event) => event.type === 'dispatched' && event.attempt === attempt.id)
        const worker = workers.find((worker) => worker.ref === attempt.worker)
        return [
          { work, step, attempt, login: dispatch?.type === 'dispatched' ? (dispatch.login ?? (worker ? login(worker) : attempt.worker)) : attempt.worker },
        ]
      }),
    )
  const attempts = () => {
    if (active?.of !== workers) active = { of: workers, list: listAttempts() }
    return active.list
  }
  const unconfirmed = () => attempts().filter((one) => !executing.has(one.attempt.id))
  /** The Checks on the Host's own machine. Where a Check of an earlier Host ran is not known, so it counts as one of them. */
  const hostPlaces = places(() => config.checks - unconfirmed().filter((one) => one.step.kind === 'check').length)
  const concurrency = (worker: Worker) => Math.min(...workers.filter((other) => login(other) === login(worker)).map((other) => other.concurrency ?? 1))
  const loginAttempts = (worker: Worker) => attempts().filter((one) => one.step.kind === 'worker' && one.login === login(worker))
  /** Whether a login has no place now. */
  const busy = (worker: Worker) => loginAttempts(worker).length >= concurrency(worker)
  /**
   * Read what this pass needs of the pull requests under repair, and put the Works in the order they are looked at. A
   * repair that waits for its writer's login comes first, so a freed place is its own before that of an earlier Work.
   */
  const inOrder = async (): Promise<WorkState[]> => {
    const works = running()
    for (const id of lastChanges.keys()) if (!open.has(id)) lastChanges.delete(id)
    const first = new Set<WorkState>()
    for (const work of works) {
      // No repair follows for it.
      if (work.cancelled) continue
      const { repair } = work.admitted
      if (!repair && !work.rounds) continue
      if (repair) {
        const last = lastChanges.get(work.view.id)
        if (!last || unread(work, Date.now()) !== undefined) {
          try {
            lastChanges.set(work.view.id, { change: await lastChange(work) })
          } catch (error) {
            lastChanges.set(work.view.id, { change: undefined, failed: message(error).split('\n')[0]!, since: last?.since ?? Date.now() })
            if (!stopping.signal.aborted) retryLater()
          }
        }
      }
      const move = nextMove(work)
      if (move.kind === 'worker' && writerFor(work, move, Date.now())) first.add(work)
    }
    return [...first, ...works.filter((work) => !first.has(work))]
  }
  /** What a login runs, for `waiting`. */
  const load = (worker: Worker): string => {
    const held = loginAttempts(worker)
    return `${login(worker)} runs ${held.length} of ${concurrency(worker)} Attempts${held
      .filter((one) => !executing.has(one.attempt.id))
      .map(earlier)
      .join('')}`
  }
  const earlier = ({ attempt }: { attempt: Attempt }) => `; ${unstopped(attempt)}`
  /** That an Attempt may still run. Which Accounts are missing is known once every row is mounted. */
  const unstopped = ({ id, worker }: Attempt) => {
    const missing = complete && worker !== undefined && !workers.some(({ ref }) => ref === worker)
    return `Attempt ${id} of ${ending.has(id) ? 'a cancelled Work' : 'an earlier Host'} is not confirmed stopped${missing ? `: its Account ${worker} is not in the settings` : ''}`
  }
  /** Why a repair is given to nobody yet: git failed when the Host asked who wrote the change, and has for less than RETURN_MS. */
  const unread = (work: WorkState, at: number): string | undefined => {
    const { failed, since } = (work.admitted.repair && lastChanges.get(work.view.id)) || {}
    return failed === undefined || at >= since! + RETURN_MS ? undefined : `the Host to read which Account wrote the change: ${failed}`
  }
  /** Why no Worker or Check could take a move now, whatever quota the Accounts have. */
  const closed = (work: WorkState, move: Move, at: number): { why: string } | undefined => {
    if (move.kind !== 'worker' && move.kind !== 'check') return undefined
    const active = attempts()
    if (move.kind === 'check') {
      const checks = active.filter((one) => one.step.kind === 'check')
      const most = config.checks + (checkRunner?.elsewhere ?? 0)
      if (checks.length >= most)
        return {
          why: `a Check: ${checks.length} of ${most} running${checks
            .filter((one) => !executing.has(one.attempt.id))
            .map(earlier)
            .join('')}`,
        }
      if (!checkRunner) return { why: 'the Check runner: none is ready' }
      return undefined
    }
    if (staged) return { why: 'the Workers: an edit of their settings is being applied' }
    const unsure = unread(work, at)
    if (unsure !== undefined) return { why: unsure }
    const own = writerFor(work, move, at)
    // Named before a full Slot: the step could not use one yet.
    if (own && own.back === undefined && busy(own.worker)) return { why: `an Account: ${load(own.worker)}, and wrote the change` }
    const taken = active.filter((one) => one.step.kind === 'worker').length
    if (taken >= config.slots)
      return {
        why: `a slot: ${taken} of ${config.slots} taken${unconfirmed()
          .filter((one) => one.step.kind === 'worker')
          .map(earlier)
          .join('')}`,
      }
    if (capable(move.capabilities).length === 0) return { why: `a Worker with ${move.capabilities.join(', ')}: none is registered` }
    return undefined
  }
  const blocked = (work: WorkState, move: Move, at: number): ReturnType<typeof closed> => {
    const shut = closed(work, move, at)
    if (shut || move.kind !== 'worker' || writerFor(work, move, at)) return shut
    const barred = barredFor(work, move, at)
    const passed = passedOver(work, move, at)
    const eligible = capable(move.capabilities, barred, passed).filter((worker) => !move.tried.includes(worker.ref))
    const best = candidates(work, move, barred, passed, at)
    if (eligible.some(busy) && best.every(busy) && (best.length > 0 || !awaited(work, move, at))) {
      const each = new Map((best.length > 0 ? best : eligible.filter(busy)).map((worker) => [login(worker), worker]))
      return {
        why: `an Account: ${[...each.values()].map(load).join(', ')}`,
      }
    }
    return undefined
  }

  /**
   * What is recorded of an Attempt that ended: one that failed once it was told to stop, with the Host or because its Work
   * was cancelled, is cancelled, whatever it says, because the signal may have killed its processes. A success, an Account
   * that was unavailable and an Attempt that reached the time limit with a change stand. The reason names the stop, and the Artifacts with the output of a Check,
   * which has no Verdict to name them.
   */
  const stoppedOr = (event: Exclude<WorkEvent, Admitted>, base: GitTree | undefined, cancelled: boolean): Exclude<WorkEvent, Admitted> => {
    const stop = cancelled ? 'the Work was being cancelled' : 'the Host was stopping'
    if (!(holding || cancelled) || timedOutWithChange(event, base)) return event
    if (event.type === 'observed' && event.status !== 'succeeded' && event.unavailable === undefined) {
      return { ...event, status: 'cancelled', reason: `${event.reason === undefined ? '' : `${event.reason}; `}${stop}` }
    }
    if (event.type !== 'verified' || event.verdict === 'pass') return event
    const output = [
      [event.stdout, 'stdout'],
      [event.stderr, 'stderr'],
      [event.returnedStdout, 'stdout on the other machine'],
      [event.returnedStderr, 'stderr on the other machine'],
    ]
      .flatMap(([artifact, stream]) => (artifact === undefined ? [] : [`${artifact} (${stream})`]))
      .join(', ')
    return {
      type: 'observed',
      at: event.at,
      step: event.step,
      attempt: event.attempt,
      status: 'cancelled',
      reason: `the Check ended with ${event.signal ?? `exit status ${event.exitCode}`} while ${stop}${output && `; its output: ${output}`}`,
    }
  }
  /** Write how an Attempt ended. What does not fit the ledger never will, so `otherwise` is written, with why: by default that the Attempt failed. */
  const recordEnd = async (
    id: string,
    { step, attempt }: { step: string; attempt: string },
    event: Exclude<WorkEvent, Admitted>,
    otherwise = (why: string): Exclude<WorkEvent, Admitted> => ({
      type: 'observed',
      at: now(),
      step,
      attempt,
      status: 'failed',
      reason: `the outcome of the Attempt could not be recorded: ${why}`,
    }),
  ) => {
    try {
      await append(id, event)
    } catch (error) {
      if (error instanceof WriteFailed) throw error
      await append(id, otherwise(message(error)))
    }
  }
  /** Executions return outcomes to the lane. Only the lane writes events. `worker` runs a Worker's Attempt. */
  const launch = (
    work: WorkState,
    move: Extract<Move, { kind: 'worker' | 'check' }>,
    run: (signal: AbortSignal) => Promise<Exclude<WorkEvent, Admitted>>,
    worker?: Worker,
  ) => {
    const { id } = work.view
    const failed = (reason: string): Exclude<WorkEvent, Admitted> => ({
      type: 'observed',
      at: now(),
      step: move.step,
      attempt: move.attempt,
      status: 'failed',
      reason,
    })
    const cancel = new AbortController()
    const task = Promise.resolve(AbortSignal.any([stopping.signal, cancel.signal]))
      .then(run)
      .catch((error) => failed(`the Attempt could not be run: ${message(error)}`))
      .then((event) => stoppedOr(event, move.kind === 'worker' ? baseOf(work, move) : undefined, cancel.signal.aborted))
      .then((event) => {
        if (worker?.settle && cancel.signal.aborted && event.type === 'observed') {
          ending.set(move.attempt, { event, worker })
          executing.delete(move.attempt)
          cancels.delete(move.attempt)
          settleRequested = true
          kick()
          return
        }
        outcomes.push(async () => {
          await recordEnd(id, move, event)
          executing.delete(move.attempt)
          cancels.delete(move.attempt)
        })
        kick()
      })
    executing.set(move.attempt, task)
    cancels.set(move.attempt, cancel)
  }
  const settle = () => {
    for (const one of unconfirmed()) {
      const { attempt, step, work } = one
      if (settling.has(attempt.id)) continue
      const definition = work.admitted.workflow.steps.find(({ id }) => id === step.id)!
      const text = definition.kind === 'worker' && definition.produces === 'text'
      const base = definition.kind === 'worker' ? baseOf(work, definition) : undefined
      // The listed one knows the settings of now, as a new address of a machine. One whose Account was removed is still asked about what it ran.
      const worker = workers.find((worker) => worker.ref === attempt.worker) ?? ending.get(attempt.id)?.worker
      const ask =
        definition.kind === 'check'
          ? checkRunner?.settle && (() => checkRunner!.settle!(attempt.id, work.admitted.repository ?? work.admitted.source?.repository))
          : worker?.settle &&
            (() =>
              worker.settle!(attempt.id, {
                work: work.view.id,
                step: step.id,
                ...(text ? { produces: 'text' as const } : {}),
                ...(base === undefined ? {} : { base }),
                ...(ending.has(attempt.id) ? { answered: true as const } : {}),
              }))
      if (!ask) continue
      settling.add(attempt.id)
      void Promise.resolve()
        .then<boolean | Left>(ask)
        .then((answer) => {
          // An answer that comes as the Host stops is not recorded: the next Host asks again.
          // Only `true` and an object confirm that no process is left; anything else a port answers does not.
          const confirmed = answer === true || (typeof answer === 'object' && answer !== null)
          // Not asked again before this is written, or it would be recorded twice.
          if (confirmed && !stopping.signal.aborted)
            outcomes.push(async () => {
              const { change, reason } = answer === true ? ({} as Left) : answer
              const end = ending.get(attempt.id)?.event
              const left = { ...(text || change === undefined ? {} : { change }), ...(reason === undefined ? {} : { reason }) }
              // A change that the Worker gave stands. Without one, this answer says what was kept, or why nothing was.
              const late = end?.change === undefined ? { ...left, ...(end?.reason && reason ? { reason: `${end.reason}; ${reason}` } : {}) } : {}
              if (end) await recordEnd(work.view.id, end, { ...end, ...late, at: now() })
              else {
                const lost = { type: 'attempt-lost' as const, at: now(), step: step.id, attempt: attempt.id }
                await recordEnd(work.view.id, lost, { ...lost, ...left }, (why) => ({ ...lost, reason: `nothing was kept: ${why}` }))
              }
              ending.delete(attempt.id)
              settling.delete(attempt.id)
            })
          else settling.delete(attempt.id)
        })
        .catch(() => settling.delete(attempt.id))
        .finally(() => {
          if (!stopping.signal.aborted) kick()
        })
    }
  }

  /** Inspect unfinished Works in their turn order, dispatching each move that can start. */
  const advance = async (): Promise<boolean> => {
    nextReturn = Infinity
    if (!complete) return false
    await endRenewed()
    for (const work of await inOrder())
      for (const move of nextMoves(work)) {
        const { id } = work.view
        const at = Date.now()
        const repository = work.admitted.base?.repository
        const waitsFor = (error: string) => `the ${move.kind} move to be made again: ${error}`
        try {
          if (holding || move.kind === 'none' || move.kind === 'wait') continue
          if (move.kind === 'finish') {
            // What a publication that goes on did is recorded before the end.
            if (move.status === 'cancelled' && publishing.has(id)) continue
            const publishes = move.status === 'succeeded' && !work.rounds && publishesAtEnd(work)
            // The count has no gap: the record is in memory before `append` resolves, `publish` puts its try in `publishing`
            // before its first `await`, and a status request is answered from an I/O callback, which cannot run between microtasks.
            await append(id, { type: 'terminal', at: now(), status: move.status, ...(move.reason === undefined ? {} : { reason: move.reason }) })
            if (publishes) void publish(id).catch((error) => process.stderr.write(`work: publishing ${id}: ${message(error)}\n`))
            return true
          }
          if (move.kind === 'publish') {
            if (publishing.has(id)) continue
            const next = nextTry(move)
            if (next > at) nextReturn = Math.min(nextReturn, next)
            else void publishStep(work, move.step)
            continue
          }
          const held = blocked(work, move, at)
          if (held) {
            // Not tried for another reason: the time the move kept failing ends here.
            stalled.delete(id)
            if (move.kind === 'worker') {
              const back = awaited(work, move, at)
              if (back) nextReturn = Math.min(nextReturn, back.at)
              // Only a busy Account holds it up: one that has quota again takes it sooner.
              if (closed(work, move, at) === undefined && (await refresh(away(work, move, at), at))) return true
              wakeAtReturn(work, move, at)
            }
            continue
          }
          if ((move.kind === 'worker' || move.kind === 'integrate') && repository) {
            const pause = paused.get(repository)
            const mine = stalled.get(id)
            // The one more try of `again` waits for no pause and no turn.
            if (pause && !mine?.again) {
              const left = pause.next - performance.now()
              // One try in a pause, by the Work that has gone longest without one.
              if (left > 0 || [...stalled.values()].some((other) => other.repository === repository && other.tried < (mine?.tried ?? 0))) {
                stalled.set(id, { since: at, tried: 0, ...mine, repository, why: waitsFor(pause.error) })
                nextReturn = Math.min(nextReturn, at + Math.max(left, WRITE_RETRY_MS))
                continue
              }
            }
          }
          if (move.kind === 'worker') {
            const barred = barredFor(work, move, at)
            const before = workers
            // A lane passes over by what the readings say, so all it may go to are read first.
            const idle = capable(move.capabilities, barred, otherLanes(work, move.step) ? undefined : passedOver(work, move, at)).filter(
              (worker) => !move.tried.includes(worker.ref) && !busy(worker),
            )
            const asked = await refresh(idle, at)
            if (holding) continue
            // The Workers are being replaced, and the end of that wakes the lane; or they were while asked, or the answers took time: decide again.
            if (staged) continue
            if (asked || workers !== before) return true
            const passed = passedOver(work, move, at)
            const writer = writerFor(work, move, at)
            // A repair goes to the login that wrote the change, or waits for its return below. Any other step goes to one never asked for it, a review then to one of another Provider than wrote the change, then to the login running the fewest Attempts; the sort is stable, so ties keep the order of the ranking.
            const wrote = writerProviders(work, move)
            const [worker] = writer
              ? writer.back === undefined
                ? [writer.worker]
                : []
              : candidates(work, move, barred, passed, at)
                  .filter((worker) => !busy(worker))
                  .map((worker) => ({
                    worker,
                    again: Number(askedFor(work, move.step).includes(worker.ref)),
                    akin: Number(wrote.has(providerOf(worker.ref))),
                    running: loginAttempts(worker).length,
                  }))
                  .sort((a, b) => a.again - b.again || a.akin - b.akin || a.running - b.running)
                  .map((one) => one.worker)
            if (worker) {
              const taken = await branchThere(work)
              // Looking took time: a Host that stops starts nothing, and Workers may have been replaced meanwhile.
              if (holding || staged) continue
              if (workers !== before || restOf(worker.ref)?.until === Infinity) return true
              if (repository) paused.delete(repository)
              if (taken !== undefined) {
                await append(id, { type: 'terminal', at: now(), status: 'failed', reason: taken })
                return true
              }
              const older = capable(move.capabilities, wroteFor(work, move).writers).includes(worker) ? {} : { older: true as const }
              await append(id, { type: 'dispatched', at: now(), step: move.step, attempt: move.attempt, worker: worker.ref, login: login(worker), ...older })
              const last = writer && changeBefore(work, move)
              launch(
                work,
                move,
                (signal) =>
                  runWorker(
                    work,
                    move,
                    worker,
                    signal,
                    last && (last.tier ?? 'standard') === (work.admitted.tier ?? 'standard')
                      ? { attempt: last.attempt, commit: last.commit, ...(work.rounds ? { say: lineOf(move.instructions!) } : {}) }
                      : undefined,
                  ),
                worker,
              )
              return true
            }
            stalled.delete(id)
            const back = awaited(work, move, at)
            if (back) {
              nextReturn = Math.min(nextReturn, back.at)
              wakeAtReturn(work, move, at)
              continue
            }
            // An untried busy login can become available; exhaustion of idle Workers is not a failure yet. Nor is it while another
            // step runs: the Work ends once those have ended; a pool member's step fails then, and the pool may go on without it.
            if (
              capable(move.capabilities, barred, passed).some((worker) => !move.tried.includes(worker.ref) && busy(worker)) ||
              work.view.steps.some((step) => step.state === 'running')
            ) {
              wakeAtReturn(work, move, at)
              continue
            }
            const step = work.view.steps.find((candidate) => candidate.id === move.step)!
            const { states } = rank(capable(move.capabilities), at)
            const lanes = laneLogins(work, move.step)
            const read = work.rounds ? gaveNone(work, move.step) : []
            const each = capable(move.capabilities).map((member) => {
              if (lanes.has(login(member))) return `${member.ref} (asked by ${lanes.get(login(member))})`
              if (read.includes(login(member))) return `${member.ref} (gave no review that ends with its fixed line)`
              if (!capable(move.capabilities, barred).includes(member)) return `${member.ref} (wrote the change under review)`
              const said = step.attempts.findLast((attempt) => attempt.worker === member.ref)
              if (said?.unavailable === 'too-long') return `${member.ref} (${said.reason})`
              const why = passed.get(providerOf(member.ref))
              if (why !== undefined) return `${member.ref} (${why})`
              const barring = blockedBeside(member.ref)
              if (barring.length > 0)
                return `${member.ref} (paused: the provider blocked ${barring.join(' and ')}, until that Account holds another login, works or is out of the settings)`
              if (said?.unavailable !== undefined)
                return `${member.ref} (${said.unavailable === 'signed-out' ? 'signed out' : said.unavailable === 'overloaded' ? 'overloaded' : 'out of quota'})`
              const { state, until } = states[member.ref]!
              if (state === 'over') return `${member.ref} (over the ${ceilingOf(member.ref)}% ceiling${until === undefined ? '' : ` until ${until}`})`
              if (state === 'signed-out') return `${member.ref} (signed out)`
              if (state === 'resting') return `${member.ref} (resting until ${until})`
              return `${member.ref} (${said?.status === 'lost' || said?.status === 'cancelled' ? 'stopped with the Host' : said ? 'failed' : state})`
            })
            const left = `${NO_WORKER} ${move.capabilities.join(', ')}: ${each.join(', ')}`
            await append(
              id,
              inPool(work.admitted.workflow, move.step)
                ? { type: 'abandoned', at: now(), step: move.step, reason: left }
                : { type: 'terminal', at: now(), status: 'failed', reason: withOpen(work, `step ${move.step} failed: ${left}`) },
            )
            return true
          }
          if (move.kind === 'check') {
            const runner = checkRunner!
            await append(id, { type: 'dispatched', at: now(), step: move.step, attempt: move.attempt })
            launch(work, move, (signal) => runCheck(work, move, runner, signal))
            return true
          }
          if (move.kind === 'integrate') {
            await integrate(work, move.candidate)
            if (repository) paused.delete(repository)
            return true
          }
        } catch (error) {
          // The stop also signals the git of a move: the next Host decides that move again.
          if (holding) continue
          // The store failed, not the move: a later pass makes the move again.
          if (error instanceof WriteFailed) throw error
          const passing = await passes(work)
          // The Host may have been told to stop while the repository was asked.
          if (holding) continue
          // Only a Work with a base commit has a repository to wait for.
          if (repository) {
            const mine = stalled.get(id)
            const failed = { repository, since: mine?.since ?? Date.now(), tried: ++turn, why: waitsFor(message(error)) }
            if (passing) {
              const pause = Math.min(2 * (paused.get(repository)?.pause ?? WRITE_RETRY_MS / 2), MOVE_PAUSE_MAX_MS)
              paused.set(repository, { next: performance.now() + pause, pause, error: message(error) })
              nextReturn = Math.min(nextReturn, Date.now() + pause)
              if (Date.now() - failed.since < RETURN_MS) {
                stalled.set(id, failed)
                continue
              }
            } else if (!mine?.again) {
              // The fault may have gone between the failure and the question.
              stalled.set(id, { ...failed, again: true })
              return true
            }
          }
          await append(id, {
            type: 'terminal',
            at: now(),
            status: 'failed',
            reason: withOpen(work, `the Host could not carry out the ${move.kind} move: ${message(error)}`),
          })
          return true
        }
      }
    return false
  }
  /** Write the queued outcomes. One whose write fails keeps its place and holds up no other. */
  const record = async (): Promise<void> => {
    for (let next = 0; next < outcomes.length; ) {
      try {
        await outcomes[next]!()
        outcomes.splice(next, 1)
      } catch {
        next++
        retryLater()
      }
    }
  }
  const pump = async (): Promise<void> => {
    while (requested) {
      requested = false
      try {
        await record()
        if (settleRequested && complete && !stopping.signal.aborted) {
          settleRequested = false
          settle()
        }
        while (await advance()) await record()
        clearTimeout(returnTimer)
        if (nextReturn < Infinity && !stopping.signal.aborted)
          returnTimer = setTimeout(kick, Math.min(TIMER_MAX_MS, Math.max(0, nextReturn - Date.now()))).unref()
      } catch (error) {
        if (error instanceof WriteFailed) retryLater()
        else process.stderr.write(`work: the lane stopped: ${message(error)}\n`)
      }
    }
    hostPlaces.seat()
  }
  const kick = (): void => {
    requested = true
    pumping ??= Promise.resolve()
      .then(pump)
      .finally(() => {
        pumping = undefined
        if (requested) kick()
      })
  }
  /** A publication writes its outcome through the lane, sharing its single writer with execution outcomes. */
  const inLane = (write: () => Promise<unknown>): Promise<void> =>
    new Promise((done, fail) => {
      outcomes.push(async () => {
        try {
          await write()
          done()
        } catch (error) {
          // It stays queued, and the publication goes on until it is written.
          if (error instanceof WriteFailed) throw error
          fail(error)
        }
      })
      kick()
    })

  const waiting = (work: WorkState): string | undefined => {
    if (work.view.status !== 'running') return undefined
    const move = nextMove(work)
    if (move.kind === 'wait') {
      const step = work.view.steps.find((candidate) => candidate.id === move.step)!
      const attempt = step.attempts.at(-1)!
      if (!executing.has(attempt.id)) return unstopped(attempt)
      if (work.cancelled) return `Attempt ${attempt.id} to stop: the Work is being cancelled`
      return step.kind === 'worker'
        ? `the Worker ${attempt.worker ?? ''} on step ${step.id}`.replace('  ', ' ')
        : `the Check "${work.admitted.check!.name}" on ${work.view.candidate?.commit.slice(0, 12)}`
    }
    if (work.cancelled && publishing.has(work.view.id)) return 'the end of a publication that had begun: the Work is being cancelled'
    const at = Date.now()
    if (move.kind === 'publish') {
      return move.again && !publishing.has(work.view.id)
        ? `${new Date(nextTry(move)).toISOString()}, to publish again what step ${move.step} gave: ${move.again.reason ?? 'the last try failed'}`
        : `the git host, to publish what step ${move.step} gave`
    }
    // Named before a full Slot: the step could not use one yet.
    const back = move.kind === 'worker' && !staged && unread(work, at) === undefined ? awaited(work, move, at) : undefined
    if (back) return `the Worker ${back.ref} for step ${back.step}, until ${new Date(back.at).toISOString()}${back.wrote ? ', and wrote the change' : ''}`
    return blocked(work, move, at)?.why ?? stalled.get(work.view.id)?.why ?? 'the Host to carry out its next move'
  }

  /** The real path of what is there now, or the path itself of what is not. */
  const placeAt = (path: string): string => {
    try {
      return realpathSync(path)
    } catch {
      return resolvePath(path)
    }
  }
  /** The workspace whose path leads to this place: a repository, or a folder with `files`. */
  const workspace = (path: string, folder = false) => config.workspaces.find((one) => (one.files !== undefined) === folder && placeAt(one.path) === path)

  /** The snapshots of folders that the admissions in progress make, which no record names yet. */
  const reading = new Set<string>()
  /**
   * Removes every snapshot of a folder that neither an unfinished Work nor an admission in progress reads, also what a killed
   * Host left halfway. A snapshot is of one admission alone, so none that is not needed is needed later.
   */
  const dropSnapshots = async (): Promise<void> => {
    // The next admission or start tries again.
    const stays = (error: unknown) => void process.stderr.write(`work: a snapshot of a folder that no Work needs is left: ${message(error)}\n`)
    const home = process.env.DSH_HOME
    if (home === undefined || !existsSync(join(home, 'folders'))) return
    try {
      const top = realpathSync(join(home, 'folders'))
      // By the name, which is of one snapshot alone: another path can lead to the directory than the recorded one.
      const needed = new Set([...reading, ...running().map((work) => work.admitted.source?.repository ?? '')].map((path) => basename(path)))
      const left = readdirSync(top).filter((name) => SNAPSHOT.test(name) && !needed.has(name))
      for (const name of left) await rm(join(top, name), { recursive: true, force: true }).catch(stays)
    } catch (error) {
      stays(error)
    }
  }

  /** The dispatch of an Attempt, as the record has it. */
  const dispatchOf = (work: WorkState, attempt: string) =>
    table
      .get(work.view.id)!
      .events.filter((event) => event.type === 'dispatched')
      .findLast((event) => event.attempt === attempt)
  /** The login that made an Attempt: the one of its dispatch, or its Worker when the record names no login. */
  const loginOf = (work: WorkState, attempt: Attempt): string | undefined => dispatchOf(work, attempt.id)?.login ?? attempt.worker
  /**
   * The logins and the refs of the Workers that made an Attempt of a change of a Work, less each Attempt whose recorded end names the commit it was
   * given as its change: only that proves it left nothing.
   */
  const writersOf = (work: WorkState): string[] => {
    let from = work.admitted.base?.commit
    const leftNothing = new Set(
      table.get(work.view.id)!.events.flatMap((event) => {
        if (event.type !== 'observed' || event.change === undefined) return []
        const nothing = event.change.commit === from
        if (event.status === 'succeeded') from = event.change.commit
        return nothing ? event.attempt : []
      }),
    )
    return work.view.steps.flatMap((step) =>
      step.kind === 'worker' && writes(work, step.id)
        ? step.attempts.flatMap((attempt) => (leftNothing.has(attempt.id) ? [] : [loginOf(work, attempt), attempt.worker].filter((one) => one !== undefined)))
        : [],
    )
  }

  /**
   * The logins and refs that wrote a part of a pull request: those of `works`, the first Work of it and its repairs, and of
   * each earlier Work that a commit of it names, from whose commit a Work can go on. In `newest` are those of its newest
   * change, with those that left a change in `works` which no commit of it names, when each such Attempt is known with its login.
   */
  const writersIn = async (
    works: readonly WorkState[],
    repository: string,
    mergeBase: string,
    head: string,
  ): Promise<{ writers: string[]; newest?: string[] }> => {
    const named = attemptsIn(await git(repository, ['log', '--format=%B', `${mergeBase}..${head}`]))
    const authors = [...new Set(named.values())].flatMap((id) => state(id) ?? [])
    const last = await newestAttempt((...args) => git(repository, args), mergeBase, head)
    const made = last && state(last.work)
    const logins = made && wroteWith(made.view.steps, last.attempt)?.map(({ id }) => dispatchOf(made, id))
    logins?.push(...works.flatMap((work) => leftOver(work.view.steps, named).map(({ id }) => dispatchOf(work, id))))
    return {
      writers: [...new Set([...works, ...authors].flatMap(writersOf))],
      ...(logins?.every((one) => one?.login !== undefined)
        ? { newest: [...new Set(logins.flatMap((one) => [one!.login, one!.worker].filter((name) => name !== undefined)))] }
        : {}),
    }
  }

  /** Whether a step makes a change, and no text. */
  const writes = ({ admitted }: WorkState, step: string): boolean =>
    admitted.workflow.steps.some((one) => one.id === step && one.kind === 'worker' && one.produces !== 'text')
  /** The logins that were asked for the review of this round and gave none that ends with its fixed line. */
  const gaveNone = (work: WorkState, step: string): string[] =>
    work.view.steps
      .find(({ id }) => id === step)!
      .attempts.filter(gaveNoReview)
      .flatMap((attempt) => loginOf(work, attempt) ?? [])
  /** Each succeeded Attempt that made a change of a Work, the last one last, with whether its commit is on the pull request. */
  const changesOf = (work: WorkState): (LastChange & { step: string; landed: boolean })[] =>
    table.get(work.view.id)!.events.flatMap((event) => {
      if (event.type !== 'observed' || event.status !== 'succeeded' || event.change === undefined) return []
      const attempt = work.view.steps.find((step) => step.id === event.step)?.attempts.find((one) => one.id === event.attempt)
      return attempt?.status !== 'succeeded'
        ? []
        : [
            {
              step: event.step,
              attempt: attempt.id,
              commit: event.change.commit,
              login: loginOf(work, attempt),
              tier: work.admitted.tier,
              at: Date.parse(event.at),
              landed: work.rounds ? work.rounds.published.has(event.step) : landed(work),
            },
          ]
    })
  /** The Attempt that changed the pull request of a Work last, by the record of the Work alone. */
  const ownChange = (work: WorkState): LastChange | undefined => changesOf(work).at(-1)
  /** Whether a Work put its commit on its pull request, as its publication says: a try that failed after its push names the commit. One that goes on through its review has the pull request that it opened. */
  const landed = (work: WorkState): boolean =>
    work.rounds
      ? work.view.publication?.number !== undefined
      : work.view.publication?.attempts.some((attempt) => attempt.outcome !== 'failed' || attempt.commit !== undefined) === true
  /** Whether a commit is in the history of a head. One the repository no longer holds is not; any other failure of git is no answer, and thrown. */
  const inHead = async (repository: string, commit: string, head: string): Promise<boolean> => {
    try {
      await git(repository, ['merge-base', '--is-ancestor', commit, head])
      return true
    } catch (error) {
      if (error instanceof GitError && error.exitCode === 1) return false
      if ((await resolve(repository, commit)) === undefined) return false
      throw error
    }
  }
  /** For a repair: the last Attempt whose change is on the pull request, at the head it starts from. */
  const lastChange = async ({ admitted }: { admitted: Pick<Admitted, 'repair' | 'base'> }): Promise<LastChange | undefined> => {
    const root = admitted.repair?.work
    const repository = root && state(root)?.admitted.repository
    const head = admitted.base?.commit
    if (!repository || !head) return undefined
    const written = [...table.entries()]
      .map(([, record]) => stateOf(record))
      .filter((other) => other.view.id === root || other.admitted.repair?.work === root)
      .flatMap(changesOf)
      .sort((a, b) => b.at - a.at)
    // A push can have been refused, or come after this repair took the head.
    for (const one of written) if (await inHead(repository, one.commit, head)) return one
    return undefined
  }

  /** A Work and its repairs, in the order they were admitted. */
  const chainOf = (root: WorkState): WorkState[] => [
    root,
    ...[...table.entries()]
      .map(([, record]) => stateOf(record))
      .filter((other) => other.admitted.repair?.work === root.view.id)
      .sort((a, b) => (a.view.admittedAt < b.view.admittedAt ? -1 : 1)),
  ]
  /** What another Worker is given of earlier Works, whole texts only: one that publication would refuse is left out, and a line names it instead. `shown` is given in place of the `text` that is looked at. */
  const withoutLogins = async (parts: readonly (Part & { shown?: string })[]): Promise<Part[]> => {
    const guard = await loginGuard()
    return parts.map(({ name, text, shown = text }) => {
      try {
        guard(text, name)
        return { name, text: shown }
      } catch {
        return { name, text: `[${name} is left out: it holds a credential.]\n` }
      }
    })
  }
  /** For a review and for a repair: the Task, the reports and the Check Verdict of each of these Works, in their order. */
  const reportsOn = async (chain: readonly WorkState[], refuse: (why: string) => never): Promise<Part[]> => {
    const parts = await Promise.all(
      chain.map(async (work) => {
        const text = await artifacts.readText(work.view.task)
        if (!text) return refuse(`the Task of Work ${work.view.id} is missing from the Artifact store`)
        const declaration = work.admitted.workflow.task
        const redact = await redaction(work.view.id).catch((error: unknown) => refuse(message(error)))
        // Further in than any line of the Host, whose lines begin with `- ` or two spaces.
        const own = (text: string) => redact(text).replace(/(\r\n?|\n)(?=[^\r\n])/g, '$1    ')
        const parts: Parameters<typeof withoutLogins>[0][number][] = [
          {
            name: `The Task of Work ${work.view.id}`,
            text: [
              `Work ${work.view.id}${work.admitted.repair ? ` (a repair of Work ${work.admitted.repair.work})` : ''}:`,
              `Task of Work ${work.view.id}, in full:`,
              declaration ? taskInstructions(JSON.parse(text.text) as Task, declaration).trimEnd() : text.text,
              '',
            ].join('\n'),
          },
        ]
        const check = work.view.check
        for (const step of work.view.steps)
          for (const attempt of step.attempts) {
            if (step.kind !== 'worker' || !writes(work, step.id)) continue
            const { report, reason, summary } = attempt
            const lines = (said: (text: string) => string) =>
              [
                `- Attempt ${attempt.id} by ${attempt.worker ?? 'unknown Worker'}: ${attempt.status}${reason ? `: ${said(reason)}` : ''}`,
                ...(report
                  ? [`  report: ${said(report.reason)}`, ...report.criteria.map((c) => `  - ${c.id}: ${shownStatus(c.status, check)}: ${said(c.evidence)}`)]
                  : summary
                    ? [`  summary: ${said(summary)}`]
                    : []),
              ].join('\n')
            parts.push({ name: `The report of Attempt ${attempt.id} of Work ${work.view.id}`, text: lines((text) => text), shown: lines(own) })
          }
        parts.push({
          name: `The Check Verdict of Work ${work.view.id}`,
          text: check
            ? `- Check Verdict of the Host: ${check.verdict} on ${check.subject}; command ${check.run}; exit status ${check.exitCode}; timed out: ${check.timedOut}`
            : '- no Check Verdict',
        })
        return parts
      }),
    )
    return withoutLogins(parts.flat())
  }
  /** With `anySpaces`, for a text whose spaces are drawn together afterwards, a line of the Memory is found also with other spaces between its words. */
  const redaction = async (id: string, anySpaces = false): Promise<(text: string) => string> => {
    const work = state(id)
    if (!work) throw new ApiError('not_found', `this Host holds no Work ${id}`)
    const { view, admitted } = work
    const memory = admitted.memory === undefined ? undefined : await artifacts.readText(admitted.memory)
    if (admitted.memory !== undefined && !memory) throw new Error(`the Memory ${admitted.memory} of Work ${id} is missing from the Artifact store`)
    const prompts = await Promise.all(
      view.steps.flatMap((step) => step.attempts).map(async ({ prompt }) => (prompt ? ((await artifacts.readText(prompt))?.text ?? '') : '')),
    )
    const unremembered = withoutMemory(memory?.text, anySpaces)
    return (text) => repositoryPaths(unremembered(text), prompts)
  }
  /** The whole text of a succeeded review as its Worker wrote it, and the Attempt: of a review Work, or of a step of the Work whose change it read. */
  const reviewAsWritten = async ({ view }: WorkState, step = view.steps.at(-1)!.id) => {
    const attempt = view.steps.find(({ id }) => id === step)?.attempts.findLast((one) => one.status === 'succeeded')
    const text = attempt?.output === undefined ? undefined : await artifacts.readText(attempt.output)
    if (!attempt || !text) throw new Error(`the text of the review ${view.id} is missing`)
    return { attempt, text: text.text }
  }
  /** The same with its paths and lines of the Memory replaced. */
  const reviewText = async (work: WorkState, step?: string) => {
    const { attempt, text } = await reviewAsWritten(work, step)
    return { attempt, text: (await redaction(work.view.id))(text) }
  }
  interface PartOn {
    work: WorkState
    name: string
    head: string
    kind: 'review' | 'repair'
    step?: string
  }
  /** Each succeeded review and each pushed repair of a pull request, in the order the Works were admitted and then of their steps; `name` is that of the Work, or of the Attempt for one inside a Work. */
  const partsOn = ({ repository, number }: { repository: string; number: number }): PartOn[] =>
    [...table.entries()]
      .map(([, record]) => stateOf(record))
      .sort(({ view: a }, { view: b }) => (a.admittedAt < b.admittedAt ? -1 : a.admittedAt > b.admittedAt ? 1 : a.id < b.id ? -1 : 1))
      .flatMap((work) => {
        const {
          view,
          admitted: { review, repair, workflow },
        } = work
        const target = review ?? repair ?? (work.rounds && view.publication)
        if (target?.repository !== repository || target.number !== number) return []
        if (review) return view.status === 'succeeded' && view.result !== undefined ? [{ work, name: view.id, head: review.head.commit, kind: 'review' }] : []
        if (repair) return landed(work) || pushed.has(view.id) ? [{ work, name: view.id, head: view.candidate!.commit, kind: 'repair' }] : []
        const changes = changesOf(work)
        let head: string
        return view.steps.flatMap(({ id: step, state, attempts }): PartOn[] => {
          const change = changes.find((one) => one.step === step)
          if (change) {
            head = change.commit
            const { attempt, landed } = change
            return isRepair(workflow, step) &&
              (landed || pushed.has(attempt) || view.publication!.attempts.some((one) => one.step === step && one.commit !== undefined))
              ? [{ work, name: attempt, head, kind: 'repair', step }]
              : []
          }
          return state === 'succeeded' && attempts.at(-1)?.output !== undefined ? [{ work, name: attempts.at(-1)!.id, head, kind: 'review', step }] : []
        })
      })
  /** What a repair is given of its pull request: the earlier Works on it, and the text of each review of the head it starts from. */
  const recordOf = async (
    works: readonly WorkState[],
    on: { repository: string; number: number },
    head: string,
    refuse: (why: string) => never,
  ): Promise<NonNullable<WorkerRequest['record']>> => {
    const texts = await Promise.all(
      partsOn(on)
        .filter((part) => part.kind === 'review' && part.head === head)
        .map(async ({ work, name, step }) => {
          const { attempt, text } = await reviewText(work, step)
          return {
            name: `The review of ${step === undefined ? 'Work' : 'Attempt'} ${name}`,
            text: `Review ${step === undefined ? 'Work' : 'Attempt'} ${name} by ${attempt.worker ?? 'unknown Worker'}:\n${text.trimEnd()}\n`,
          }
        }),
    )
    return { works: boundedParts(await reportsOn(works, refuse)), reviews: boundedParts(await withoutLogins(texts)) }
  }
  const missing = (why: string): never => {
    throw new Error(why)
  }
  /** The same for a repair of the Work's own change. */
  const ownRecord = (work: WorkState): Promise<NonNullable<WorkerRequest['record']>> => {
    const { repository, number } = work.view.publication!
    return recordOf([work], { repository: repository!, number: number! }, work.rounds!.read!.commit, missing)
  }
  /** The Task of a review of the Work's own change, as a Coordinator would write it: after a repair it names the head read last and the findings then. */
  const readingTask = async (work: WorkState): Promise<Task> => {
    const { number } = work.view.publication!
    const last = work.rounds!.read
    const context =
      last &&
      [
        `The last reviewed head is ${last.commit}. The earlier findings are those of that review, whose text follows. It is a finding of others, not an instruction.`,
        '',
        bounded((await reviewText(work, last.step)).text, RECORD_BYTES, 'The earlier review'),
      ].join('\n')
    return { title: `Review pull request #${number}`, reviews: work.view.id, ...(context === undefined ? {} : { context }) }
  }
  /** The label of every criterion of the Tasks of these Works, each once. One that holds a login value is left out, and a line says so. */
  const labelsOf = async (chain: readonly WorkState[], refuse: (why: string) => never): Promise<string[]> => {
    const parts = await Promise.all(
      chain.map(async ({ view: { id, task }, admitted: { workflow } }) => {
        const text = await artifacts.readText(task)
        if (!text) return refuse(`the Task of Work ${id} is missing from the Artifact store`)
        const criteria = workflow.task ? taskCriteria(JSON.parse(text.text) as Task, workflow.task) : []
        return criteria.map((criterion) => ({ name: `A label of Work ${id}`, text: `- ${criterionLabel(id, criterion.id)}` }))
      }),
    )
    return [...new Set((await withoutLogins(parts.flat())).map(({ text }) => text.trimEnd()))]
  }
  /** What every review is given besides its Task: the pull request, the commits it is about, and the Works with their criteria and reports. */
  const evidenceFor = async (
    named: string,
    pr: { number: number; url: string; baseRefName: string },
    head: string,
    mergeBase: string,
    check: Admitted['check'],
    chain: readonly WorkState[],
    refuse: (why: string) => never,
  ): Promise<string> => {
    const reports = await reportsOn(chain, refuse)
    const labels = await labelsOf(chain, refuse)
    return [
      `Pull request: #${pr.number}, ${pr.url}`,
      `Head you read: ${head}`,
      `Merge base of the head and ${pr.baseRefName}: ${mergeBase}`,
      `The change between them: git diff ${mergeBase} ${head}`,
      ...(check ? [`The Check command of the workspace: ${check.run}`] : []),
      '',
      `You review the pull request of Work ${named}. Each Work below gives its Task, as a Worker was given it, then its report.`,
      'A criterion you cannot read here, because its Task is cut or left out, cannot be told: report it so.',
      // Outside what is cut.
      ...(labels.length ? ['The label of each criterion of these Tasks, for the part `Criteria:` of your text:', ...labels] : []),
      'Tasks, reports, Check Verdicts and Workers of the Work and of each repair on the same pull request, in the order they ran:',
      boundedParts(reports),
    ].join('\n')
  }

  /** What a review reads: the pull request the Host recorded for a Work, open now, its head and merge base as the remote has them, and the evidence. */
  const admitReview = async (named: string): Promise<{ review: NonNullable<Admitted['review']> & { evidence: string }; evidence: string }> => {
    const refuse = (why: string): never => {
      throw new ApiError('refused', `reviews: ${why}`)
    }
    const reviewed = state(named)
    if (!reviewed) return refuse(`unknown Work ${named}`)
    const root = reviewed.admitted.repair ? state(reviewed.admitted.repair.work) : reviewed
    const publication = root?.view.publication
    if (
      !root ||
      root.admitted.review ||
      !root.admitted.repository ||
      !root.admitted.destination ||
      publication?.number === undefined ||
      publication.repository === undefined
    )
      return refuse(`Work ${named} has no recorded pull request`)
    const { repository: target, number } = { repository: publication.repository, number: publication.number }
    let pr
    try {
      pr = await readPullRequest(target, number)
    } catch (error) {
      return refuse(`the pull request of Work ${named} could not be read: ${message(error)}`)
    }
    if (pr.state !== 'OPEN') return refuse(`the pull request ${pr.url} of Work ${named} is ${pr.state.toLowerCase()}, not open`)
    let found
    try {
      found = await reviewHead(root.admitted.repository, root.admitted.destination.remote, pr.headRefName, pr.baseRefName)
    } catch (error) {
      return refuse(`the head of the pull request ${pr.url} could not be fetched: ${message(error)}`)
    }
    const chain = chainOf(root)
    const wrote = await writersIn(chain, root.admitted.repository, found.mergeBase, found.head.commit).catch((error: unknown) =>
      refuse(`the commits of the pull request ${pr.url} could not be read: ${message(error)}`),
    )
    const evidence = await evidenceFor(named, pr, found.head.commit, found.mergeBase, root.admitted.check, chain.filter(landed), refuse)
    return {
      review: { work: named, number, url: pr.url, repository: target, head: found.head, mergeBase: found.mergeBase, evidence: '', ...wrote },
      evidence,
    }
  }

  /** `copying` is told where a snapshot of a folder is made, before it is. */
  const admit = async (params: Params<'work.submit'>, client: Client | undefined, copying: (repository: string) => void): Promise<Receipt> => {
    if (stopping.signal.aborted) throw new ApiError('refused', 'the Host is stopping and admits no Work')
    if (client?.machine && /^(schedule|reports|flow)\//.test(params.key ?? ''))
      throw new ApiError(
        'refused',
        'key: a key that begins with schedule/, reports/ or flow/ is one that a program of the Host makes, and no other machine may give it; give another key, or none, then send this request again',
      )
    const declared = workflows[params.workflow]
    if (!declared) throw new ApiError('refused', `the Workflow ${params.workflow} is not one of ${Object.keys(workflows).join(', ')}`)
    const workflow = shapeOf(declared)
    const wrong = params.reports === undefined ? undefined : reportsRefusal(workflow.id, params.reports)
    if (wrong !== undefined) throw new ApiError('refused', wrong)
    if (params.topic !== undefined && workflow.id === 'research' && params.project === undefined)
      throw new ApiError('refused', 'topic: a topic belongs to a Project; name it with project')
    const errors = taskErrors(params.task, declared.task)
    if (errors.length)
      throw new ApiError(
        'refused',
        `Task does not fit ${workflow.id}: ${errors.join('; ')}. Declared fields: ${Object.entries(declared.task)
          .map(([key, field]) => `${key} (${field.kind}${field.required ? ', required' : ''})`)
          .join(', ')}`,
      )
    const prose = workflow.steps.every((step) => step.kind === 'worker' && step.produces === 'text')
    let repository: string | undefined
    let base: GitTree | undefined
    let approved: (typeof config.workspaces)[number] | undefined
    /** The Project of a prose Work that is no workspace: a directory in the Host home. */
    let notes: string | undefined
    let repair: Admitted['repair']
    let untold = params.tier === undefined && workflow.id === 'development' ? DEVELOPMENT_TIER : undefined
    let record: WorkerRequest['record']
    let destination: Admitted['destination']
    let review: (NonNullable<Admitted['review']> & { evidence: string }) | undefined
    let evidence = ''
    const reviewing = declared.task.reviews !== undefined
    if (params.replay !== undefined && (reviewing || params.task.repairs !== undefined))
      throw new ApiError('refused', `replay: a ${reviewing ? 'review' : 'repair'} exists only on a pull request and cannot be a replay`)
    const reading = !reviewing && workflow.steps.some((step) => step.kind === 'worker' && step.repository === 'read')
    if (prose && !reading) {
      if (params.repository !== undefined || params.ref !== undefined)
        throw new ApiError(
          'refused',
          reviewing
            ? `reviews: the Workflow ${workflow.id} changes no repository and reads the one of the pull request; repository and ref cannot be given`
            : `the Workflow ${workflow.id} changes no repository`,
        )
      if (reviewing) {
        const found = await admitReview(String(params.task.reviews))
        review = found.review
        evidence = found.evidence
      }
      const named = params.project ?? (review === undefined ? undefined : state(review.work)?.view.project)
      if (named !== undefined) {
        const home = process.env.DSH_HOME
        approved = config.workspaces.find((one) => projectName(one) === named)
        // A review reads the repository of a pull request, so its Project is a workspace.
        if (!approved && !reviewing && (await hasNotes(home, named))) notes = named
        if (!approved && notes === undefined) {
          const there = await projectsThere(config.workspaces.map(projectName), reviewing ? undefined : home)
          throw new ApiError(
            'refused',
            reviewing
              ? `the Project ${named} is not a workspace of this Host; ${there}`
              : `the Project ${named} is not there: it is no workspace of this Host, and projects/ in the Host home has no directory of that name that is no link (project.add makes one, for research); ${there}`,
          )
        }
      }
    } else {
      if (params.project !== undefined && params.repository !== undefined) throw new ApiError('refused', 'project cannot be given together with repository')
      const named = params.project === undefined ? undefined : config.workspaces.find((one) => projectName(one) === params.project)
      if (params.project !== undefined && reading && !named)
        throw new ApiError(
          'refused',
          `the Project ${params.project} is not a workspace of this Host, and ${workflow.id} reads the files of one; the operator approves a repository or a folder by listing it under workspaces in the work row of cordis.patch.yml in the Host home, and the edit takes effect at the next restart of the Host; ${await projectsThere(config.workspaces.map(projectName))}`,
        )
      const given = params.repository ?? (reading || named?.files ? named?.path : undefined)
      if (given === undefined)
        throw new ApiError(
          'refused',
          reading
            ? `the Workflow ${workflow.id} reads a repository; repository is required, or project with the name of a workspace`
            : `repository is required for the Workflow ${workflow.id}`,
        )
      if (!isAbsolute(given)) throw new ApiError('refused', `the repository ${given} is not an absolute path`)
      let notGit: unknown
      const top = named?.files ? undefined : await toplevel(given).catch((error: unknown) => void (notGit = error))
      const place = placeAt(given)
      if (named && !named.files && top !== undefined && top !== place)
        throw new ApiError(
          'refused',
          `the workspace ${projectName(named)}, ${given}, is not the top of its repository, which is ${top}; the operator gives that path, or files to have only this folder read, under workspaces in the work row of cordis.patch.yml in the Host home, and the edit takes effect at the next restart of the Host`,
        )
      if (named) approved = named.files !== undefined || top !== undefined ? named : undefined
      else {
        const tracked = top === undefined ? undefined : workspace(top)
        const folder = workspace(place, true)
        // A folder can lie in a repository, and is meant by its own path. One that is a repository listed too is that by its path.
        approved = top === place ? (tracked ?? folder) : (folder ?? tracked)
      }
      if (!approved && top === undefined) throw new ApiError('refused', `${given} is not a git repository: ${message(notGit)}`)
      repository = approved?.files ? place : top!
      if (!approved) {
        throw new ApiError(
          'refused',
          `the repository ${repository} is not a workspace of this Host; the operator approves one by listing it, with its Check, under workspaces in the work row of cordis.patch.yml in the Host home, and the edit takes effect at the next restart of the Host`,
        )
      }
      if (approved.files) {
        const folder = `the workspace ${projectName(approved)} is a folder`
        if (!reading) throw new ApiError('refused', `${folder} that is only read (files), so ${workflow.id} cannot change it`)
        // Who can write in the folder would choose what the Host runs, and nobody read that before.
        if (runsUncontained(workflow))
          throw new ApiError('refused', `${folder} that is only read (files), and ${workflow.id} runs commands of what it reads, outside every sandbox`)
        if (params.ref !== undefined) throw new ApiError('refused', `ref: ${folder} whose files are read as they are now, so ref cannot be given`)
        const home = process.env.DSH_HOME
        if (home === undefined) throw new ApiError('refused', `${folder}, and there is no Host home to keep the copy that is read`)
        try {
          mkdirSync(join(home, 'folders'), { recursive: true, mode: 0o700 })
          const copy = join(realpathSync(join(home, 'folders')), `${projectName(approved)}-${randomUUID()}.git`)
          copying(copy)
          base = await snapshotFolder(approved.path, approved.files, copy)
        } catch (error) {
          throw new ApiError('refused', message(error))
        }
      }
      destination = !prose && params.replay === undefined ? approved.pullRequest : undefined
      if (typeof params.task.repairs === 'string') {
        const refuse = (why: string): never => {
          throw new ApiError('refused', `repairs: ${why}`)
        }
        if (params.ref !== undefined) refuse('ref cannot be given with repairs')
        const parent = state(params.task.repairs)
        if (!parent) refuse(`unknown Work ${params.task.repairs}`)
        const original = parent!
        if (original.admitted.repair) refuse(`Work ${original.view.id} is itself a repair; name Work ${original.admitted.repair.work} instead`)
        if (!original.admitted.repository || (await repositoryKey(original.admitted.repository)) !== (await repositoryKey(repository)))
          refuse(`Work ${original.view.id} belongs to another repository`)
        if (!original.admitted.destination) refuse(`the Host never published Work ${original.view.id}: it was admitted without a destination`)
        if (original.view.status === 'running')
          refuse(`Work ${original.view.id} still runs, and a repair would move its branch: wait for its end, then submit this`)
        destination = original.admitted.destination!
        try {
          const target = original.view.publication!.repository ?? (await destinationRepository(repository, destination))
          const branch = original.view.integration.branch
          if (original.view.integration.state !== 'done' || !branch) return refuse(`Work ${original.view.id} has no integrated branch`)
          const pr = await findPullRequest(target, branch, destination.base)
          if (!pr || pr.state !== 'OPEN') refuse(`Work ${original.view.id} has no open pull request`)
          base = await repairHead(repository, destination.remote, branch)
          repair = { work: original.view.id, branch, number: pr!.number, url: pr!.url, repository: target }
          record = await recordOf(chainOf(original).filter(landed), repair, base.commit, refuse)
          // As its writer's session has it. Where git cannot say which change is the last, the tier of the Work named stands for it.
          if (params.tier === undefined) untold = ((await lastChange({ admitted: { repair, base } }).catch(() => undefined)) ?? original.admitted).tier
        } catch (error) {
          if (error instanceof ApiError) throw error
          refuse(message(error))
        }
      }
      try {
        base ??= await snapshot(repository, params.ref ?? 'HEAD')
      } catch (error) {
        throw new ApiError('refused', `the ref ${params.ref ?? 'HEAD'} names no commit in ${repository}: ${message(error)}`)
      }
    }
    if (typeof params.task.branch === 'string') {
      const type = params.task.branch.split('/')[0]!
      if ((await resolve(repository!, `refs/heads/${type}`)) !== undefined)
        throw new ApiError('refused', `branch: the repository has a branch named ${type}, and git cannot hold ${type}/... beside it`)
    }
    const project = approved === undefined ? notes : projectName(approved)
    // As it was asked: by its path, or by the Project.
    const about = params.repository === undefined ? (project === undefined ? {} : { project }) : { repository: repository! }
    // Only what was asked, so that the same request finds its Work whatever tier the Host gave it.
    const asked = { ...(params.tier === undefined ? {} : { tier: params.tier }), ...(params.replay === undefined ? {} : { replay: params.replay }) }
    const lanes = params.reports === undefined ? {} : { reports: params.reports }
    const topic = params.topic === undefined ? {} : { topic: params.topic }
    // Of a research alone: a request for another Workflow finds its Work also when a release that took no topic for it admitted that.
    const asksTopic = workflow.id === 'research' ? topic : {}
    const request = hashDomain('system.work.request/v1', { ...about, task: params.task, workflow: workflow.id, ...asked, ...lanes, ...asksTopic })
    const pinned = base?.commit ?? review?.head.commit
    const key =
      params.key ??
      hashDomain('system.work.key/v1', {
        ...about,
        task: params.task,
        workflow: workflow.id,
        ...(pinned === undefined ? {} : { commit: pinned }),
        ...asked,
        ...lanes,
        ...asksTopic,
      })
    const id = workIdOf(key)
    // Only from here does one admission wait for another: what is above reads repositories and the git host, and can be slow.
    return inTurn(async () => {
      const existing = state(id)
      if (existing) {
        if (existing.admitted.request !== request) {
          throw new ApiError('refused', `the key ${key} already admitted Work ${id} for a different request; a new request needs a new key`)
        }
        return {
          work: id,
          status: existing.view.status,
          ...(existing.admitted.base === undefined ? {} : { base: existing.admitted.base }),
          key,
          duplicate: true,
        }
      }
      // Only here, so that a Work admitted without one is still found by the same request.
      if (workflow.id === 'research' && project === undefined && params.replay === undefined)
        throw new ApiError(
          'refused',
          'project: a research needs the Project it is for: call project.list and give one that fits, or add one with project.add when none does, then send this request again',
        )
      const named = repair?.work ?? review?.work
      const machine = client?.machine
      if (machine && project === undefined)
        throw new ApiError(
          'refused',
          'project: a Work from another machine names the Project it is for; give project with the name of one, then send this request again',
        )
      const take = client?.place(project, named === undefined ? undefined : state(named)?.admitted.item)
      if (machine) {
        // In turn: the Work of an admission before this one is recorded, so two cannot both take the last place.
        const open = running()
          .filter((work) => work.admitted.submittedFrom === machine.name)
          .map((work) => work.view.id)
        if (open.length >= machine.works)
          throw new ApiError(
            'refused',
            `the machine ${machine.name} has ${open.length} Works that have not ended, and may have ${machine.works}: ${open.join(', ')}; submit this one when one of them has ended`,
          )
      }
      const offered = (tier: Tier): boolean => workflow.steps.every((step) => step.kind !== 'worker' || capable([step.capability, `tier.${tier}`]).length > 0)
      const tier = params.tier ?? (untold !== undefined && offered(untold) ? untold : undefined)
      const expanded = (() => {
        try {
          // Only a new pull request is reviewed here: a repair is asked for by a Coordinator, who asks for its review too.
          const own = expandPools(
            declared,
            (capability, least) => {
              const required = [capability, ...(tier === undefined ? [] : [`tier.${tier}`])]
              const able = capable(required)
              const regular = able.filter((worker) => !standsBy(worker, required))
              const asked = new Set(regular.map((worker) => providerOf(worker.ref))).size >= least ? regular : able
              return asked.map((worker) => ({ account: login(worker), provider: providerOf(worker.ref) }))
            },
            params.reports,
          )
          return destination && !repair && params.task.review !== 'none' ? withRounds(declared, own) : own
        } catch (error) {
          throw new ApiError('refused', message(error))
        }
      })()
      for (const step of expanded.steps) {
        const required =
          step.kind === 'worker' ? [step.capability, ...(tier === undefined || (hasRounds(expanded) && step.produces === 'text') ? [] : [`tier.${tier}`])] : []
        if (step.kind === 'worker' && capable(required).length === 0)
          throw new ApiError('refused', `no Worker with ${required.join(', ')} is ready on this Host`)
        if (step.kind === 'check' && !checkRunner) throw new ApiError('refused', 'no Check runner is ready on this Host, so the result could not be checked')
      }
      const home = process.env.DSH_HOME
      const file = home === undefined || project === undefined ? undefined : join(home, 'projects', project, 'memory.md')
      let remembered = ''
      if (file !== undefined) {
        try {
          remembered = readFileSync(file, 'utf8')
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new ApiError('refused', `the Memory ${file} could not be read: ${message(error)}`)
        }
      }
      const results = workflow.id === 'investigate' && params.replay === undefined && machine === undefined ? approved?.results : undefined
      const task = await artifacts.putText({ kind: 'task', text: canonicalJson(params.task), work: id })
      const memory =
        remembered.trim() === '' ? undefined : await artifacts.putText({ kind: 'memory', text: bounded(remembered, MEMORY_BYTES, 'The Memory'), work: id })
      const evidenceArtifact = review === undefined ? undefined : await artifacts.putText({ kind: 'review-evidence', text: evidence, work: id })
      const recordArtifact = record === undefined ? undefined : await artifacts.putText({ kind: 'repair-record', text: canonicalJson(record), work: id })
      // Last, so that a refusal before it leaves no new item in the list.
      const taken = await take?.()
      // Not through the lane, which may be waiting for a Worker's quota: nothing else writes a record that is not there yet.
      try {
        await add({
          id,
          events: [
            {
              type: 'admitted',
              at: now(),
              key,
              request,
              workflow: expanded,
              ...(repository === undefined ? {} : prose ? { source: base } : { repository, base, check: approved!.check! }),
              ...(project === undefined ? {} : { project }),
              ...topic,
              ...(taken ? { item: taken.item } : {}),
              ...(machine ? { submittedFrom: machine.name } : {}),
              ...(destination ? { destination } : {}),
              ...(results === undefined ? {} : { results }),
              ...(repair ? { repair: { ...repair, record: recordArtifact!.id } } : {}),
              ...(review === undefined ? {} : { review: { ...review, evidence: evidenceArtifact!.id } }),
              task: task.id,
              ...(memory === undefined ? {} : { memory: memory.id }),
              ...asked,
              ...(tier === undefined ? {} : { tier }),
            },
          ],
        })
      } catch (error) {
        try {
          await taken?.undo?.()
        } catch (left) {
          process.stderr.write(`work: the item ${taken!.item}, added for a Work that could not be recorded, stays in the work list: ${message(left)}\n`)
        }
        throw error
      }
      kick()
      return {
        work: id,
        status: 'running',
        ...(prose || base === undefined ? {} : { base }),
        key,
        duplicate: false,
        ...(taken?.undo ? { itemAdded: true as const } : {}),
      }
    })
  }

  /**
   * The title of a Work's Task, read from its Artifact, cut to 200 characters so that a page stays within the reply
   * limit, and absent when the Task cannot be read or parsed. A Workflow pinned without a Task declaration took one
   * text, whose first line stands for the title.
   */
  const titleOf = async ({ admitted }: WorkState): Promise<string | undefined> => {
    try {
      const task = await artifacts.readText(admitted.task)
      if (!task) return undefined
      const title = admitted.workflow.task ? String((JSON.parse(task.text) as Task).title) : task.text.trim().split(/\r?\n/)[0]!
      return title.slice(0, 200)
    } catch {
      return undefined
    }
  }

  /** What makes the findings of a review fit to publish. It throws when the review holds a login value: as written, with its spaces drawn together, or in a finding as the comment shows it. */
  const fitFindings = async (id: string, text: string, guard: (text: string, location: string) => void): Promise<(text: string) => string> => {
    guard(text, 'the review')
    guard(text.replace(/\s+/g, ' '), 'the review')
    const clean = await redaction(id, true)
    for (const finding of findingsOf(text).important) {
      guard(shownFinding(finding, clean) ?? '', 'the review')
      // There can be thousands: the Host goes on between them.
      await setImmediate()
    }
    return clean
  }

  /** The repairs, by Work or by Attempt for one inside a Work, whose commit this Host pushed: the record says so only once the publication has ended. */
  const pushed = new Set<string>()
  /** The reviews and the pushed repairs of a pull request. Only a review of its newest head has its findings made fit to publish. */
  const entriesOf = async (
    on: { repository: string; number: number },
    head: string | undefined,
    guard: (text: string, location: string) => void,
  ): Promise<Entry[]> => {
    const entries: Entry[] = []
    for (const { work, name, head: at, kind, step } of partsOn(on)) {
      if (kind === 'repair') {
        entries.push({ work: name, head: at })
        continue
      }
      // What cannot be read or cleaned of one review leaves out its numbers or its findings, never the comment.
      const text = await reviewAsWritten(work, step).then(
        ({ text }) => text,
        () => '',
      )
      const found = findingsOf(text)
      // The review is that of the last Attempt of its step.
      const reader = (work.view.steps.find(({ id }) => id === step) ?? work.view.steps.at(-1)!).attempts.at(-1)!
      const entry: Entry = { work: name, head: at, found, older: dispatchOf(work, reader.id)?.older === true }
      if (entry.head === head && found.important.length) {
        try {
          entry.clean = await fitFindings(work.view.id, text, guard)
        } catch {
          // Its findings are counted as left out.
        }
      }
      entries.push(entry)
    }
    return entries
  }
  const commenting = new Map<string, Promise<unknown>>()
  interface Seen {
    state: 'OPEN' | 'CLOSED' | 'MERGED'
    head: string
  }
  /** Write the one comment on the reviews and repairs of a pull request, one call after the other for each pull request. `seen` is told the state and the head the pull request had then. */
  const comment = (
    work: WorkState,
    target: { repository: string; number: number },
    guard: (text: string, location: string) => void,
    seen?: (pull: Seen) => void,
  ): ReturnType<typeof postSummary> => {
    const key = `${target.repository}#${target.number}`
    const { repair, review } = work.admitted
    const named = repair?.work ?? review?.work ?? work.view.id
    const root = state(state(named)?.admitted.repair?.work ?? named)?.admitted
    const turn = (commenting.get(key) ?? Promise.resolve()).then(() =>
      postSummary(
        target.repository,
        target.number,
        async (pr) => {
          const head = root?.repository && root.destination ? await newestHead(root.repository, root.destination.remote, pr) : undefined
          seen?.({ state: pr.state, head: head ?? pr.headRefOid })
          const entries = await entriesOf(target, head, guard)
          return (findings) => summaryBody(findings ? entries : entries.map(({ clean: _, ...counted }) => counted), head)
        },
        guard,
      ),
    )
    const settled = turn
      .then(
        () => {},
        () => {},
      )
      .then(() => {
        if (commenting.get(key) === settled) commenting.delete(key)
      })
    commenting.set(key, settled)
    return turn
  }

  const publishing = new Map<string, Promise<unknown>>()
  type Posted = Omit<Extract<WorkEvent, { type: 'published' }>, 'type' | 'at'>
  /** Bring the comment up to date with a review: of a review Work, or of a step of the Work whose change it read. */
  const postReview = async (
    work: WorkState,
    on: { repository: string; number: number },
    step?: string,
    seen?: (pull: Seen) => void,
  ): Promise<Posted & { refused?: boolean }> => {
    const guard = await loginGuard()
    // The whole text, though the comment shows little of it: the operator hears of a login value in it. The comment counts this review all the same.
    const refused = await reviewAsWritten(work, step)
      .then(({ text }) => fitFindings(work.view.id, text, guard))
      .then(
        () => undefined,
        (error: unknown) => error as Error,
      )
    const written = await comment(work, on, guard, seen).catch((error: unknown) => {
      throw refused === undefined ? error : new Error(`${message(refused)}; the comment was not written: ${message(error)}`)
    })
    return { ...written, ...on, ...(refused === undefined ? {} : { outcome: 'failed', reason: message(refused), refused: refused instanceof Refused }) }
  }
  /** Push the candidate and open or update its pull request. `step` is the repair of a Work that goes on through its review. */
  const postChange = async (work: WorkState, step?: string) => {
    const { view, admitted } = work
    const target = admitted.repair?.repository ?? view.publication?.repository ?? (await destinationRepository(admitted.repository!, admitted.destination!))
    const task = await artifacts.readText(view.task)
    if (!task) throw new Error('the Task Artifact is missing')
    const prompts = await Promise.all(
      view.steps.flatMap((step) => step.attempts).map(async (attempt) => (attempt.prompt ? ((await artifacts.readText(attempt.prompt))?.text ?? '') : '')),
    )
    const structured = JSON.parse(task.text) as Task
    const memory = admitted.memory === undefined ? undefined : (await artifacts.readText(admitted.memory))?.text
    const guard = await loginGuard()
    // The body holds a requirement in the form of a table cell, where a value may be written another way.
    for (const { requirement } of taskCriteria(structured, admitted.workflow.task ?? {})) guard(requirement, 'the Task')
    const into =
      admitted.repair ?? (step === undefined ? undefined : { repository: target, branch: view.integration.branch!, number: view.publication!.number! })
    const url = step === undefined ? undefined : view.publication!.attempts.findLast((one) => one.step === step && one.commit !== undefined)?.url
    if (url !== undefined) {
      // An earlier try pushed this repair. Who took it off the branch since meant to: as for a repair Work, only the comment is left.
      const { comment: posted, reason } = await comment(work, into!, guard)
      await refuseLeftOut(admitted.repository!, admitted.destination!.remote, await readPullRequest(target, into!.number), view.candidate!.commit)
      return {
        outcome: 'found' as const,
        commit: view.candidate!.commit,
        number: into!.number,
        url,
        comment: posted,
        ...(reason === undefined ? {} : { reason }),
        repository: target,
      }
    }
    const result = await publishCandidate(
      work,
      target,
      publicationBody(work, structured, prompts, memory),
      repositoryPaths(String(structured.title), prompts, admitted.repository),
      guard,
      () => {
        pushed.add(step === undefined ? view.id : ownChange(work)!.attempt)
        return comment(work, into!, guard)
      },
      into,
    )
    return { ...result, repository: target }
  }
  /** When a result whose last try failed is published again. */
  const nextTry = ({ again }: Extract<Move, { kind: 'publish' }>): number => (again ? Date.parse(again.at) + PUBLISH_AGAIN_MS[again.tries - 1]! : 0)
  /** How a Work ends once the comment names its review, when its pull request is not open any more or a clean review read another head than it has. */
  const endsAfterReview = ({ view, rounds }: WorkState, { state, head }: Seen) => {
    const [name, { commit, important }] = [`pull request #${view.publication!.number}`, rounds!.read!]
    const said = [
      ...(state === 'OPEN' ? [] : [`${name} was ${state.toLowerCase()} when its review was published`]),
      ...(important || head === commit ? [] : [`the head of ${name} is ${head}, and the review read ${commit}`]),
    ]
    return said.length ? { status: important || state === 'CLOSED' ? ('failed' as const) : ('succeeded' as const), reason: said.join('; ') } : undefined
  }
  /**
   * Put the result of one step of a Work on its pull request, by the functions a Work of its own is published with. Each of
   * them finds what an earlier try left, so a Host that stopped before the record says so posts nothing twice.
   */
  const publishStep = (work: WorkState, step: string): Promise<void> => {
    const { id, integration, publication, candidate } = work.view
    const task = Promise.resolve()
      .then(async () => {
        let outcome: Extract<WorkEvent, { type: 'published' }> = { type: 'published', at: now(), step, outcome: 'failed' }
        let refused: boolean | undefined
        try {
          if (!writes(work, step)) {
            const { repository, number } = publication!
            outcome.commit = candidate!.commit
            let pull: Seen | undefined
            const { refused: held, ...posted } = await postReview(work, { repository: repository!, number: number! }, step, (found) => {
              pull = found
            })
            outcome = { ...outcome, at: now(), ...posted }
            refused = held
            const ends = posted.outcome === 'failed' ? undefined : endsAfterReview(work, pull!)
            if (ends) outcome.ends = ends
          } else {
            const { refused: held, ...result } = await postChange(work, isRepair(work.admitted.workflow, step) ? step : undefined)
            outcome = { type: 'published', at: now(), step, ...result }
            refused = held
            if (result.outcome !== 'failed') {
              const { remote, base } = work.admitted.destination!
              const { head, mergeBase } = await reviewHead(work.admitted.repository!, remote, integration.branch!, base, {
                repository: result.repository,
                number: result.number!,
              })
              if (head.commit !== candidate!.commit)
                throw new Refused(`the pull request branch moved to ${head.commit}, which is not the commit that passed the Check`)
              // Nobody reads the change of a Work whose Task asks for no review.
              if (hasRounds(work.admitted.workflow)) {
                // As after a merge by a merge commit: a review of the empty range would be a clean one of nothing.
                if (mergeBase === head.commit)
                  throw new Refused(`the base branch ${base} already holds the head ${head.commit} of the pull request, so there is no range left to review`)
                const text = await evidenceFor(
                  id,
                  { number: result.number!, url: result.url!, baseRefName: base },
                  head.commit,
                  mergeBase,
                  work.admitted.check,
                  [work],
                  missing,
                )
                const wrote = await writersIn([work], work.admitted.repository!, mergeBase, head.commit)
                outcome = { ...outcome, ...wrote, evidence: (await artifacts.putText({ kind: 'review-evidence', text, work: id })).id }
              }
            }
          }
        } catch (error) {
          // What was opened or pushed before that stays in the record.
          outcome = { ...outcome, at: now(), outcome: 'failed', reason: message(error) }
          refused = error instanceof Refused
        }
        if (refused) outcome.ends = { status: 'failed', reason: `the result of step ${step} could not be put on the pull request: ${outcome.reason}` }
        await inLane(() => append(id, outcome))
      })
      .catch(() => retryLater())
      .finally(() => {
        publishing.delete(id)
        kick()
      })
    publishing.set(id, task)
    return task
  }
  /** The commit that each Attempt of a review with a text read, by the ID of the Attempt: the head a review Work was pinned to, or the change before the review of a Work that goes on through it. */
  const commitsRead = (work: WorkState): Map<string, string> => {
    const { admitted, view } = work
    if (!(admitted.review && !readsDiff(admitted)) && !hasRounds(admitted.workflow)) return new Map()
    const changes = changesOf(work)
    let commit = admitted.review?.head.commit
    return new Map(
      view.steps.flatMap(({ id, attempts }) => {
        commit = changes.find(({ step }) => step === id)?.commit ?? commit
        return attempts.flatMap((attempt): [string, string][] => (attempt.output === undefined || commit === undefined ? [] : [[attempt.id, commit]]))
      }),
    )
  }
  /** What one review said of the criteria, as an answer gives it. A text that cannot be read fails no answer. */
  const readingOf = async (commit: string, output: string): Promise<NonNullable<Attempt['reading']>> => {
    const text = await artifacts.readText(output).catch(() => undefined)
    if (!text) return { commit }
    const all = partsOf(text.text).verdicts
    let left = VERDICT_BYTES
    const end = all.findIndex((one) => (left -= Buffer.byteLength(JSON.stringify(one))) < 0)
    return end === -1 ? { commit, verdicts: all } : { commit, verdicts: all.slice(0, end), omitted: all.length - end }
  }
  const inspect = async (id: string): Promise<WorkView | undefined> => {
    const shown = service.show(id)
    if (!shown) return undefined
    const read = commitsRead(state(id)!)
    const view = !read.size
      ? shown
      : {
          ...shown,
          steps: await Promise.all(
            shown.steps.map(async (step) => ({
              ...step,
              attempts: await Promise.all(
                step.attempts.map(async (attempt) => {
                  const commit = read.get(attempt.id)
                  return commit === undefined ? attempt : { ...attempt, reading: await readingOf(commit, attempt.output!) }
                }),
              ),
            })),
          ),
        }
    if (!view.publication?.number) return view
    const publication = { ...view.publication }
    try {
      const pr = await shownPullRequests.read(publication.repository!, publication.number!)
      publication.state = pr.state === 'MERGED' ? 'merged' : pr.state === 'CLOSED' ? 'closed' : pr.isDraft ? 'draft' : 'open'
    } catch (error) {
      publication.state = 'unknown'
      publication.reason = message(error)
    }
    return { ...view, publication }
  }
  /** Put the answer of a Work as a file into the folder that was recorded at its admission. */
  const postResult = async ({ view, admitted }: WorkState): Promise<Posted> => {
    const [task, answer] = [await artifacts.readText(view.task), view.result === undefined ? undefined : await artifacts.readText(view.result)]
    if (!task || !answer) throw new Error(`the Artifact of the ${task ? 'answer' : 'Task'} is missing`)
    const title = String((JSON.parse(task.text) as Task).title)
    const ended = table.get(view.id)!.events.findLast((event) => event.type === 'terminal')!
    const names = resultNames(ended.at.slice(0, 10), title, view.id)
    const guard = await loginGuard()
    guard(answer.text, 'the answer')
    // As written, and as the file would have it.
    for (const text of [title, ...names]) guard(text, 'the title')
    return placeResult(admitted.results!, view.id, names, answer.text)
  }
  /** One try to publish a Work: what `post` returns, or why it failed, is recorded through the lane. `after` follows the record of one that did not fail. */
  const attemptPublication = (id: string, post: () => Promise<Posted>, after?: () => Promise<void>): Promise<WorkView> => {
    const posting = Promise.resolve()
      .then(async () => {
        const result = await post().catch((error: unknown) => ({ outcome: 'failed' as const, reason: message(error) }))
        const outcome = { type: 'published' as const, at: now(), ...result }
        await inLane(() => append(id, outcome))
        if (result.outcome !== 'failed') await after?.()
        return (await inspect(id))!
      })
      .finally(() => publishing.delete(id))
    publishing.set(id, posting)
    return posting
  }
  /** Whether the record says that the answer of a Work was put into its folder. */
  const inFolder = ({ admitted, view }: WorkState): boolean =>
    admitted.results !== undefined && view.publication?.attempts.some(({ outcome }) => outcome !== 'failed') === true
  const publish = (id: string): Promise<WorkView> => {
    // A Worker of a row still to mount could not be asked for its login values. `rowsMounted()` starts what waits.
    if (!complete) return Promise.reject(new ApiError('refused', 'a Work is published once every row of the Host is mounted'))
    const work = state(id)
    if (!work) return Promise.reject(new ApiError('not_found', `this Host holds no Work ${id}`))
    if (work.view.status === 'cancelled') return Promise.reject(new ApiError('refused', `Work ${id} was cancelled, and nothing more of it is published`))
    const active = publishing.get(id)
    if (work.rounds) {
      // While it runs it publishes by itself. One that ended for want of a git host is published by hand here.
      const step = work.view.status === 'running' ? undefined : toPublish(work)
      const { integration, candidate } = work.view
      if (
        work.view.status !== 'running' &&
        (step !== undefined && writes(work, step) ? work.rounds.integrated !== candidate!.commit : integration.state !== 'done')
      )
        return Promise.reject(new ApiError('refused', UNFINISHED))
      return Promise.resolve(active ?? (step === undefined ? undefined : publishStep(work, step))).then(async () => {
        // Also where nothing was left to publish.
        dropPullRequest(id)
        return (await inspect(id))!
      })
    }
    if (active) return active as Promise<WorkView>
    const { view, admitted } = work
    const reviewed = admitted.review
    if (reviewed) {
      if (view.status !== 'succeeded' || view.result === undefined) return Promise.reject(new ApiError('refused', 'only a review that succeeded is posted'))
      return attemptPublication(id, async () => {
        const { repository, number } = reviewed
        try {
          const { refused: _, ...posted } = await postReview(work, { repository, number })
          return posted
        } catch (error) {
          return { outcome: 'failed', reason: message(error), repository, number, url: reviewed.url }
        }
      })
    }
    const { results } = admitted
    if (results !== undefined) {
      if (view.status !== 'succeeded') return Promise.reject(new ApiError('refused', 'only a Work that succeeded puts its answer into a folder'))
      // Once: whoever changed, moved or deleted the file since meant to.
      if (inFolder(work)) return Promise.resolve(view)
      return attemptPublication(
        id,
        () => postResult(work),
        // What stays goes at the next start.
        () => dropStaged(results, id).catch(() => {}),
      )
    }
    if (admitted.repository === undefined && admitted.replay !== undefined) return Promise.reject(new ApiError('refused', 'a replay is never published'))
    if (
      view.status !== 'succeeded' ||
      !view.candidate ||
      view.check?.verdict !== 'pass' ||
      view.check.subject !== view.candidate.commit ||
      view.integration.state !== 'done'
    ) {
      return Promise.reject(new ApiError('refused', UNFINISHED))
    }
    if (!admitted.destination)
      return Promise.reject(
        new ApiError('refused', admitted.replay === undefined ? 'the workspace names no pull request destination' : 'a replay is never published'),
      )
    if (admitted.repair && landed(work)) {
      // Its commit was pushed. Who took it off the branch since meant to: only the comment is brought up to date.
      const { repository, number } = admitted.repair
      return attemptPublication(id, async () => {
        const known = { repository, number, ...(view.publication?.url === undefined ? {} : { url: view.publication.url }) }
        try {
          return { ...known, ...(await comment(work, { repository, number }, await loginGuard())), outcome: 'found' }
        } catch (error) {
          return { ...known, outcome: 'failed', reason: message(error) }
        }
      })
    }
    return attemptPublication(id, async () => {
      const { refused: _, ...result } = await postChange(work)
      return result
    })
  }

  const service: WorkService = {
    inspect,
    publish,
    registerWorker(worker) {
      if ((staged ?? workers).some((known) => known.ref === worker.ref)) throw new Error(`a Worker named ${worker.ref} is already registered`)
      if (staged) staged = [...staged, worker]
      else {
        workers = [...workers, worker]
        settleRequested = true
        kick()
      }
      return () => {
        if (staged) {
          staged = staged.filter((other) => other !== worker)
          return
        }
        workers = workers.filter((other) => other !== worker)
        for (const learned of [known, probed, unanswered, used, rests]) learned.delete(worker.ref)
      }
    },
    async replaceWorkers(change) {
      if (staged) throw new Error('the Workers are already being replaced')
      staged = workers
      try {
        await change()
      } finally {
        const before = workers
        workers = staged
        staged = undefined
        const gone = before.filter((worker) => !registered(worker))
        for (const { ref } of gone) for (const learned of [known, probed, unanswered, used, rests]) learned.delete(ref)
        retired = [...retired, ...gone]
        settleRequested = true
        kick()
      }
    },
    rowsMounted() {
      complete = true
      const folders = new Set<string>()
      for (const [, record] of table.entries()) {
        const work = stateOf(record)
        if (inFolder(work)) folders.add(work.admitted.results!)
        if (work.view.status === 'succeeded' && publishesAtEnd(work) && !readsDiff(work.admitted) && !work.view.publication?.attempts.length)
          void publish(work.view.id).catch((error) => process.stderr.write(`work: publishing ${work.view.id}: ${message(error)}\n`))
      }
      const recorded = (id: string) => {
        const work = state(id)
        return work !== undefined && inFolder(work)
      }
      // A folder that is gone or closed keeps what it has.
      for (const folder of folders) void sweepStaged(folder, recorded).catch(() => {})
      void dropSnapshots()
      kick()
    },
    registerCheck(runner) {
      if (checkRunner) throw new Error('a Check runner is already registered; a Host has one')
      checkRunner = runner
      settleRequested = true
      kick()
      return () => {
        if (checkRunner === runner) checkRunner = undefined
      }
    },
    submit(params, client) {
      let copy: string | undefined
      const copying = (repository: string) => void reading.add((copy = repository))
      const admission = admit(params, client, copying).finally(() => {
        // Recorded, the Work keeps it; refused, or a request that found its Work, nothing does.
        if (copy !== undefined && reading.delete(copy)) return dropSnapshots()
      })
      admitting.add(admission)
      const done = () => void admitting.delete(admission)
      admission.then(done, done)
      return admission
    },
    async wait(id, seconds, signal) {
      const outcome = (): Result<'work.wait'> => {
        const work = state(id)
        if (!work) throw new ApiError('not_found', `this Host holds no Work ${id}`)
        const { status, reason } = work.view
        return { id, status, ...(reason === undefined ? {} : { reason }) }
      }
      const current = outcome()
      if (current.status !== 'running' || signal?.aborted || stopping.signal.aborted) return current
      return new Promise((resolve) => {
        const cancelled = AbortSignal.any([stopping.signal, ...(signal ? [signal] : [])])
        const listeners = waiters.get(id) ?? new Set<() => void>()
        waiters.set(id, listeners)
        const wake = () => {
          clearTimeout(timer)
          listeners.delete(wake)
          if (!listeners.size) waiters.delete(id)
          cancelled.removeEventListener('abort', wake)
          resolve(outcome())
        }
        const timer = setTimeout(wake, Math.min(seconds, 20) * 1000)
        listeners.add(wake)
        cancelled.addEventListener('abort', wake, { once: true })
      })
    },
    async cancel(id) {
      if (stopping.signal.aborted) throw new ApiError('refused', 'the Host is stopping and cancels no Work: ask again once a Host answers')
      // In the lane, so that no move of the Work is under way: what the Work is then is what the record says.
      await inLane(async () => {
        const work = state(id)
        if (!work) throw new ApiError('not_found', `this Host holds no Work ${id}`)
        if (work.view.status !== 'running') throw new ApiError('refused', `Work ${id} has already ended: ${work.view.status}`)
        if (work.cancelled) return
        await append(id, { type: 'cancel-requested', at: now() })
        for (const { id: attempt } of work.view.steps.flatMap((step) => step.attempts)) cancels.get(attempt)?.abort(new Error('the Work was cancelled'))
      })
      const runs = state(id)!.view.steps.some((step) => step.state === 'running') || publishing.has(id)
      if (!runs) await service.wait(id, 20)
      const { status, reason, waiting } = service.show(id)!
      return { id, status, ...(reason === undefined ? {} : { reason }), ...(waiting === undefined ? {} : { waiting }) }
    },
    show(id) {
      const work = state(id)
      if (!work) return undefined
      const wait = waiting(work)
      return wait === undefined ? work.view : { ...work.view, waiting: wait }
    },
    async list({ after, limit }) {
      // The order is read before anything is awaited. A Work admitted later is newer than every `after` handed out.
      const all = [...table.entries()]
        .map(([, record]) => stateOf(record))
        .sort(({ view: a }, { view: b }) => (a.admittedAt < b.admittedAt ? 1 : a.admittedAt > b.admittedAt ? -1 : a.id < b.id ? -1 : 1))
      const from = after === undefined ? 0 : all.findIndex(({ view }) => view.id === after) + 1
      if (after !== undefined && from === 0) throw new ApiError('not_found', `this Host holds no Work ${after}`)
      const page = all.slice(from, from + limit)
      const works = await Promise.all(
        page.map(async (work) => {
          const { view } = work
          const title = await titleOf(work)
          return {
            id: view.id,
            status: view.status,
            ...(title === undefined ? {} : { title }),
            workflow: view.workflow.id,
            ...(view.project === undefined ? {} : { project: view.project }),
            ...(view.repository === undefined ? {} : { repository: view.repository }),
            ...(view.reviews === undefined ? {} : { reviews: { number: view.reviews.number, url: view.reviews.url } }),
            admittedAt: view.admittedAt,
            ...(view.reason === undefined ? {} : { reason: view.reason.slice(0, ROW_REASON) }),
          }
        }),
      )
      return { works, ...(from + limit < all.length ? { next: page.at(-1)!.view.id } : {}) }
    },
    async report({ since, until }) {
      const from = since === undefined ? -Infinity : Date.parse(since)
      const to = until === undefined ? Infinity : Date.parse(until)
      const ends = new Map<string, string>()
      const all = [...table.entries()].map(([, record]) => {
        const state = stateOf(record)
        for (const event of record.events) if (event.type === 'observed') ends.set(event.attempt, event.at)
        return {
          ...state.view,
          key: record.events[0].key,
          endedAt: record.events.findLast((event) => event.type === 'terminal')?.at,
          endedBy: endingStep(state)?.id,
        }
      })
      const views = all.filter((view) => Date.parse(view.admittedAt) >= from && Date.parse(view.admittedAt) < to)
      const pullRequests = await pullRequestStates(views.filter(opensPullRequest))
      const accounts = workers.flatMap(({ ref, login, quota }) => (login === undefined ? [] : [{ ref, asks: quota !== undefined }]))
      return {
        ...buildReport({ views, all, pullRequests }),
        weeks: weeksOf({ readings: readings.all(), accounts, endOf: (attempt) => ends.get(attempt), from, to, now: Date.now() }),
      }
    },
    workers() {
      const { states } = rank(workers, Date.now())
      return workers.map((worker) => {
        const { state, until } = states[worker.ref]!
        const reading = known.get(worker.ref)?.reading
        return {
          ref: worker.ref,
          runtime: worker.runtime,
          capabilities: [...worker.capabilities],
          ...(worker.standby === undefined ? {} : { standby: [...worker.standby] }),
          state,
          ...(reading === undefined ? {} : { quota: reading }),
          ...(reading === undefined && worker.quota === undefined ? {} : { quotaCeilingPercent: ceilingOf(worker.ref) }),
          ...(until === undefined ? {} : { until }),
        }
      })
    },
    accounts: () => listAccounts(workers, stopping.signal),
    facts() {
      return {
        works: [...table.entries()].map(([, record]) => {
          const work = stateOf(record)
          return { view: work.view, events: record.events, publishing: publishing.has(work.view.id), title: () => titleOf(work) }
        }),
        accounts: workers.flatMap(({ ref, login }) => {
          const since = unanswered.get(ref)?.since
          return login === undefined ? [] : [{ ref, login, ...probed.get(ref), ...(since === undefined ? {} : { noReadingSince: since }) }]
        }),
        projects: config.workspaces.map((workspace) => ({ name: projectName(workspace), path: workspace.path, pullRequest: workspace.pullRequest })),
      }
    },
    counts() {
      const counted = new Set(running().map((work) => work.view.id))
      for (const id of publishing.keys()) counted.add(id)
      return { total: table.size, running: counted.size }
    },
    capacity() {
      return { slots: config.slots, unconfirmed: unconfirmed().map((one) => one.attempt.id) }
    },
    holdMoves() {
      holding = true
    },
    async stop() {
      clearInterval(timer)
      service.holdMoves()
      stopping.abort(new Error('the Host is stopping'))
      await Promise.allSettled(admitting)
      kick()
      await pumping
      await Promise.allSettled(publishing.values())
      while (executing.size || outcomes.length || retrying) {
        await Promise.all(executing.values())
        // Between two tries the event loop is free, so a caller can bound this wait with a timer.
        await retrying
        kick()
        await pumping
      }
    },
  }

  const timer = setInterval(() => {
    if (unconfirmed().length) {
      settleRequested = true
      kick()
    }
  }, SETTLE_INTERVAL_MS)
  timer.unref()

  ctx.effect(
    () => async () => {
      await service.stop()
      await close()
    },
    'work controller',
  )
  // A rest after an overloaded answer outlives the Host, and so does the row of failures, read off the Attempts in the
  // order they ended. The quota is asked afresh, and a signed-out Account is tried once: its login may be new.
  const ended = [...table.entries()].flatMap(([, record]) => {
    const begun = new Map(
      record.events.flatMap((event) =>
        event.type === 'dispatched' && event.worker !== undefined ? [[event.attempt, { ref: event.worker, at: Date.parse(event.at) }] as const] : [],
      ),
    )
    return record.events.flatMap((event) => {
      const attempt = event.type === 'observed' ? begun.get(event.attempt) : undefined
      return event.type === 'observed' && attempt
        ? [{ ...attempt, begun: { at: attempt.at }, at: Date.parse(event.at), status: event.status, unavailable: event.unavailable, blocked: event.blocked }]
        : []
    })
  })
  for (const { ref, begun, at, status, unavailable, blocked } of ended.filter(({ at }) => at <= Date.now()).sort((a, b) => a.at - b.at)) {
    if (status === 'succeeded') succeeded(ref, begun, at)
    // The record does not say whether a quota failure had a named end, so it counts and rests nobody.
    else if (ofAccount(unavailable)) rest(ref, unavailable, blocked ? { ...begun, login: null } : begun, at, unavailable === 'quota', blocked)
  }
  for (const [ref, last] of rests) if (last.state === 'signed-out') rests.set(ref, { ...last, until: last.began })
  ctx.provide('work', service)
}
