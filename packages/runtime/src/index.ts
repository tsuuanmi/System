/**
 * One Attempt of a Worker, whatever the Runtime: one turn in a worktree or an empty directory,
 * the change captured as one exact commit or the text returned, and the cleanup. Also the process helper, over DSH's
 * subprocess service, and the environment every Worker is started with.
 */
import { spawn as start } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  accessSync,
  chmodSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { chmod, open, readdir, readFile, type FileHandle } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { delimiter, dirname, isAbsolute, join, resolve as resolvePath, sep } from 'node:path'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import {
  addWorktree,
  type Captured,
  captureTree,
  FLUSHED,
  git,
  type GitTree,
  hasWorktree,
  IDENTITY,
  inTurn,
  leftOutOf,
  pin,
  resolve,
  worktreeGitDirectory,
} from '@system/git'
import type { EndedAttempt, Left, WorkerRequest, WorkerResult } from '@system/work'
import { ATTEMPT_ENV, inNamespace, settleAttempt, type Profile } from '@system/work/processes'
import { unmetCriteria } from '@system/work/task'
import { workerReport, type WorkerReport } from '@system/api'
import { z } from 'zod'
import type { TimeLimit } from './prompt.ts'

/** Claude Code does not support the draft declaration emitted by zod. */
function cliSchema(schema: z.ZodType): string {
  const { $schema, ...result } = z.toJSONSchema(schema)
  return JSON.stringify(result)
}

const textResultSchema = workerReport.pick({ status: true, reason: true }).extend({ text: z.string() })

/** Linux takes at most 128 KiB in one argument of a command line; a longer schema would keep the CLI from starting. */
const SCHEMA_BYTES = 100 * 1024

/**
 * The schema of the final result a CLI holds its model to. That of a change step is the report the Work record stores,
 * with the IDs of the Task's criteria as the only ones and, for a CLI that takes `minItems` and `maxItems` (`counts`),
 * as many entries as there are criteria. Without criteria, or with IDs too long to pass, any ID is taken.
 */
export function finalResultSchema({ produces, criteria }: Pick<WorkerRequest, 'produces' | 'criteria'>, { counts }: { counts: boolean }): string {
  if (produces === 'text') return cliSchema(textResultSchema)
  if (!criteria?.length) return cliSchema(workerReport)
  const entries = z.array(workerReport.shape.criteria.element.extend({ id: z.enum(criteria) }))
  const named = cliSchema(workerReport.extend({ criteria: counts ? entries.length(criteria.length) : entries }))
  return Buffer.byteLength(named) <= SCHEMA_BYTES ? named : cliSchema(workerReport)
}

export { prompt } from './prompt.ts'

const REASON_CHARS = 500
export const clip = (text: string) => {
  const one = text.replace(/\s+/g, ' ').trim()
  return one.length <= REASON_CHARS ? one : `${one.slice(0, REASON_CHARS - 1)}…`
}

/** The final result for the step kind, or what is wrong with it. */
export function finalResult(
  value: unknown,
  produces?: WorkerRequest['produces'],
): { status: 'done' | 'blocked'; reason: string; text?: string; criteria?: WorkerReport['criteria'] } | string {
  if (value === undefined) return 'missing structured final result'
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'invalid structured final result: expected an object'
  if (produces !== 'text') {
    const parsed = workerReport.safeParse(value)
    return parsed.success
      ? parsed.data
      : `invalid structured final result: ${parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`
  }
  const parsed = textResultSchema.safeParse(value)
  return parsed.success ? parsed.data : 'invalid structured final result: expected {status: done|blocked, reason, text}'
}

/** What a turn is given. */
export interface TurnContext {
  /** The request as it is carried out: without `kept` when the Attempt starts from the base. */
  request: WorkerRequest
  /** The Worker's working directory: a detached checkout for a change or for a text step that names a repository (never captured), an empty directory for any other text. */
  worktree: string
  /** The Attempt's own directory, outside the worktree, for files the Runtime needs and the Worker must not capture. */
  dir: string
  /** Aborted on a cancel and on the time limit; the turn must then stop what it started. */
  signal: AbortSignal
  /** The time limit, for the prompt; undefined when the Attempt has none. */
  limit: TimeLimit | undefined
}

/** What the adapter found. A `failure` is the one-line reason the turn failed; without one the turn is taken as done. */
export interface TurnOutcome extends Omit<WorkerResult, 'status' | 'reason' | 'change'> {
  /** The CLI ended normally with a valid final result, including a blocked result. */
  completed?: boolean
  failure?: string
}

export interface AttemptOptions {
  request: WorkerRequest
  /** The directory the Attempt directories go in. */
  root: string
  /** A backstop for a turn that hangs, not a budget. Absent, only a cancel stops the turn. */
  timeoutMs?: number
  /** How long the change of a cancelled Attempt may take; absent, as long as a Host that stops can wait. */
  stoppedLimitMs?: number | undefined
  turn(context: TurnContext): Promise<TurnOutcome>
}

/** The attempt id as one safe path segment: nothing but letters, digits, `.`, `_` and `-`, and never starting with a dot. */
function pathSafe(id: string): string {
  const safe = id.replace(/[^A-Za-z0-9._-]/g, '_')
  return safe.startsWith('.') ? `_${safe}` : safe || '_'
}

