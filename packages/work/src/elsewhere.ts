/**
 * What the programs on another machine that carry Attempts for a Host do alike (`check-machine.ts` of `verification`,
 * `worker-machine.ts` of `runtime`): the files of an Attempt there, the runner that outlives the connection, and one JSON
 * request on stdin with one JSON answer on stdout. Everything a program keeps is under its `root`:
 *
 *   attempts/<Attempt ID>            gets its name whole, with `request.json` in it, or not at all
 *   attempts/<Attempt ID>/runner     the process that runs the Attempt: whoever makes this file runs it, so it runs once
 *   attempts/<Attempt ID>/result.json  the outcome, written whole or not at all
 *   attempts/<Attempt ID>~...        a directory that is being filled or removed
 *   tmp/<mark of the Attempt>        the temporary directory of its runner
 *   stopped/<Attempt ID>             says that a stop has come, so a start that comes after it does nothing
 *   repositories/<name>.git          bare repositories that only save sending the same commits again
 */
import { spawn } from 'node:child_process'
import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { git } from '@system/git'
import { z } from 'zod'
import { ATTEMPT_ENV, settleAttempt } from './processes.ts'

/** A name that is one plain path segment: no separator, no `..`, no leading dot or dash. `~` is left for the program's own names. */
export const plain = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/, 'not a plain name')
export const sha = z.string().regex(/^[0-9a-f]{40}$/, 'not a commit')

/** How long a stop is remembered: longer than any call that carries a start can last. */
const STOPPED_MS = 86_400_000
/** How long a runner may take to begin: under the Host's limit for a call. */
const BEGIN_MS = 20_000
/** How long the environment of a process may be closed to its own user while it ends. */
const DYING_MS = 1_000

export const message = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 2000)
const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code ?? ''
const taken = (error: unknown) => ['EEXIST', 'ENOTEMPTY'].includes(codeOf(error))
export const list = (dir: string) => (existsSync(dir) ? readdirSync(dir) : [])
/** Whether the process has ended, also when nobody has reaped it, or its number is that of another user's. Its environment cannot be read then. */
function ended(pid: number): boolean {
  if (![process.getuid!(), undefined].includes(statSync(`/proc/${pid}`, { throwIfNoEntry: false })?.uid)) return true
  try {
    return /\) [ZX] [^)]*$/.test(readFileSync(`/proc/${pid}/stat`, 'utf8'))
  } catch (error) {
    if (['ENOENT', 'ESRCH'].includes(codeOf(error))) return true
    throw error
  }
}
/** Whether something has this name. It throws where that cannot be read. */
export const there = (path: string) => lstatSync(path, { throwIfNoEntry: false }) !== undefined
/** In milliseconds; of what another call has just removed, none. */
const age = (path: string) => Date.now() - (statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? Infinity)
/** A directory made elsewhere gets its name at once and whole; one that is already there stays. */
function settleIn(made: string, path: string): void {
  try {
    renameSync(made, path)
  } catch (error) {
    rmSync(made, { recursive: true, force: true })
    if (!taken(error)) throw error
  }
}

