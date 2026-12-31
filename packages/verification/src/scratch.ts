/**
 * The scratch directory of an Attempt under the system temp directory, with a linked worktree in `work`. It is named by
 * the Attempt, so that a later Host finds and removes what a killed one left. A command can write there, so nothing in it
 * says where the Host runs git: the caller names the repository.
 */
import { addWorktree, git, GitError, type GitOptions, inTurn } from '@system/git'
import { ATTEMPT_ENV, endProcesses, settleAttempt } from '@system/work/processes'
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmdirSync,
  type Stats,
} from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'

/** What the directory is for; its name begins with it. */
type Kind = 'case' | 'check'

/** The most bytes a file name has. */
const NAME_BYTES = 255

/** Named by the Attempt ID, or by its SHA-256 where the ID makes the name too long. */
function scratchOf(kind: Kind, attempt: string): string {
  const name = `system-${kind}-${attempt}`
  return join(tmpdir(), Buffer.byteLength(name) <= NAME_BYTES ? name : `system-${kind}-${createHash('sha256').update(attempt).digest('hex')}`)
}

/** Make the scratch directory of an Attempt, for its user alone. One that is already there is an error. */
export function makeScratch(kind: Kind, attempt: string): string {
  const scratch = scratchOf(kind, attempt)
  mkdirSync(scratch, { mode: 0o700 })
  return scratch
}

/** The time limit of a checkout: a backstop for a filter or a file system that hangs, not a budget. */
export const CHECKOUT_MS = 30 * 60_000
/** A backstop for git in a repository that does not answer. */
const GIT_MS = 30_000
/** A backstop for `chmod`, which takes a second or two for 100,000 files. */
const CHMOD_MS = 5 * 60_000

/**
 * The environment of the git calls of an Attempt: its mark, no replacement refs, which would change what the pinned commit holds,
 * and no fetch of an object that a partial clone lacks.
 */