function describe(ms: number): string {
  return ms % 60_000 === 0 ? `${ms / 60_000} minutes` : `${ms / 1000} s`
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Linux's flag to open a directory whatever its mode, which `node:fs` does not name. */
const O_PATH = 0o10000000
/** Where an open directory has a path that stays its own whatever takes its name. */
const OPEN_DIRECTORIES = '/proc/self/fd'

/** Errors of one directory: it went, something else took its name, or it is another user's. The removal that follows names what stays. */
const OF_ONE = ['ENOENT', 'ENOTDIR', 'ELOOP', 'EACCES', 'EPERM']
/** Longer than the longest path a call takes, also with its bytes written as octal numbers. */
const LINE_CHARS = 16 * 1024

/**
 * Gives the owner of the directory `at` access to it and to each directory in it, and deletes nothing. Each is held open
 * and reached through `/proc/self/fd`, so nothing that takes its name meanwhile is changed in its place. Without
 * `/proc/self/fd` the names have to do. Names are bytes: not every one is UTF-8. Throws when it cannot go on.
 */
async function openClosed(at: Buffer): Promise<void> {
  let held: FileHandle | undefined
  try {
    if (existsSync(OPEN_DIRECTORIES)) held = await open(at, O_PATH | constants.O_DIRECTORY | constants.O_NOFOLLOW)
    const inside = held ? Buffer.from(`${OPEN_DIRECTORIES}/${held.fd}`) : at
    // By name, the change comes right after the look: a link put here between the two is followed.
    const found = held ? await held.stat() : lstatSync(at)
    if (!found.isDirectory()) return
    if ((found.mode & 0o700) !== 0o700) await chmod(inside, (found.mode & 0o7777) | 0o700)
    for (const entry of await readdir(inside, { withFileTypes: true, encoding: 'buffer' }))
      if (entry.isDirectory()) await openClosed(Buffer.concat([inside, Buffer.from('/'), entry.name]))
  } catch (error) {
    if (!OF_ONE.includes((error as NodeJS.ErrnoException).code ?? '')) throw error
  } finally {
    await held?.close()
  }
}

/** Runs `rm -rf` on `path`, marked as a process of the Attempt. Returns the first thing it said, or why it did not do it; undefined when all is gone. */
function remove(path: string, attempt: string): Promise<string | undefined> {
  return new Promise<string | undefined>((resolve) => {
    const rm = start('rm', ['-rf', '--', path], { env: { PATH: process.env.PATH, LC_ALL: 'C', [ATTEMPT_ENV]: attempt }, stdio: ['ignore', 'ignore', 'pipe'] })
    let said = ''
    // Read to its end, or `rm` would wait; kept as far as the first line, because it writes one for each entry that stays.
    rm.stderr?.setEncoding('utf8').on('data', (text: string) => {
      if (said.length < LINE_CHARS && !said.includes('\n')) said += text
    })
    rm.on('error', (error) => resolve(message(error)))
    rm.on('close', (code, signal) =>
      resolve(code === 0 ? undefined : said.split('\n')[0]!.slice(0, LINE_CHARS) || `rm ended with ${signal ?? `exit status ${code}`}`),
    )
    // Some errors of a start are thrown.
  }).catch(message)
}

/**
 * Removes a directory of an Attempt, also where a command left one in it that its owner may not write, while other work of
 * the Host goes on. It never throws, because the turn has its result by then: what cannot be removed stays, and one line on
 * the Host's stderr, which starts with `source` and calls the directory `what`, names it and what was in the way.
 */
export async function removeDirectory(path: string, attempt: string, source: string, what: string): Promise<void> {
  if ((await remove(path, attempt)) === undefined) return
  const stopped = await openClosed(Buffer.from(path)).then(
    () => '',
    (error) => `${message(error)}; `,
  )
  const blocked = await remove(path, attempt)
  // In one line, whatever a name holds.
  if (blocked !== undefined)
    process.stderr.write(`${source}: removing ${path}, the ${what} of Attempt ${attempt}: ${(stopped + blocked).replace(/\s+/g, ' ')}\n`)
}

const CANCELLED = 'cancelled; the Worker was stopped'
/** What a reason says before the path of the worktree where no change could be captured from it and its files stay. */
export const FILES_STAY = 'could not capture the change, its files stay in '
/** Where in `reason` it begins to say that the files of `attempt` stay, or -1. The words of a Worker, which come before, can say so of others. */
export function filesStayAt(reason: string, attempt: string): number {
  const named = reason.lastIndexOf(`/${pathSafe(attempt)}/work: `)
  return named < 0 ? -1 : reason.lastIndexOf(FILES_STAY, named)
}
/** What a result says where the processes of the Attempt could not all be ended. */
const MAY_RUN = 'a process of the Attempt may still run'
/**
 * How long the change of a cancelled Attempt may take. The Host gives its whole stop 10 seconds, and a Worker may use 5 of
 * them to end: this leaves 2 to end what the capture left, remove the worktree and record the Attempt.
 */
const CANCELLED_LIMIT_MS = 3_000
/**
 * How long the change of a lost Attempt may take, and then the removal of its files. The Attempt holds its Slot meanwhile.
 * A capture reads what the Worker changed, seconds even in a large repository on a busy machine; more than this is a hang.
 */
const LOST_LIMIT_MS = 30_000
/**
 * How long the capture at the end of a turn may take. The Attempt holds its Slot and the place of its Account meanwhile. Far above
 * the limit of a lost Attempt, because the turn is finished work; more than this is a hang. A stop of the Host does not shorten it.
 */
const CAPTURE_LIMIT_MS = 10 * 60_000

/** What `run` gives, or a failure once the time is up, also when `run` does not heed its signal. */
async function limited<T>(ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const stopper = new AbortController()
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      run(stopper.signal),
      new Promise<never>((_, fail) => {
        timer = setTimeout(() => {
          fail(new Error(`it took longer than ${describe(ms)}`))
          stopper.abort()
        }, ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

/** Where an Attempt is. `turn` is a file that is there while the worktree is whole: from the end of its checkout to the start of its removal. */
function placeOf(root: string, attempt: string) {
  const dir = join(root, pathSafe(attempt))
  return { dir, worktree: join(dir, 'work'), turn: join(dir, 'turn'), env: { [ATTEMPT_ENV]: attempt } }
}
type Place = ReturnType<typeof placeOf>

const commitMessage = ({ work, step }: EndedAttempt, attempt: string) => `system: ${step} of ${work}\n\nWork: ${work}\nAttempt: ${attempt}`

/** The ref that keeps the change of an Attempt, finished or stopped, named by the Attempt so that a later Host finds a change no Host recorded. */
const attemptRef = (attempt: string) => `refs/system/attempts/${pathSafe(attempt)}`

/** Keep the change of an Attempt under its ref, before the removal of its files starts: from then on they cannot give it again. */
export const keepChange = (attempt: string, { repository, commit }: GitTree, env: Record<string, string>, signal?: AbortSignal, flush?: boolean) =>
  git(repository, ['update-ref', attemptRef(attempt), commit], env, { signal, flush })

/** Whether the last ref that keeps a captured commit names it: that of the Attempt, or for the base itself the one of `pin`. */
const isKept = (attempt: string, { repository, commit, parent }: Captured) =>
  limited(LOST_LIMIT_MS, () => resolve(repository, commit === parent ? `refs/system/artifacts/${commit}` : attemptRef(attempt))).then(
    (kept) => kept === commit,
    () => false,
  )

/** The reason of a capture that left something out, for a result. The paths come last: the cut of a long reason takes its end. */
const notWhole = (leftOut: string | undefined) =>
  leftOut === undefined ? {} : { reason: clip(`the change is not whole: what could not be added or is a repository of its own is left out: ${leftOut}`) }

/** The change kept before under the ref of the Attempt, if any, with a reason when it is not whole. */
async function keptChange(attempt: string, { repository, commit: base }: GitTree): Promise<Left | undefined> {
  const ref = attemptRef(attempt)
  const commit = await resolve(repository, ref)
  const tree = commit && (await resolve(repository, commit, 'tree'))
  if (!commit || !tree || (await resolve(repository, `${commit}^`)) !== base) return undefined
  return { change: { repository, commit, tree, parent: base }, ...notWhole(await leftOutOf(repository, commit)) }
}

/**
 * Move what is kept under the ID of an Attempt that starts now to `refs/system/earlier/<attempt>`. An earlier Attempt left
 * it: a restored store, or one that no longer holds the Work, gives an ID again.
 */
export async function setEarlierAside(attempt: string, repository: string, env: Record<string, string>): Promise<void> {
  const ref = attemptRef(attempt)
  const commit = await resolve(repository, ref)
  if (commit) await git(repository, ['update-ref', '--stdin'], env, { input: `update refs/system/earlier/${pathSafe(attempt)} ${commit}\ndelete ${ref}\n` })
}

/** Whether the worktree is marked whole. Only a file is the mark: a directory that a command put there would not go as the removal starts. */
const markedWhole = ({ turn }: Place) => lstatSync(turn, { throwIfNoEntry: false })?.isFile() ?? false

/** Capture and keep the files of a stopped Attempt; no change when none was captured, and a reason when the capture is not whole. No process of the Attempt may be left. No flush is asked for: it has little time. */
async function captureStopped(attempt: string, ended: EndedAttempt, place: Place, signal: AbortSignal): Promise<Left> {
  const { dir, worktree, env } = place
  const { repository, commit: base } = ended.base!
  if (!existsSync(dir)) throw new Error('its directory was gone')
  if (!markedWhole(place)) throw new Error('its worktree was not marked whole: its checkout or removal was under way, or an older release made it')
  // Through a link the files are those of a place somewhere else. The capture itself refuses a `.git` that is not the worktree's own.
  if (resolved(worktree) !== worktree) throw new Error(`${worktree} is not a git repository of its own`)
  const { leftOut, ...change } = await captureTree(repository, worktree, base, commitMessage(ended, attempt), env, signal, false)
  if (change.commit === base) return notWhole(leftOut)
  await keepChange(attempt, change, env, signal, false)
  return { change, ...notWhole(leftOut) }
}

/**
 * Give the Host access to the directory of an Attempt again, which a command can have closed, and say whether neither it nor
 * the worktree in it is a link. False also when that cannot be known: git removes a worktree through a link.
 */
function openOwn(dir: string, worktree: string): boolean {
  try {
    if (!lstatSync(dir).isDirectory()) return false
    // Without it the worktree cannot be looked at.
    chmodSync(dir, 0o700)
    return !lstatSync(worktree, { throwIfNoEntry: false })?.isSymbolicLink()
  } catch {
    return false
  }
}

/**
 * Take the registration of the worktree of an Attempt out of the repository, whether or not files of it stayed. Git deletes
 * none: it refuses a worktree that lost its `.git` file, and would hold its turn as long as it deletes. So what stayed is
 * moved aside while git runs. It never throws.
 */
async function unregister(repository: string, { dir, worktree, env }: Place, own: boolean): Promise<void> {
  await inTurn(repository, env, async () => {
    if (!own && existsSync(dir)) return
    const aside = join(dir, `left-${randomUUID()}`)
    const stayed = lstatSync(worktree, { throwIfNoEntry: false }) !== undefined
    if (stayed) renameSync(worktree, aside)
    try {
      // `--force` twice: the registration is locked.
      await git(repository, ['worktree', 'remove', '--force', '--force', worktree], env)
    } finally {
      if (stayed) renameSync(aside, worktree)
    }
  }).catch(() => undefined)
}

/**
 * Remove what an Attempt left: its files, then the registration of its worktree in the repository. Only the registration
 * waits for the calls of others in the repository, so the files of Attempts that end together go side by side. It never throws.
 */
async function clear(place: Place, attempt: string, base: GitTree | undefined): Promise<void> {
  const own = openOwn(place.dir, place.worktree)
  // First: from here on the worktree is not whole.
  if (own)
    try {
      rmSync(place.turn, { force: true })
    } catch {
      /* What took its place is no mark, and goes with the directory. */
    }
  // A link goes with the directory, itself and not what it leads to.
  await removeDirectory(place.dir, attempt, 'runtime', 'directory')
  if (base) await unregister(base.repository, place, own)
}

/**
 * End what a killed Host left of an Attempt in `root`: its processes, then its files. False while a process may remain, also
 * one that the capture left; nothing else makes it wait or fail: a change that cannot be kept in time is a `reason`, and files that cannot be
 * removed are reported. A `work` directory that is not a worktree of the repository is left alone.
 * The files that an Attempt which `answered` left in a whole worktree stay when they cannot be captured now either.
 * `removeBeside` removes what the Runtime made for the Attempt outside its directory; it goes also when the directory is left.
 */
export async function settleIn(root: string, attempt: string, ended: EndedAttempt, removeBeside?: () => Promise<void>): Promise<false | Left> {
  if (!(await settleAttempt(attempt))) return false
  const place = placeOf(resolved(root), attempt)
  const { base } = ended
  const text = ended.produces === 'text'
  let ours = base === undefined
  let left: Left = {}
  let stays = false
  try {
    left = await limited(LOST_LIMIT_MS, async (signal) => {
      if (!base) return {}
      // In a closed directory a worktree would look gone.
      openOwn(place.dir, place.worktree)
      ours = (await hasWorktree(base.repository, place.worktree, place.env, signal)) || !existsSync(place.worktree)
      if (text) return {}
      // A whole worktree is the Attempt's own; what is kept can be of an earlier one, when an older release started this one.
      const kept = existsSync(place.worktree) && markedWhole(place) ? undefined : await keptChange(attempt, base)
      if (kept) return kept
      if (!ours) throw new Error(`${place.worktree} is not a worktree of ${base.repository}`)
      return captureStopped(attempt, ended, place, signal)
    })
  } catch (error) {
    // Its answer said why nothing was kept. `runAttempt` takes the mark away as its removal starts, so files still marked whole were left on purpose.
    if (ended.answered) stays = markedWhole(place)
    else if (!text) left = { reason: `nothing was kept: ${clip(message(error))}` }
  }
  // Any capture can leave what git started, such as a process of a filter.
  if (!(await settleAttempt(attempt))) return false
  try {
    await limited(LOST_LIMIT_MS, async () => {
      await removeBeside?.()
      if (!ours) throw new Error('it is not known to be a worktree of the repository')
      if (!stays) await clear(place, attempt, base)
    })
  } catch (error) {
    process.stderr.write(`runtime: ${place.dir} of the lost Attempt ${attempt} is left: ${message(error)}\n`)
  }
  return left
}

/**
 * The real path of the attempt root `root`, made when it is not there. It throws for one of another user or one that group or
 * others may write, a link judged by the directory it leads to: the settings and the environment of a Worker are written there.
 */
export function openRoot(root: string): string {
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const real = realpathSync.native(root)
  const { uid, mode } = statSync(real)
  if (uid !== process.geteuid!())
    throw new Error(`the attempt root ${real} belongs to another user: make a directory of your own with mkdir -m 700 and set root to it`)
  if (mode & 0o022) throw new Error(`the attempt root ${real} may be written by other users: close it with chmod go-w '${real.replaceAll("'", "'\\''")}'`)
  return real
}

/**
 * Runs one Attempt. The order of the result is a cancel (the request's signal), then the time limit, then the turn's own
 * failure, then success. A text that was whole when the time limit came, with no later turn begun, is a success. A failed Attempt keeps what it changed when its final result is complete (also when blocked), when
 * the Worker was unavailable and when it reached the time limit; one whose files equal the base then returns its base, so a
 * failed result without a change never says that nothing was changed. A cancelled one keeps it when that takes no longer than its limit. It never throws: whatever goes
 * wrong is a `failed` result with a reason. A text step returns its text without capture. The working directory and
 * the Attempt directory that it made are removed, after a try to end the processes that git left; one that cannot be removed costs the result nothing. They
 * stay where the turn is over, not cancelled, and the capture of its change gave no commit: the reason then names the worktree, and a person removes them. Where
 * something has the name of the Attempt directory already, it fails and leaves that as it is.
 */
export async function runAttempt(o: AttemptOptions): Promise<WorkerResult> {
  let { request } = o
  const text = request.produces === 'text'
  const unprepared = (error: unknown): WorkerResult => ({
    status: 'failed',
    reason: `could not prepare the ${text && !request.base ? 'working directory' : 'worktree'}: ${message(error)}`,
  })
  if (request.signal.aborted) return { status: 'cancelled', reason: CANCELLED }
  let place: Place
  try {
    // The Attempt runs under the real path of the root. Nothing is made or removed in one that is refused.
    place = placeOf(openRoot(o.root), request.attempt)
    // Not recursive, so that it throws for what is there already: an earlier Attempt with this ID left it, and `clear` would remove it.
    mkdirSync(place.dir, { mode: 0o700 })
  } catch (error) {
    return unprepared(error)
  }
  const { dir, worktree, env: attemptEnv } = place
  const limiter = new AbortController()
  const stop = AbortSignal.any([request.signal, limiter.signal])
  let timer: NodeJS.Timeout | undefined
  let outcome: TurnOutcome = {}
  /** Whether the files are the only place that has the change. */
  let stays = false
  const cancelled = (): WorkerResult => ({ ...carry(outcome), status: 'cancelled', reason: CANCELLED })
  /** The result, once what a filter of git left is ended. Where that fails, the reason of one that has a reason says so. */
  const ended = async (result: WorkerResult): Promise<WorkerResult> =>
    (await settleAttempt(request.attempt)) || result.reason === undefined ? result : { ...result, reason: `${result.reason}; ${MAY_RUN}` }
  const cancelledTurn = async (): Promise<WorkerResult> => {
    if (text) return ended(cancelled())
    try {
      const { change, reason } = await limited(o.stoppedLimitMs ?? CANCELLED_LIMIT_MS, async (signal) => {
        if (!(await settleAttempt(request.attempt))) throw new Error(MAY_RUN)
        signal.throwIfAborted()
        return captureStopped(request.attempt, request, place, signal)
      })
      return await ended({ ...cancelled(), ...(change ? { change } : {}), ...(reason === undefined ? {} : { reason: `${CANCELLED}; ${reason}` }) })
    } catch (error) {
      // As in `settleIn`: end what the capture left, before the answer and the removal of the directory.
      const why = (await settleAttempt(request.attempt)) ? clip(message(error)) : MAY_RUN
      return { ...cancelled(), reason: `${CANCELLED}; nothing was kept: ${why}` }
    }
  }
  try {
    try {
      if (text && !request.base) mkdirSync(worktree)
      else {
        const { repository, commit } = request.base!
        await setEarlierAside(request.attempt, repository, attemptEnv)
        const add = (from: string) => addWorktree(repository, worktree, from, attemptEnv)
        if (request.kept === undefined) await add(commit)
        else
          await add(request.kept).catch(() => {
            const { kept: _, ...rest } = request
            request = rest
            return add(commit)
          })
      }
      writeFileSync(place.turn, '')
    } catch (error) {
      return await ended(unprepared(error))
    }
    let failure: string | undefined
    if (!stop.aborted) {
      let limit: TimeLimit | undefined
      if (o.timeoutMs !== undefined) {
        limit = { length: describe(o.timeoutMs), stopsAt: Date.now() + o.timeoutMs }
        timer = setTimeout(() => limiter.abort(), o.timeoutMs)
      }
      try {
        outcome = await o.turn({ request, worktree, dir, signal: stop, limit })
        failure = outcome.failure
      } catch (error) {
        failure = `the Worker could not be run: ${message(error)}`
      }
      // The time limit measures the turn, not the capture after it.
      clearTimeout(timer)
    }
    if (request.signal.aborted) return await cancelledTurn()
    const timedOut = limiter.signal.aborted
    // The CLI had printed its whole answer, and only its process was still there: a row gives no text while a later turn runs.
    if (timedOut && text && outcome.text !== undefined) return await ended({ ...carry(outcome), status: 'succeeded', text: outcome.text })
    if (timedOut) failure = `attempt timed out after ${describe(o.timeoutMs!)}`
    else if (failure === undefined && outcome.completed && outcome.report && unmetCriteria(outcome.report.criteria).length)
      failure = 'the Worker finished without meeting every criterion'
    // The time limit says nothing about the Worker's availability, whatever the turn said as it was stopped.
    const away = timedOut || outcome.unavailable === undefined ? {} : { unavailable: outcome.unavailable }
    const failed = (reason: string): WorkerResult => ({ ...carry(outcome), status: 'failed', reason, ...away, ...(timedOut ? { timedOut } : {}) })
    const cutOff = timedOut || outcome.unavailable !== undefined
    if (failure !== undefined && (text || !(outcome.completed || cutOff))) return await ended(failed(failure))
    if (text) return await ended({ ...carry(outcome), status: 'succeeded', text: outcome.text })
    const { repository, commit } = request.base!
    let captured = undefined as Captured | undefined
    let unkept: string | undefined
    try {
      // On macOS a command can outlive the CLI that the limit stopped, and still write.
      if (timedOut && !(await settleAttempt(request.attempt))) throw new Error(MAY_RUN)
      await limited(CAPTURE_LIMIT_MS, async (signal) => {
        captured = await captureTree(repository, worktree, commit, commitMessage(request, request.attempt), attemptEnv, signal)
        await pin(repository, captured.commit, attemptEnv)
        if (captured.commit !== commit) await keepChange(request.attempt, captured, attemptEnv, signal)
      })
      // A capture that succeeds can leave a process of a filter too.
      if (!(await settleAttempt(request.attempt))) throw new Error(MAY_RUN)
    } catch (error) {
      const remains = !(await settleAttempt(request.attempt))
      // The call that ran out of time can have written its ref, the last one, before it was ended.
      if (captured && (await isKept(request.attempt, captured))) unkept = remains ? MAY_RUN : undefined
      else {
        // Looked for in a directory that a command can have closed. Through a link they are those of a place somewhere else.
        stays = !captured && openOwn(dir, worktree) && existsSync(worktree)
        // The path comes before the error, which can be long: a cut takes the end.
        const what = captured
          ? 'the change was captured, but keeping it under its refs failed'
          : stays
            ? `${FILES_STAY}${worktree}`
            : 'could not capture the change'
        unkept = `${what}: ${message(error)}${remains && message(error) !== MAY_RUN ? `; ${MAY_RUN}` : ''}`
      }
    }
    const reasons = [failure, unkept, captured && notWhole(captured.leftOut).reason].filter((reason) => reason !== undefined)
    if (!captured) {
      const { report, ...result } = failed(reasons.join('; '))
      // The Host writes its own reason over that of a report whose criteria are wrong, and only this one says where the files are.
      return stays || report === undefined ? result : { ...result, report }
    }
    // A commit that was made is given, also when its refs could not be written and a process may still run: git never rewrites
    // an object, a call that is left can only write this commit to its own refs, and the next Attempt has another worktree.
    const { leftOut, ...change } = captured
    if (reasons.length === 0) return { ...carry(outcome), status: 'succeeded', change }
    // With something left out, the base as its change would wrongly say that nothing was changed.
    return { ...failed(reasons.join('; ')), ...(leftOut !== undefined && change.commit === commit ? {} : { change }) }
  } finally {
    clearTimeout(timer)
    if (!stays) await clear(place, request.attempt, request.base)
  }
}

/** The parts of an outcome every result keeps. */
const carry = ({ completed: _completed, failure: _failure, unavailable: _unavailable, text: _text, ...kept }: TurnOutcome): Omit<WorkerResult, 'status'> => kept

/** The machine a row's Workers run on, as a test may name another. Absent: this one. */
export interface Machine {
  platform?: NodeJS.Platform
  namespace?: typeof inNamespace
}

/** Whether the CLI holds its commands in the sandbox of macOS, Seatbelt, which knows paths and no mounts, namespaces or network of its own. */
export const seatbelt = (config: { sandbox: boolean }, { platform = process.platform }: Machine) => config.sandbox && platform === 'darwin'

/** Why `allowLocalSockets` is refused there. */
export const NO_LOCAL_SOCKETS = "on macOS a sandboxed command has no network of its own, so its sockets would be the machine's: leave it false"

export const absolute = z.string().refine(isAbsolute, 'must be an absolute path')

/** The settings of an Account that are no part of its login, alike in both rows. */
export const accountFields = {
  /** The model of each tier this Account offers. A step that asks for a tier goes only to an Account that maps it. */
  models: z
    .object({ economy: z.string().min(1).optional(), standard: z.string().min(1).optional(), frontier: z.string().min(1).optional() })
    .strict()
    .default({}),
  /** Concurrent Attempts for this Account; absent, the row's default. */
  maxConcurrentAttempts: z.number().int().min(1).optional(),
  /** The steps this Account may take. */
  capabilities: z.array(z.string().min(1)).min(1).default(['develop.implement']),
  /** The steps it takes only when no regular Worker is left for them. */
  standby: z.array(z.string().min(1)).min(1).optional(),
  /** The percent used, 1 to 100, from which it takes no step; absent, that of the `work` row. */
  quotaCeilingPercent: z.number().optional(),
}

/** The settings alike in both rows. Each row places them among its own: a refusal names the wrong fields in the order of the schema. */
export const rowFields = {
  /** The backstop for one Attempt, not a budget. Node reduces an out-of-range timer to 1 ms, so the range is checked. */
  timeoutMinutes: z
    .number()
    .positive()
    .max(Math.floor((2 ** 31 - 1) / 60_000))
    .default(60),
  /** Where Attempt directories go: outside the Host home, so the Host home can be denied. */
  root: absolute.default(join(tmpdir(), 'system-attempts')),
  /** Paths the Worker's commands may write besides the worktree, for example a package manager's store. */
  allowWrite: z.array(absolute).default([]),
  /** The `HOME` of the Worker's commands, which they may write. The operator makes the directory. Absent: the operator's home, read-only. */
  commandHome: absolute.optional(),
  /** Default concurrent Attempts for each configured Account. */
  maxConcurrentAttempts: z.number().int().min(1).default(1),
}

/** Refuse what the schema cannot, or would say with only the Account's place in the list: one listed twice, a quota ceiling outside 1 to 100, a step in both lists. */
export function checkAccounts(
  row: string,
  accounts: readonly { ref: string; capabilities: string[]; standby?: string[] | undefined; quotaCeilingPercent?: number | undefined }[],
): void {
  const refs = accounts.map(({ ref }) => ref)
  const twice = refs.find((ref, index) => refs.indexOf(ref) !== index)
  if (twice !== undefined) throw new Error(`the config of the ${row} row lists the Account ${twice} twice`)
  const wrong = accounts.find(({ quotaCeilingPercent: percent }) => percent !== undefined && (percent < 1 || percent > 100))
  if (wrong)
    throw new Error(
      `the config of the ${row} row: the Account ${wrong.ref} has the quotaCeilingPercent ${wrong.quotaCeilingPercent}, which is not from 1 to 100`,
    )
  for (const { ref, capabilities, standby } of accounts) {
    const both = standby?.find((capability) => capabilities.includes(capability))
    if (both !== undefined) throw new Error(`the config of the ${row} row: the Account ${ref} names ${both} in both capabilities and standby`)
  }
}

/** The JSON values on the lines of a CLI's output that `may` hold one it looks for; a line that is no JSON is skipped. */
export function* jsonLines(stdout: string, may: (line: string) => boolean): Generator<any> {
  for (const line of stdout.split('\n')) {
    if (!may(line)) continue
    let value: unknown
    try {
      value = JSON.parse(line)
    } catch {
      continue
    }
    yield value
  }
}

export const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0

/** What a CLI said that a run or a session used. */
export interface Usage {
  inputTokens: number
  cacheReadTokens?: number
  outputTokens: number
  costUsd?: number
}

/** The JSON value on the last line of a CLI's session file that holds `mark`; undefined when that cannot be read. A session can be long, so only that line is made into text. */
export async function lastLine(file: string, mark: string): Promise<any> {
  try {
    const bytes = await readFile(file)
    const found = bytes.lastIndexOf(mark)
    if (found === -1) return undefined
    const end = bytes.indexOf('\n', found)
    return JSON.parse(bytes.toString('utf8', bytes.lastIndexOf('\n', found) + 1, end === -1 ? bytes.length : end))
  } catch {
    return undefined
  }
}

/** What a run used beyond the session it went on in; unknown when the figures do not hold what was used before. */
export function since(before: Usage | undefined, all: Usage | undefined): Usage | undefined {
  if (!before || !all) return all
  const inputTokens = all.inputTokens - before.inputTokens
  const outputTokens = all.outputTokens - before.outputTokens
  if (inputTokens < 0 || outputTokens < 0) return undefined
  const beyond = (a?: number, b?: number) => (a === undefined || b === undefined ? -1 : a - b)
  const cacheReadTokens = beyond(all.cacheReadTokens, before.cacheReadTokens)
  const costUsd = beyond(all.costUsd, before.costUsd)
  return { inputTokens, ...(cacheReadTokens < 0 ? {} : { cacheReadTokens }), outputTokens, ...(costUsd < 0 ? {} : { costUsd }) }
}

/** The Host home, which the launcher sets for every row. */
export const hostHome = () => process.env.DSH_HOME ?? join(homedir(), '.system')

/** Where an Account keeps its login: `given`, a relative path taken from `accounts` in the Host home. */
export const accountDirectory = (given: string) => (isAbsolute(given) ? given : join(hostHome(), 'accounts', given))

const known = new Set<string>()
/** The same directories as the rows name them, for the tools of a CLI: a link on the way is not followed. */
const written = new Set<string>()
/** The login of the Antigravity CLI, in the operator's home. */
export const ANTIGRAVITY_LOGIN = '.gemini/antigravity-cli/antigravity-oauth-token'
/**
 * Every login a sandboxed command is denied, by each row and on every platform: the directories of each Account that a row of
 * this process has listed, and the operator's own of the three CLIs, of SSH and of the GitHub command line.
 */
export const loginPaths = (): string[] => [
  ...known,
  ...['.claude/.credentials.json', '.codex/auth.json', ANTIGRAVITY_LOGIN, '.ssh', '.config/gh'].map((path) => join(homedir(), path)),
]

/** The logins of `loginPaths`, and the directories of the Accounts also as their rows name them. A link that leads there by another name is not listed. */
export const loginNames = (): string[] => [...loginPaths(), ...written]

/** An absolute path of a login directory as its row names it, without a `/` at its end. */
export const asWritten = (given: string) => resolvePath(accountDirectory(given))

/** The program that `command` starts, without symlinks; undefined where none is found, which the start then says. */
export function programOf(command: string): string | undefined {
  const places = command.includes('/') ? [command] : (process.env.PATH ?? '').split(delimiter).map((directory) => join(directory, command))
  for (const place of places) {
    try {
      accessSync(place, constants.X_OK)
      // A directory may be entered, which reads as executable; the start passes over it.
      if (!statSync(place).isFile()) continue
      return realpathSync(place)
    } catch {
      // Not here.
    }
  }
  return undefined
}

/** For each row that serves and whose sandbox must not hide the CLI's own program: where that program is now. */
const serving = new Map<string, () => string | undefined>()
/** Has `openLogin` refuse a login of another row that would hide the program of `row`, until the call it returns. */
export function keepInView(row: string, program: () => string | undefined): () => void {
  serving.set(row, program)
  return () => {
    if (serving.get(row) === program) serving.delete(row)
  }
}

/**
 * Makes the login directories of the Accounts of `row` and returns their real paths, which each turn that starts from then on
 * denies to its sandboxed commands. `check` is given them first and throws to refuse the row. A row that is refused, or one of whose directories
 * cannot be made, leaves none that it made and hides none.
 */
export function openLogin(row: string, given: readonly string[], check: (logins: string[]) => void = () => {}): string[] {
  const directories = given.map(accountDirectory)
  const logins = directories.map(resolved)
  check(logins)
  for (const [other, find] of serving) {
    const program = other === row ? undefined : find()
    const login = program === undefined ? undefined : logins.find((path) => within(program, path))
    if (login !== undefined)
      throw new Error(
        `the ${row} row lists the login directory ${login} of an Account, which holds ${program}, the command of the ${other} row: every login is hidden from the commands of that row, so none would start. Keep the login elsewhere, or install the program elsewhere`,
      )
  }
  /** The directories that were not there, each before the one it is in. */
  const missing: string[] = []
  try {
    const real = directories.map((directory) => {
      // Listed before the call, which can fail with only the outer ones made.
      const absent: string[] = []
      for (let path = directory; !existsSync(path); path = dirname(path)) absent.push(path)
      missing.unshift(...absent)
      mkdirSync(directory, { recursive: true, mode: 0o700 })
      // Native, because macOS compares names in the case the disk has.
      return realpathSync.native(directory)
    })
    for (const path of real) known.add(path)
    for (const name of given) written.add(asWritten(name))
    return real
  } catch (error) {
    for (const path of missing) {
      try {
        // Only while empty: a directory that something was put in stays.
        rmdirSync(path)
      } catch {
        /* It was not made. The reason is that of the refusal. */
      }
    }
    throw error
  }
}

/** The strings of a login file that can be a credential: those of 20 characters or more, at any depth, but under the keys in `shared`, whose values are no secret. None when it cannot be read. */
export function loginValues(file: string, shared: readonly string[]): string[] {
  try {
    const pending: unknown[] = [JSON.parse(readFileSync(file, 'utf8'))]
    const values: string[] = []
    while (pending.length) {
      const value = pending.shift()
      if (typeof value === 'string' && value.length >= 20) values.push(value)
      else if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) if (!shared.includes(key)) pending.push(child)
    }
    return values
  } catch {
    return []
  }
}

/** The homes of the Host, with its socket and its credentials, whether or not they exist. */
export function hostHomes(): string[] {
  const home = homedir()
  return [process.env.DSH_HOME, process.env.SYSTEM_HOME, join(home, '.system'), join(home, '.dsh')].filter(
    (path): path is string => path !== undefined && isAbsolute(path),
  )
}

/**
 * The directories whose sockets let a command act outside a sandbox: the Docker daemon's and, under `/run/user`, those of the
 * operator's session. Whole directories, because bubblewrap before 0.5.0 cannot mount over a socket.
 */
export const SOCKET_DIRECTORIES = ['/run', join(homedir(), '.docker', 'run'), join(homedir(), '.docker', 'desktop')]

/** Whether `path` is `directory` or lies in it, as written. */
export const within = (path: string, directory: string) => path === directory || path.startsWith(directory === '/' ? directory : `${directory}/`)

/** Every place that `path` passes through, each symlink on the way included, a missing part as written; the last is where it leads. */
export function placesOf(path: string): string[] {
  const places: string[] = []
  const left = path.split(sep)
  let at: string = sep
  // As many symlinks as Linux follows, so a loop ends.
  for (let links = 0; left.length > 0; ) {
    const next = resolvePath(at, left.shift()!)
    places.push(next)
    let target: string | undefined
    try {
      if (links < 40) target = readlinkSync(next)
    } catch {
      // No symlink, or not there.
    }
    if (target === undefined) at = next
    else {
      links++
      at = dirname(next)
      if (isAbsolute(target)) at = sep
      left.unshift(...target.split(sep))
    }
  }
  return places
}

/** The path without symlinks and in the case the disk has. Where nothing is there, the place it leads to: no sandboxed command starts with a denied symlink, and one that leads to nothing is one. */
export function resolved(path: string): string {
  try {
    return realpathSync.native(path)
  } catch {
    return placesOf(path).at(-1)!
  }
}

/**
 * The config with the paths its sandboxed commands may write resolved: Claude Code's sandbox skips, without a word, one that is
 * a symlink or does not exist. A `commandHome` that is not there throws, because its commands would have no home.
 */
export function resolveWritable<C extends { sandbox: boolean; allowWrite: string[]; commandHome?: string | undefined }>(config: C): C {
  const { sandbox, allowWrite, commandHome } = config
  if (!sandbox) return config
  if (commandHome !== undefined && !statSync(commandHome, { throwIfNoEntry: false })?.isDirectory())
    throw new Error(`the commandHome ${commandHome} is not a directory: make it, or change the row`)
  return { ...config, allowWrite: allowWrite.map(resolved), ...(commandHome === undefined ? {} : { commandHome: resolved(commandHome) }) }
}

/** The real paths of the sockets that programs hold now and that this user may connect to. */
export function* openSockets(): Generator<string> {
  for (const line of readFileSync('/proc/net/unix', 'utf8').split('\n').slice(1)) {
    // Num RefCount Protocol Flags Type St Inode Path
    const [, named] = /^(?:\S+ +){7}(\/.*)$/.exec(line) ?? []
    if (named === undefined) continue
    let path: string
    try {
      accessSync(named, constants.W_OK)
      path = realpathSync(named)
    } catch {
      continue
    }
    yield path
  }
}

/**
 * The directories of the sockets that programs hold now, that this user may connect to and that lie neither in `hidden` nor in
 * `writable`: an editor or a daemon keeps one anywhere in the home. A datagram socket counts too: it never listens, yet takes
 * messages. A socket whose directory holds the home itself cannot be hidden, so it throws. A socket's path is compared
 * resolved, so `writable` holds resolved paths (`resolveWritable`). A hidden one need not be: where it is a symlink, the
 * directory it leads to is returned and hidden by its own name. One that went while the sockets were read is left out.
 */
export function listeningDirectories(hidden: readonly string[], writable: readonly string[]): string[] {
  const covered = [...hidden, ...writable]
  const found = new Set<string>()
  for (const path of openSockets()) {
    if (covered.some((directory) => within(path, directory))) continue
    if (within(resolved(homedir()), dirname(path)))
      throw new Error(
        `the socket ${path} cannot be hidden from a sandboxed command without hiding the home: stop the program that holds it, or have that program keep its sockets in a directory of their own`,
      )
    found.add(dirname(path))
  }
  return [...found].filter((directory) => existsSync(directory))
}

/**
 * Where Git LFS keeps the files of the repository, which its filter writes on `git add`. Only what is there can be mounted, so
 * it is made for a repository whose configuration names that filter; any other has none.
 */
async function lfsDirectory(repository: string, common: string): Promise<string[]> {
  const directory = join(common, 'lfs')
  if (!existsSync(directory)) {
    // Without a match git exits with 1.
    const filter = await git(repository, ['config', '--get-regexp', '^filter\\.lfs\\.(clean|process)$']).catch(() => '')
    if (filter === '') return []
    mkdirSync(directory, { recursive: true })
  }
  return [directory]
}

/** The real path of the git directory that the worktrees of the repository share. */
export async function commonDirectory(repository: string): Promise<string> {
  const common = (await git(repository, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).replace(/\n$/, '')
  // An older git prints the option it does not know.
  if (!isAbsolute(common))
    throw new Error(
      'the sandbox needs git 2.31 or later: this git does not say where the git directory of the repository is, so it cannot be kept from the commands of the Attempt',
    )
  return realpathSync(common)
}

/**
 * The mounts, as options of bubblewrap, that keep the git directory of the repository from every command of a sandboxed Attempt:
 * read-only as a whole, so that a part which is not there cannot be made either. `commondir` is such a part: git takes
 * the configuration from where it says. Open are the objects, the files of Git LFS and the worktree's own git
 * directory, for a commit, without the two files in it that say where it belongs. Each open one is a mount, which cannot be
 * renamed away. The CLI's own sandbox is made inside these and cannot undo them.
 */
export async function gitMounts(repository: string, worktree: string): Promise<string[]> {
  const common = await commonDirectory(repository)
  const own = worktreeGitDirectory(common, worktree)
  const mount = (kind: '--bind' | '--ro-bind', path: string) => [kind, path, path]
  const lfs = await lfsDirectory(repository, common)
  return [
    ...mount('--ro-bind', common),
    ...[join(common, 'objects'), ...lfs].flatMap((part) => mount('--bind', realpathSync(part))),
    ...mount('--bind', own),
    ...['commondir', 'gitdir'].flatMap((part) => mount('--ro-bind', join(own, part))),
  ]
}

const MAX_STDOUT_BYTES = 64 * 1024 * 1024
const MAX_STDERR_BYTES = 64 * 1024
/** Appended to a stdout that was cut at the limit, so a reader never mistakes the tail for the whole. */
const CAPTURE_CUT_MARKER = '[... truncated at 64 MiB capture limit ...]'
/** Longer than the grace: on an abort bubblewrap ends first, and the command may use all of its grace before the worktree goes. */
const DRAIN_MS = 6_000

export interface SpawnSpec {
  argv: string[]
  cwd: string
  /** Exactly the environment of the child: nothing of this process's own environment is inherited beyond it. */
  env: Record<string, string>
  /** Written to the child's standard input, which is then closed. */
  stdin: string
  signal: AbortSignal
  /** Mounts of the child's namespace, as options of bubblewrap (`gitMounts`): Linux only. */
  mounts?: string[]
  /** The profile of the command's job on macOS: `none` for a CLI that holds its commands in a sandbox of its own. */
  profile?: Profile
  /** The most of its stdout that is kept, of which the end stays. Absent, 64 MiB. */
  stdoutBytes?: number
  /** What puts `argv` in its namespace. Absent, that of this machine. */
  namespace?: Machine['namespace']
}

export interface Spawned {
  /** Settles when the child has exited and its output has been drained; rejects when it could not be started. */
  done: Promise<{ exitCode: number | null; signal: string | null }>
  stdout(): string
  stderr(): string
}

/**
 * A process in a process namespace of its own, over the DSH subprocess service, which owns its process group: abort or
 * exit ends the whole group. Output is bounded (64 MiB of stdout, 64 KiB of stderr). After the child exits its group gets
 * a bounded time to empty, and what a leaked process still holds is terminated, never waited for.
 */
export function spawn(subprocess: SubprocessRuntime, spec: SpawnSpec): Spawned {
  // The service passes on the parent environment minus sensitive names, and a key set to undefined removes one.
  const env: NodeJS.ProcessEnv = { ...spec.env }
  for (const key of Object.keys(process.env)) if (!(key in spec.env)) env[key] = undefined
  const handle = subprocess.spawn({
    argv: (spec.namespace ?? inNamespace)(spec.argv, { profile: spec.profile ?? 'signals' }, ...(spec.mounts ?? [])),
    cwd: spec.cwd,
    env,
    signal: spec.signal,
    graceMs: 5_000,
    stdio: { stdin: { data: spec.stdin }, stdout: { maxBytes: spec.stdoutBytes ?? MAX_STDOUT_BYTES }, stderr: { maxBytes: MAX_STDERR_BYTES } },
  })
  return {
    done: handle.done.then(async (outcome) => {
      const drained = await handle.waitForExit(AbortSignal.timeout(DRAIN_MS)).catch(() => false)
      if (!drained) handle.terminate()
      return { exitCode: outcome.exitCode, signal: outcome.signal }
    }),
    stdout() {
      const read = handle.collected.stdout?.readFrom(0)
      if (!read) return ''
      if (!read.lossy) return read.text
      return `${read.text}${read.text.length > 0 && !read.text.endsWith('\n') ? '\n' : ''}${CAPTURE_CUT_MARKER}\n`
    },
    stderr: () => handle.collected.stderr?.readFrom(0).text ?? '',
  }
}

/** A command that refuses, so git over ssh inside an Attempt fails instead of pushing. */
const GIT_SSH_REFUSAL = `sh -c 'echo "System gives a Worker no push access." >&2; exit 1' --`
/** Names of the Host's environment every Worker keeps. */
const KEEP = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TZ']

/**
 * The environment of a Worker: nothing of the Host's own but `KEEP`, the commit identity of System, the
 * settings by which its git flushes what it stores, and a `GIT_SSH_COMMAND` that refuses. A precaution against accident, not
 * a guarantee: a Worker that unsets the variables gets past it. `HOME` is the real home in this slice (docs/confinement.md).
 */
export function workerEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const key of KEEP) {
    const value = process.env[key]
    if (value) env[key] = value
  }
  const settings = Object.entries(FLUSHED)
  env.GIT_CONFIG_COUNT = `${settings.length}`
  for (const [at, [name, value]] of settings.entries()) Object.assign(env, { [`GIT_CONFIG_KEY_${at}`]: name, [`GIT_CONFIG_VALUE_${at}`]: value })
  return { ...env, GIT_SSH_COMMAND: GIT_SSH_REFUSAL, ...IDENTITY }
}