/** The Attempts kept under `root` by `program`, whose command `run <Attempt ID>` is the runner. `mark` marks the processes of an Attempt. */
export function keptAttempts<Asked extends object>({ root, program, mark }: { root: string; program: string; mark: (attempt: string) => string }) {
  const attempts = join(root, 'attempts')
  const stopped = join(root, 'stopped')
  const directory = (attempt: string) => join(attempts, attempt)
  const temporary = (attempt: string) => join(root, 'tmp', mark(attempt))
  /** What was asked for the Attempt kept in `dir`; undefined where there is none, or a machine that went down left it unwritten. It throws where it cannot be read. */
  const askedIn = (dir: string): Asked | undefined => {
    try {
      return JSON.parse(readFileSync(join(dir, 'request.json'), 'utf8')) as Asked
    } catch (error) {
      if (codeOf(error) === 'ENOENT' || error instanceof SyntaxError) return undefined
      throw error
    }
  }
  /** The process ID of the runner while it lives. It throws where that cannot be read, or no runner has begun. */
  const runner = async (attempt: string): Promise<number | undefined> => {
    const file = join(directory(attempt), 'runner')
    if (!there(file)) throw new Error(`no runner of Attempt ${attempt} has begun: send its start again`)
    const pid = Number(readFileSync(file, 'utf8'))
    for (const end = performance.now() + DYING_MS; ; await delay(25)) {
      try {
        // The number may belong to another process by now; the mark does not.
        return readFileSync(`/proc/${pid}/environ`, 'utf8')
          .split('\0')
          .includes(`${ATTEMPT_ENV}=${mark(attempt)}`)
          ? pid
          : undefined
      } catch (error) {
        if (['ENOENT', 'ESRCH'].includes(codeOf(error)) || ended(pid)) return undefined
        if (performance.now() > end) throw error
      }
    }
  }
  const done = (attempt: string) => there(join(directory(attempt), 'result.json'))
  const markStopped = (attempt: string): void => {
    mkdirSync(stopped, { recursive: true, mode: 0o700 })
    writeFileSync(join(stopped, attempt), '')
  }

  return {
    attempts,
    directory,
    temporary,
    askedIn,
    runner,
    done,
    /** Keeps an Attempt with its files, unless it is there. */
    make(attempt: string, asked: Asked, files: Record<string, Buffer> = {}): void {
      mkdirSync(attempts, { recursive: true, mode: 0o700 })
      const made = mkdtempSync(join(attempts, `${attempt}~`))
      writeFileSync(join(made, 'request.json'), JSON.stringify(asked), { flush: true })
      for (const [name, bytes] of Object.entries(files)) writeFileSync(join(made, name), bytes)
      settleIn(made, directory(attempt))
    },
    /**
     * Leaves a runner behind in a session of its own, unless the Attempt has one, and returns once one lives without this
     * connection, or lived. A second start may find that the first got no further than the directory: two runners settle by
     * `claim` who runs the Attempt. When none begins in time, none is left that could begin later. `secret` goes to the runner
     * on its stdin and nowhere else.
     */
    async begin(attempt: string, secret?: string): Promise<void> {
      const begun = join(directory(attempt), 'runner')
      if (!existsSync(begun)) {
        const child = spawn(process.execPath, [program, 'run', attempt], {
          cwd: '/',
          detached: true,
          stdio: [secret === undefined ? 'ignore' : 'pipe', 'ignore', 'ignore'],
          env: { ...process.env, TMPDIR: temporary(attempt), [ATTEMPT_ENV]: mark(attempt) },
        })
        child.unref()
        // One that ended already is told by the wait below.
        child.stdin?.on('error', () => {})
        child.stdin?.end(secret)
      }
      for (const end = performance.now() + BEGIN_MS; !existsSync(begun); await delay(25)) {
        if (performance.now() > end) throw new Error(`no runner began${(await settleAttempt(mark(attempt))) ? '' : ', and one may still begin'}`)
      }
    },
    /** Whether this process is the one that runs the Attempt. */
    claim(attempt: string): boolean {
      const own = join(directory(attempt), `runner~${process.pid}`)
      writeFileSync(own, String(process.pid))
      try {
        linkSync(own, join(directory(attempt), 'runner'))
        return true
      } catch (error) {
        if (taken(error)) return false
        throw error
      } finally {
        rmSync(own, { force: true })
      }
    },
    /** Aborted when this process, a runner, is asked to end. */
    ending(): AbortSignal {
      const ending = new AbortController()
      for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(signal, () => ending.abort(new Error(`the runner was ended by ${signal}`)))
      return ending.signal
    },
    /** Keeps the outcome, JSON, for `fetched`. */
    finish(attempt: string, outcome: string): void {
      const whole = join(directory(attempt), `result~${process.pid}`)
      writeFileSync(whole, outcome, { flush: true })
      renameSync(whole, join(directory(attempt), 'result.json'))
    },
    fetched: (attempt: string) => JSON.parse(readFileSync(join(directory(attempt), 'result.json'), 'utf8')) as object,
    /** `gone` and `unknown` are said only of what was seen: what cannot be read throws. */
    async status(attempt: string): Promise<{ state: 'running' | 'done' | 'gone' | 'unknown' }> {
      if (!there(directory(attempt))) return { state: 'unknown' }
      if (done(attempt)) return { state: 'done' }
      if ((await runner(attempt)) !== undefined) return { state: 'running' }
      // It may have ended between the two looks.
      return { state: done(attempt) ? 'done' : 'gone' }
    },
    /**
     * Leaves the mark of the stop, then ends the Attempt by `end`, which may be called twice; `did` says in a refusal what it does.
     * A machine that can make no new file does the second all the same, which may make room for the mark. A start can have come
     * before a late mark without seeing it, so then the Attempt is ended again.
     */
    async stopping<T>(attempt: string, did: string, end: () => Promise<T>): Promise<T> {
      let unmarked: unknown
      try {
        markStopped(attempt)
      } catch (error) {
        unmarked = error
      }
      const answer = await end().catch((error: unknown) => {
        // Its own error comes first, because a Host reads how it begins, and leaves room for the other: an answer cuts what is long.
        throw unmarked === undefined
          ? error
          : new Error(`${message(error).slice(0, 1000)}; the stop of Attempt ${attempt} could not be marked: ${message(unmarked)}`)
      })
      if (unmarked === undefined) return answer
      try {
        markStopped(attempt)
      } catch (error) {
        throw new Error(`Attempt ${attempt} was ${did}, but its stop could not be marked: ${message(error)}`)
      }
      return end()
    },
    isStopped: (attempt: string) => there(join(stopped, attempt)),
    /** Removes, by `remove`, each Attempt older than `keepMs` says, and forgets old stops of Attempts that are gone. What fails is left for the next time. */
    async sweep(keepMs: (asked: Asked | undefined) => number, remove: (attempt: string) => Promise<unknown>): Promise<void> {
      for (const name of list(attempts)) {
        const dir = join(attempts, name)
        try {
          const asked = askedIn(dir)
          if (age(asked ? join(dir, 'request.json') : dir) > keepMs(asked)) await remove(name.split('~')[0]!)
        } catch (error) {
          process.stderr.write(`${name} was not removed: ${message(error)}\n`)
        }
      }
      for (const name of list(stopped)) {
        if (age(join(stopped, name)) > STOPPED_MS && !existsSync(directory(name))) rmSync(join(stopped, name), { force: true })
      }
    },
  }
}

