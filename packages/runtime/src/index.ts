import { ATTEMPT_ENV, inNamespace } from '@system/work/processes'
/**
 * One Attempt of a Worker, whatever the Runtime: one turn in a worktree or an empty directory,
 * the change captured as one exact commit or the text returned, and the cleanup. Also the process helper, over DSH's
 * subprocess service, and the environment every Worker is started with.
 */
import { spawn as start } from 'node:child_process'
import { accessSync, constants, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { chmod, open, readdir, type FileHandle } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { addWorktree, captureTree, IDENTITY, pin, removeWorktree } from '@system/git'
import type { WorkerRequest, WorkerResult } from '@system/work'
import { workerReport, type WorkerReport } from '@system/api'
import { z } from 'zod'

/** Claude Code does not support the draft declaration emitted by zod. */
function cliSchema(schema: z.ZodType): string {
  const { $schema, ...result } = z.toJSONSchema(schema)
  return JSON.stringify(result)
}

/** Both CLIs request the same change report that the Work record stores. */
export const FINAL_RESULT_SCHEMA = cliSchema(workerReport)
const textResultSchema = workerReport.pick({ status: true, reason: true }).extend({ text: z.string() })
export const TEXT_FINAL_RESULT_SCHEMA = cliSchema(textResultSchema)

export { prompt } from './prompt.ts'


const REASON_CHARS = 500
export const clip = (text: string) => {
  const one = text.replace(/\s+/g, ' ').trim()
  return one.length <= REASON_CHARS ? one : `${one.slice(0, REASON_CHARS - 1)}…`
}

/** The final result for the step kind, or what is wrong with it. */
export function finalResult(value: unknown, produces?: WorkerRequest['produces']): { status: 'done' | 'blocked'; reason: string; text?: string; criteria?: WorkerReport['criteria'] } | string {
  if (value === undefined) return 'missing structured final result'
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'invalid structured final result: expected an object'
  if (produces !== 'text') {
    const parsed = workerReport.safeParse(value)
    return parsed.success ? parsed.data : `invalid structured final result: ${parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`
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
}

/** What the adapter found. A `failure` is the one-line reason the turn failed; without one the turn is taken as done. */
export interface TurnOutcome {
  report?: WorkerReport
  /** The CLI ended normally with a valid final result, including a blocked result. */
  completed?: boolean
  failure?: string
  /** With a failure: the Worker itself could not work (out of quota, signed out), so another Worker may take the step. */
  unavailable?: WorkerResult['unavailable']
  summary?: string
  text?: string
  log?: string
  prompt?: string
  usage?: WorkerResult['usage']
  /** The model passed to the CLI; absent when the CLI chose its own. */
  model?: string
  /** The Quota reading the CLI printed during the turn. */
  quota?: WorkerResult['quota']
}

export interface AttemptOptions {
  request: WorkerRequest
  /** The directory the Attempt directories go in. */
  root: string
  /** A backstop for a turn that hangs, not a budget. Absent, only a cancel stops the turn. */
  timeoutMs?: number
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
    rm.on('close', (code, signal) => resolve(code === 0 ? undefined : said.split('\n')[0]!.slice(0, LINE_CHARS) || `rm ended with ${signal ?? `exit status ${code}`}`))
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
  const stopped = await openClosed(Buffer.from(path)).then(() => '', (error) => `${message(error)}; `)
  const blocked = await remove(path, attempt)
  // In one line, whatever a name holds.
  if (blocked !== undefined) process.stderr.write(`${source}: removing ${path}, the ${what} of Attempt ${attempt}: ${(stopped + blocked).replace(/\s+/g, ' ')}\n`)
}

/**
 * Runs one Attempt. The order of the result is a cancel (the request's signal), then the time limit, then the turn's own
 * failure, then success. A failed Attempt keeps what it changed when its final result is complete (also when blocked), when
 * the Worker was unavailable and when it reached the time limit; one whose files equal the base then returns it, so a
 * result without a change never says that nothing was changed. It never throws: whatever goes
 * wrong is a `failed` result with a reason. A text step returns its text without capture. The working directory and
 * the Attempt directory are removed whatever happens; one that cannot be removed costs the result nothing.
 */
export async function runAttempt(o: AttemptOptions): Promise<WorkerResult> {
  const { root } = o
  let { request } = o
  const attemptEnv = { [ATTEMPT_ENV]: request.attempt }
  const text = request.produces === 'text'
  const stopper = new AbortController()
  const forward = () => stopper.abort()
  if (request.signal.aborted) forward()
  request.signal.addEventListener('abort', forward, { once: true })
  let timer: NodeJS.Timeout | undefined
  let timedOut = false
  let dir = join(root, pathSafe(request.attempt))
  let worktree = join(dir, 'work')
  let outcome: TurnOutcome = {}
  const cancelled = (): WorkerResult => ({ ...carry(outcome), status: 'cancelled', reason: 'cancelled; the Worker was stopped' })
  try {
    if (request.signal.aborted) return cancelled()
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      // The Attempt runs under the real path of the root.
      dir = join(realpathSync(root), pathSafe(request.attempt))
      worktree = join(dir, 'work')
      if (text && !request.base) mkdirSync(worktree)
      else {
        const { repository, commit } = request.base!
        const add = (from: string) => addWorktree(repository, worktree, from, attemptEnv)
        if (request.kept === undefined) await add(commit)
        else await add(request.kept).catch(() => {
          const { kept: _, ...rest } = request
          request = rest
          return add(commit)
        })
      }
    } catch (error) {
      return { status: 'failed', reason: `could not prepare the ${text && !request.base ? 'working directory' : 'worktree'}: ${message(error)}` }
    }
    let failure: string | undefined
    if (!stopper.signal.aborted) {
      if (o.timeoutMs !== undefined)
        timer = setTimeout(() => {
          timedOut = true
          forward()
        }, o.timeoutMs)
      try {
        outcome = await o.turn({ request, worktree, dir, signal: stopper.signal })
        failure = outcome.failure
      } catch (error) {
        failure = `the Worker could not be run: ${message(error)}`
      }
      // The time limit measures the turn, not the capture after it.
      clearTimeout(timer)
    }
    if (request.signal.aborted) return cancelled()
    if (timedOut) failure = `attempt timed out after ${describe(o.timeoutMs!)}`
    else if (failure === undefined && outcome.completed && outcome.report?.criteria.some(c => c.status !== 'met')) failure = 'the Worker is blocked'
    // The time limit says nothing about the Worker's availability, whatever the turn said as it was stopped.
    const away = timedOut || outcome.unavailable === undefined ? {} : { unavailable: outcome.unavailable }
    const failed = (reason: string): WorkerResult => ({ ...carry(outcome), status: 'failed', reason, ...away })
    const cutOff = timedOut || outcome.unavailable !== undefined
    if (failure !== undefined && (text || !(outcome.completed || cutOff))) return failed(failure)
    if (text) return { ...carry(outcome), status: 'succeeded', text: outcome.text }
    try {
      const { repository, commit } = request.base!
      const subject = request.step
      const change = await captureTree(repository, worktree, commit, `system: ${subject} of ${request.work}\n\nWork: ${request.work}\nAttempt: ${request.attempt}`, attemptEnv)
      await pin(repository, change.commit, attemptEnv)
      if (failure !== undefined) return { ...failed(failure), change }
      return { ...carry(outcome), status: 'succeeded', change }
    } catch (error) {
      return failed(`${failure === undefined ? '' : `${failure}; `}could not capture the change: ${message(error)}`)
    }
  } finally {
    clearTimeout(timer)
    request.signal.removeEventListener('abort', forward)
    if (request.base) await removeWorktree(request.base.repository, worktree, attemptEnv)
    await removeDirectory(dir, request.attempt, 'runtime', 'directory')
    // git keeps the registration of a worktree it may not look into or that lost its `.git` file; with the directory gone it takes it out.
    if (request.base) await removeWorktree(request.base.repository, worktree, attemptEnv)
  }
}

/** The parts of an outcome every result keeps; a figure the Runtime did not report is left out. */
function carry(outcome: TurnOutcome): Omit<WorkerResult, 'status'> {
  return {
    ...(outcome.report === undefined ? {} : { report: outcome.report }),
    ...(outcome.summary === undefined ? {} : { summary: outcome.summary }),
    ...(outcome.log === undefined ? {} : { log: outcome.log }),
    ...(outcome.prompt === undefined ? {} : { prompt: outcome.prompt }),
    ...(outcome.usage === undefined ? {} : { usage: outcome.usage }),
    ...(outcome.model === undefined ? {} : { model: outcome.model }),
    ...(outcome.quota === undefined ? {} : { quota: outcome.quota }),
  }
}

/** The `sandbox` of a Worker row. macOS refuses a sandbox-exec inside another one, and there every command is in one (`work/src/macos.ts`). */
export const sandboxSetting = z.boolean().default(false).refine((on) => !on || process.platform !== 'darwin', "on macOS a command already runs under sandbox-exec, which refuses the CLI's own sandbox inside it: leave it false")

/** The Host home, which the launcher sets for every row. */
export const hostHome = () => process.env.DSH_HOME ?? join(homedir(), '.system')

/** The homes of the Host, with its socket and its credentials, whether or not they exist. */
export function hostHomes(): string[] {
  const home = homedir()
  return [process.env.DSH_HOME, process.env.SYSTEM_HOME, join(home, '.system'), join(home, '.dsh')].filter((path): path is string => path !== undefined && isAbsolute(path))
}

/**
 * The directories whose sockets let a command act outside a sandbox: the Docker daemon's and, under `/run/user`, those of the
 * operator's session. Whole directories, because bubblewrap before 0.5.0 cannot mount over a socket.
 */
export const SOCKET_DIRECTORIES = ['/run', join(homedir(), '.docker', 'run'), join(homedir(), '.docker', 'desktop')]

/** Whether `path` is `directory` or lies in it, as written. */
export const within = (path: string, directory: string) => path === directory || path.startsWith(directory === '/' ? directory : `${directory}/`)

/** The path without symlinks; as written where nothing can be resolved, such as a directory that does not exist. */
export function resolved(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

/**
 * The config with the paths its sandboxed commands may write resolved: Claude Code's sandbox skips, without a word, one that is
 * a symlink or does not exist. A `commandHome` that is not there throws, because its commands would have no home.
 */
export function resolveWritable<C extends { sandbox: boolean; allowWrite: string[]; commandHome?: string | undefined }>(config: C): C {
  const { sandbox, allowWrite, commandHome } = config
  if (!sandbox) return config
  if (commandHome !== undefined && !statSync(commandHome, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`the commandHome ${commandHome} is not a directory: make it, or change the row`)
  return { ...config, allowWrite: allowWrite.map(resolved), ...(commandHome === undefined ? {} : { commandHome: resolved(commandHome) }) }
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
    if (covered.some((directory) => within(path, directory))) continue
    if (within(resolved(homedir()), dirname(path))) throw new Error(`the socket ${path} cannot be hidden from a sandboxed command without hiding the home: move it, or turn allowLocalSockets off`)
    found.add(dirname(path))
  }
  return [...found].filter((directory) => existsSync(directory))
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
  /** How long the child's process group has between TERM and KILL. */
  graceMs?: number
  /** How long after the child exits its process group has to empty; what is left is terminated. */
  drainMs?: number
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
    argv: inNamespace(spec.argv),
    cwd: spec.cwd,
    env,
    signal: spec.signal,
    graceMs: spec.graceMs ?? 5_000,
    stdio: { stdin: { data: spec.stdin }, stdout: { maxBytes: MAX_STDOUT_BYTES }, stderr: { maxBytes: MAX_STDERR_BYTES } },
  })
  return {
    done: handle.done.then(async (outcome) => {
      const drained = await handle.waitForExit(AbortSignal.timeout(spec.drainMs ?? DRAIN_MS)).catch(() => false)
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
 * The environment of a Worker: nothing of the Host's own but `KEEP`, the commit identity of System, and a
 * `GIT_SSH_COMMAND` that refuses. A precaution against accident, not a guarantee: a Worker that
 * unsets the variable gets past it. `HOME` is the real home in this slice (README, "Known limits").
 */
export function workerEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const key of KEEP) {
    const value = process.env[key]
    if (value) env[key] = value
  }
  return { ...env, GIT_SSH_COMMAND: GIT_SSH_REFUSAL, ...IDENTITY }
}