export const gitEnv = (attempt: string) => ({ [ATTEMPT_ENV]: attempt, GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1' })

/** The objects of `commit` that `repository`, whose own checkout is sparse, lacks. None where the checkout is not sparse. */
async function lackedBy(repository: string, commit: string, env: Record<string, string>, options: GitOptions): Promise<Set<string>> {
  const sparse = await git(repository, ['config', '--type=bool', '--default=false', '--get', 'core.sparseCheckout'], env, options)
  if (sparse !== 'true\n') return new Set()
  const objects = await git(repository, ['rev-list', '--objects', '--no-walk', '--missing=print', commit, '--'], env, options)
  return new Set(objects.split('\n').flatMap((line) => (line.startsWith('?') ? [line.slice(1)] : [])))
}

/**
 * Make the sparse checkout of `worktree` leave out only the files of the objects `lacked`, and count these. Its patterns say so, and
 * not only its index: a later git in the worktree, such as `git reset --hard`, then leaves the others there.
 */
async function fill(worktree: string, lacked: Set<string>, env: Record<string, string>, options: GitOptions): Promise<number> {
  const missing: string[] = []
  /** Every directory with a file that is there. */
  const holding = new Set<string>()
  // `<mode> <object> <stage>`, a tab and the path.
  for (const entry of (await git(worktree, ['ls-files', '-z', '--stage'], env, options)).split('\0').filter(Boolean)) {
    const path = entry.slice(entry.indexOf('\t') + 1)
    if (lacked.has(entry.split(' ', 2)[1]!)) missing.push(path)
    else for (let above = dirname(path); above !== '.' && !holding.has(above); above = dirname(above)) holding.add(above)
  }
  // Git tries every pattern on every path, so a directory of which all is lacking is one pattern.
  const patterns = new Set(
    missing.map((path) => {
      const parts = path.split('/')
      const directory = parts.slice(1).findIndex((_, end) => !holding.has(parts.slice(0, end + 1).join('/')))
      const named = directory < 0 ? path : `${parts.slice(0, directory + 1).join('/')}/`
      // No pattern can hold a line break, nor this text a byte that is no UTF-8.
      return `!/${named.replace(/[\\*?[ ]/g, '\\$&').replace(/[\n\r\uFFFD]/g, '*')}\n`
    }),
  )
  await git(worktree, ['sparse-checkout', 'set', '--no-cone', '--stdin'], env, { ...options, input: `/*\n${[...patterns].join('')}` })
  return (await git(worktree, ['ls-files', '-t'], env, options)).split('\n').filter((line) => line.startsWith('S ')).length
}

/**
 * Check `commit` out at `worktree`, in the scratch directory of the Attempt, whole also where the repository's own checkout is
 * sparse. An abort and `limitMs` end git, and here also what it started, such as a filter; an abort rejects with the reason
 * of `signal`.
 *
 * With `partial`, a file that the sparse checkout leaves out and whose content the repository lacks is not there, and the answer
 * is how many these are. Any other file that it lacks fails the checkout.
 */
export async function checkOut(
  repository: string,
  worktree: string,
  commit: string,
  attempt: string,
  signal: AbortSignal,
  limitMs = CHECKOUT_MS,
  partial = false,
): Promise<number> {
  const env = gitEnv(attempt)
  const options = { signal, timeoutMs: limitMs }
  try {
    const lacked = partial ? await lackedBy(repository, commit, env, options) : new Set<string>()
    await addWorktree(repository, worktree, commit, env, { ...options, whole: lacked.size === 0 })
    return lacked.size === 0 ? 0 : await fill(worktree, lacked, env, options)
  } catch (error) {
    await endProcesses(attempt)
    signal.throwIfAborted()
    throw error
  }
}

const report = (scratch: string, error: unknown) =>
  void process.stderr.write(`verification: removing ${scratch}: ${error instanceof Error ? error.message : String(error)}\n`)

/** Remove the registration of the checkout of `scratch`, whose files are gone, in the caller's turn. What git cannot remove is reported. */
async function unregister(repository: string, scratch: string, attempt: string, limitMs: number): Promise<void> {
  // Git records the real path, and resolves another one only while its directory is there.
  const worktree = join(realpathSync(tmpdir()), basename(scratch), 'work')
  try {
    // `--force` twice: the registration is locked.
    await git(repository, ['worktree', 'remove', '--force', '--force', worktree], { [ATTEMPT_ENV]: attempt }, { timeoutMs: limitMs })
  } catch (error) {
    // An Attempt that ended before its checkout was made has no registration.
    if (!(error instanceof GitError && error.stderr.includes('is not a working tree'))) report(scratch, error)
  }
}

/** Linux's flag to open a path whatever its mode, which `node:fs` does not name. */
const O_PATH = 0o10000000
/** Where an open directory has a path that stays its own whatever takes its name. */
const OPEN_DIRECTORIES = '/proc/self/fd'

/** What is at `scratch`, a link itself too, held open when the system has `/proc/self/fd`. */
function look(scratch: string): { found?: Stats; fd?: number } {
  if (!existsSync(OPEN_DIRECTORIES)) return { found: lstatSync(scratch, { throwIfNoEntry: false }) }
  try {
    const fd = openSync(scratch, O_PATH | constants.O_NOFOLLOW)
    return { found: fstatSync(fd), fd }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw error
  }
}

/**
 * Give the user access to all of an open directory, `fd`, or of `directory` where none is held open, in a process beside
 * the Host's thread. It never fails: the removal reports what is left.
 */
const openUp = (directory: string, fd: number | undefined, attempt: string, limitMs: number) =>
  new Promise<void>((done) => {
    let child: ChildProcess
    try {
      // The command gets the open directory as its own 3.
      child = spawn('chmod', ['-R', 'u+rwX', fd === undefined ? directory : `${OPEN_DIRECTORIES}/3`], {
        stdio: ['ignore', 'ignore', 'ignore', fd ?? 'ignore'],
        env: { PATH: process.env.PATH, [ATTEMPT_ENV]: attempt },
      })
    } catch {
      // Some errors, such as ENOMEM, are thrown and not emitted.
      return done()
    }
    const timer = setTimeout(() => {
      // Not waited for: on storage that does not answer not even KILL ends it at once.
      child.kill('SIGKILL')
      child.unref()
      done()
    }, limitMs)
    const end = () => {
      clearTimeout(timer)
      done()
    }
    child.on('error', end).on('exit', end)
  })

const reportOther = (scratch: string) => report(scratch, 'it is not the directory the Host made and is left as it is')

/** Leave what a command put in the place of the directory as it is, report it, and remove the registration. */
async function leave(scratch: string, attempt: string, repository: string | undefined, limitMs: number): Promise<void> {
  reportOther(scratch)
  if (!repository) return
  // It may lead anywhere, and git deletes the checkout it finds behind a link: it is out of the way while git runs.
  const aside = join(tmpdir(), `system-left-${randomUUID()}`)
  try {
    renameSync(scratch, aside)
  } catch (error) {
    return report(scratch, error)
  }
  await unregister(repository, scratch, attempt, limitMs)
  try {
    renameSync(aside, scratch)
  } catch (error) {
    report(scratch, `what was in its place stays at ${aside}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * Remove what an Attempt left: its checkout, with the registration in `repository`, and its scratch directory. Without
 * `repository` no git runs. The directory is held open and reached through `/proc/self/fd`, so what takes its name
 * meanwhile is neither changed nor emptied in its place; without `/proc/self/fd` the name has to do. What a command put in
 * the place of the directory is left as it is and reported; a name that is gone is no error. Files that cannot be deleted
 * are an error, after the registration is gone. `limitMs` takes the place of the limits of git and `chmod`.
 */
export async function removeScratch(kind: Kind, attempt: string, repository?: string, limitMs?: number): Promise<void> {
  const scratch = scratchOf(kind, attempt)
  const gitMs = limitMs ?? GIT_MS
  const { found, fd } = look(scratch)
  const inside = fd === undefined ? scratch : `${OPEN_DIRECTORIES}/${fd}`
  /** Other removals in the repository are waited for before the last look at the name, not between that look and git. */
  const turn = <T>(run: () => Promise<T>) => (repository ? inTurn(repository, { [ATTEMPT_ENV]: attempt }, run) : run())
  try {
    if (!found?.isDirectory() || found.uid !== process.getuid?.()) {
      // Looked at again in the turn: something may have taken the name meanwhile, and git deletes behind a link, or what had it may be gone.
      return await turn(async () => {
        if (lstatSync(scratch, { throwIfNoEntry: false })) await leave(scratch, attempt, repository, gitMs)
        else if (repository) await unregister(repository, scratch, attempt, gitMs)
      })
    }
    // A package store is read-only, and what is in it could not be removed.
    await openUp(scratch, fd, attempt, limitMs ?? CHMOD_MS)
    const worktree = join(inside, 'work')
    // The files first: git does not remove a registration whose checkout is there and damaged.
    let failure: unknown
    try {
      await rm(worktree, { recursive: true, force: true })
    } catch (error) {
      failure = error
      // Moved away, what is left does not keep the registration: git removes that of a checkout that is not there.
      try {
        renameSync(worktree, join(inside, `left-${randomUUID()}`))
      } catch {
        // Git may still remove it; the first error is the one to report.
      }
    }
    /** Whether the name still has the directory; `undefined` when it has nothing. One not held open can lose its inode number to a link. */
    const inPlace = () => {
      const now = lstatSync(scratch, { throwIfNoEntry: false })
      return now && now.isDirectory() && now.ino === found.ino && now.dev === found.dev
    }
    const before = await turn(async () => {
      const now = inPlace()
      if (now === false) await leave(scratch, attempt, repository, gitMs)
      else if (repository) await unregister(repository, scratch, attempt, gitMs)
      return now
    })
    if (failure) throw failure
    // The directory last: a Host killed before this leaves what a later one starts from.
    if (fd !== undefined || inPlace()) {
      for (const entry of readdirSync(inside, { encoding: 'buffer' }))
        await rm(Buffer.concat([Buffer.from(`${inside}/`), entry]), { recursive: true, force: true })
    }
    // By name, which may have gone or been taken while git ran: the files are deleted, so that is no failure.
    try {
      if (inPlace()) rmdirSync(scratch)
    } catch (error) {
      if (inPlace()) throw error
    }
    if (before !== false && inPlace() === false) reportOther(scratch)
  } catch (error) {
    // The path of the open directory says nothing to a reader.
    if (error instanceof Error) error.message = error.message.replaceAll(`${inside}/`, `${scratch}/`)
    throw error
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

/** `removeScratch` for a caller that has its result: what cannot be removed is reported and changes nothing. */
export const discardScratch = (kind: Kind, attempt: string, repository?: string, limitMs?: number): Promise<void> =>
  removeScratch(kind, attempt, repository, limitMs).catch((error) => report(scratchOf(kind, attempt), error))

/**
 * End what an earlier Host left of an Attempt of a Work on `repository`. What cannot be removed is reported and does not
 * keep the Attempt.
 */
export async function settleScratch(kind: Kind, attempt: string, repository?: string, limitMs?: number): Promise<boolean> {
  if (!(await settleAttempt(attempt))) return false
  await discardScratch(kind, attempt, repository, limitMs)
  return true
}