/** Makes the bare repository `repository` when it is not there, and fetches `refspecs` into it from the file `bundle`. */
export async function receive(repository: string, bundle: string | undefined, refspecs: string[], env: Record<string, string>): Promise<void> {
  if (!existsSync(repository)) {
    mkdirSync(dirname(repository), { recursive: true, mode: 0o700 })
    const made = mkdtempSync(`${repository}~`)
    await git(made, ['init', '--quiet', '--bare'], env)
    settleIn(made, repository)
  }
  // A collection in the background would be a process left behind.
  if (bundle !== undefined)
    await git(
      repository,
      ['-c', 'gc.autoDetach=false', '-c', 'maintenance.autoDetach=false', 'fetch', '--quiet', '--no-tags', '--no-write-fetch-head', bundle, ...refspecs],
      env,
    )
}

/** The request as `schema` has it. What is refused is named by its place, never by its value: a value can be a secret. */
export function requestOf<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const parsed = schema.safeParse(value)
  if (!parsed.success)
    throw new Error(`the request is not valid: ${parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`)
  return parsed.data
}

/** The program: `run <Attempt ID>` is the runner; without arguments it answers the one request on its stdin. */
export async function serve(run: (attempt: string) => Promise<void>, answer: (request: unknown) => Promise<object>): Promise<void> {
  // A shell started by ssh seldom has this Node on its PATH, and an Attempt finds `node` and `corepack` there.
  process.env.PATH = [dirname(process.execPath), process.env.PATH].filter(Boolean).join(delimiter)
  const [command, attempt] = process.argv.slice(2)
  if (command === 'run' && attempt) return run(attempt)
  let text = ''
  for await (const chunk of process.stdin.setEncoding('utf8')) text += chunk
  // A caller that has gone away reads no answer.
  process.stdout.on('error', () => {})
  const answered = async () => {
    let request: unknown
    try {
      request = JSON.parse(text)
    } catch {
      // The error of the parser quotes the request.
      throw new Error('the request is no JSON')
    }
    return answer(request)
  }
  process.stdout.write(`${JSON.stringify(await answered().catch((error: unknown) => ({ refused: message(error) })))}\n`)
}
