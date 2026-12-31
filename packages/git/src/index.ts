/**
 * The git operations System runs: one safe `git` call (no hooks, no signing, no prompt), an exact commit pinned from a
 * ref, a detached worktree added and removed, a worktree captured as one exact commit, the files of a plain folder as a
 * commit, a branch created once, and one file committed.
 * Callers also use git() for explicit remote fetches and pushes.
 */
import { execFile } from 'node:child_process'
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { lstat, readdir, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve as resolvePath } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'

const run = promisify(execFile)
/** What can make a call sign. An annotated tag asks `tag.forceSignAnnotated` only where `tag.gpgSign` is not set. */
const SIGNING = ['commit.gpgSign', 'tag.gpgSign', 'push.gpgSign']
/**
 * The events git has a hook for. `core.hooksPath` stops the files in the hooks directory, and `hook.<event>.enabled` those that a
 * configuration names (`hook.<name>.event`), whatever their names (docs/call-git.md, "Hooks and signing").
 */
const EVENTS = [
  'applypatch-msg',
  'pre-applypatch',
  'post-applypatch',
  'pre-commit',
  'pre-merge-commit',
  'prepare-commit-msg',
  'commit-msg',
  'post-commit',
  'pre-rebase',
  'post-rewrite',
  'post-checkout',
  'post-merge',
  'pre-push',
  'pre-receive',
  'update',
  'proc-receive',
  'post-receive',
  'post-update',
  'push-to-checkout',
  'reference-transaction',
  'pre-auto-gc',
  'post-index-change',
]
/** With these git flushes the objects and refs that it writes to the disk (docs/call-git.md, "What is flushed to the disk"). */
export const FLUSHED = { 'core.fsync': 'committed', 'core.fsyncMethod': 'batch' }
const FLUSH = Object.entries(FLUSHED).flatMap(([name, value]) => ['-c', `${name}=${value}`])
/** Never run repository hooks or sign, nor refuse a file because its line ends would not come back as they are (`core.safecrlf`). */
const SAFE = [
  'core.hooksPath=/dev/null',
  'core.fsmonitor=false',
  'core.safecrlf=false',
  ...SIGNING.map((name) => `${name}=false`),
  ...EVENTS.map((event) => `hook.${event}.enabled=false`),
].flatMap((setting) => ['-c', setting])
/** The commit identity of the product: every commit System makes is by System, whoever asked for it. */
export const IDENTITY = {
  GIT_AUTHOR_NAME: 'System',
  GIT_AUTHOR_EMAIL: 'system@localhost',
  GIT_COMMITTER_NAME: 'System',
  GIT_COMMITTER_EMAIL: 'system@localhost',
}
/**
 * A read never takes the optional index lock (it must not race the user's own git), never fetches a missing object lazily
 * from a promisor remote, and never downloads LFS content. A commit is read as it is, not as `refs/replace` has it.
 */
const HARDEN = { GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_LFS_SKIP_SMUDGE: '1', GIT_NO_REPLACE_OBJECTS: '1' }

const SHA = /^[0-9a-f]{40}$/

/** An exact state of a repository: the commit, its tree, and for a capture the commit it was made on. */
export interface GitTree {
  repository: string
  commit: string
  tree: string
  parent?: string
}

/** What a capture gives. */
export interface Captured extends GitTree {
  /** The paths that are not in the commit though the worktree has them, a few by name and in one line. Absent, the capture is whole. */
  leftOut?: string
}

/** What a call may ask beyond its arguments. */
export interface GitOptions {
  /** A backstop only: the call is killed after this long in total. Absent, nothing kills a call that is making progress. */
  timeoutMs?: number
  /** The call is killed and fails once it has written more than this. Absent, nothing bounds what the caller has to hold: a text longer than Node can hold ends the process. */
  maxBytes?: number
  /** Written to git's standard input, which is then closed. */
  input?: string
  /** Aborted, the call is killed and fails. */
  signal?: AbortSignal
  /** False, git is not told to flush what it writes: for a call that has little time. */
  flush?: boolean
}

/** A failed git call; `exitCode` is the exit status (a number) or the system error code, `stdout` what it wrote before failing. Its message is for humans: read the fields. */
export class GitError extends Error {
  readonly exitCode: number | string | undefined
  readonly stdout: string
  readonly stderr: string
  /** Whether the call wrote more than its `maxBytes`. */
  get tooLarge(): boolean {
    return this.exitCode === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
  }
  /** Whether another git holds a lock that the call needs, or left it behind. */
  get locked(): boolean {
    return /\.lock': File exists/.test(this.stderr)
  }
  constructor(message: string, exitCode: number | string | undefined, stdout: string, stderr: string) {
    super(message)
    this.name = 'GitError'
    this.exitCode = exitCode
    this.stdout = stdout
    this.stderr = stderr
  }
}

/**
 * The environment is built from nothing but PATH and HOME, so no repository selector of the caller's process (GIT_DIR,
 * GIT_WORK_TREE, GIT_INDEX_FILE, GIT_CONFIG*, GIT_OBJECT_DIRECTORY, GIT_NAMESPACE...) reaches git; only an explicit `env`
 * argument may set one.
 */
function environment(env: Record<string, string>): Record<string, string> {
  return {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    HOME: process.env.HOME ?? '/',
    ...HARDEN,
    ...IDENTITY,
    GIT_TERMINAL_PROMPT: '0',
    ...env,
  }
}

function failure(error: unknown, args: string[], dir: string, { timeoutMs, maxBytes }: GitOptions): GitError {
  const e = error as Error & { code?: number | string; killed?: boolean; stdout?: string | Buffer; stderr?: string | Buffer }
  const stderr = (e.stderr ?? '').toString()
  const said =
    e.code === 'ENOENT'
      ? 'git is not installed'
      : e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
        ? `it wrote more than ${maxBytes} bytes`
        : e.killed && timeoutMs !== undefined
          ? `it took longer than ${timeoutMs / 1000} s`
          : (stderr || e.message).trim()
  const command = args.find((arg, at) => arg !== '-c' && args[at - 1] !== '-c')
  return new GitError(`git ${command} in ${dir} failed: ${said}`, e.code, (e.stdout ?? '').toString(), stderr)
}

export async function git(dir: string, args: string[], env: Record<string, string> = {}, options: GitOptions = {}): Promise<string> {
  return (await ran(dir, args, env, options)).stdout
}

/** `git`, with what it said on its standard error: some of what it passes over is told only there. */
async function ran(dir: string, args: string[], env: Record<string, string>, options: GitOptions): Promise<{ stdout: string; stderr: string }> {
  // Git silently ignores -C '' and would operate on the caller's checkout instead.
  if (dir === '') throw new GitError(`git ${args[0]} failed: empty working directory`, undefined, '', '')
  const { timeoutMs, maxBytes = Infinity, input, signal, flush = true } = options
  try {
    const call = run('git', ['-C', dir, ...SAFE, ...(flush ? FLUSH : []), ...args], {
      env: environment(env),
      maxBuffer: maxBytes,
      killSignal: 'SIGKILL',
      ...(timeoutMs === undefined ? {} : { timeout: timeoutMs }),
      ...(signal === undefined ? {} : { signal }),
    })
    // Always send EOF, including when no input was supplied. Git's exit, not a late EPIPE, is the call's result.
    call.child.stdin?.on('error', () => {})
    call.child.stdin?.end(input)
    return await call
  } catch (error) {
    throw failure(error, args, dir, options)
  }
}

/** The full object id `rev` names as a commit (or `tree`), or undefined when it names none: `rev-parse --verify --quiet` exits 1 for that, and any other failure is a GitError. */
export async function resolve(repo: string, rev: string, kind: 'commit' | 'tree' = 'commit', signal?: AbortSignal): Promise<string | undefined> {
  try {
    return (await git(repo, ['rev-parse', '--verify', '--quiet', `${rev}^{${kind}}`], {}, { signal })).trim()
  } catch (e) {
    if (e instanceof GitError && e.exitCode === 1) return undefined
    throw e
  }
}

/** The top directory of the repository or worktree holding `path`, with symlinks resolved. Not inside one is a GitError. */
export async function toplevel(path: string): Promise<string> {
  const output = await git(path, ['rev-parse', '--show-toplevel'])
  // Remove only the LF written by rev-parse: trailing whitespace may distinguish two sibling repositories.
  return realpathSync(output.endsWith('\n') ? output.slice(0, -1) : output)
}

/** Resolve `ref` in the repository that contains `path` to its exact commit and tree. */
export async function snapshot(path: string, ref = 'HEAD'): Promise<GitTree> {
  const repository = await toplevel(path)
  const commit = await resolve(repository, ref)
  const tree = commit && (await resolve(repository, commit, 'tree'))
  if (!commit || !tree || !SHA.test(commit) || !SHA.test(tree)) throw new Error(`could not resolve ${ref} in ${repository}`)
  return { repository, commit, tree }
}

/**
 * About how long `pin` waits for the lock of its ref. Git's own 100 ms can pass while another call flushes the same ref on a slow
 * disk, and a lock that was left behind may not take the 10 seconds that the Host has for its whole stop.
 */
const REF_LOCK_MS = 3_000

/** Keep a commit reachable so garbage collection never drops the subject of a record. */
export async function pin(repository: string, commit: string, env: Record<string, string> = {}, signal?: AbortSignal): Promise<void> {
  await git(repository, ['-c', `core.filesRefLockTimeout=${REF_LOCK_MS}`, 'update-ref', `refs/system/artifacts/${commit}`, commit], env, { signal })
}

/** What `git worktree add` says when its registration went after it made the directory and before it locked it. */
const PRUNED = /[/']worktrees\/[^/\n]+\/locked' for writing: No such file or directory$/m

/** A backstop for the removal of a worktree that was not finished. */
const REMOVAL_MS = 30_000

/**
 * Check `commit` out, detached, into a new worktree at `path`, locked (`git worktree lock`): a `git worktree prune` run
 * where `path` cannot be seen would otherwise drop its registration, and the capture would fail with "not a git
 * repository". git never prunes a locked worktree.
 *
 * Only the registration has a turn; the files come after it, however long that takes. When the registration passes
 * `timeoutMs`, or the files fail to come, are aborted or pass it, the worktree is removed with its registration, in at most
 * `timeoutMs` and `REMOVAL_MS`: what a removal that hangs leaves is the caller's to settle. A process that ends in between
 * leaves a registered worktree without its files, which `removeWorktree` removes. An abort is heard before the registration
 * and during the checkout. It ends git and no filter that git started: that is the caller's to end.
 *
 * A `git worktree prune` of another process, which a fetch or commit can start, takes a registration that is not locked yet.
 * Git then fails with nothing made at `path`, and the registration is tried once more, with a `timeoutMs` of its own.
 *
 * `git worktree add` gives the worktree the patterns of the sparse checkout of `repository`, which is refused. With `whole` they
 * are dropped instead, so every file of the commit comes, and no later git in the worktree leaves one out again, as it would
 * after a mere `-c core.sparseCheckout=false` here.
 */
export async function addWorktree(
  repository: string,
  path: string,
  commit: string,
  env: Record<string, string> = {},
  options: Pick<GitOptions, 'signal' | 'timeoutMs'> & { whole?: boolean } = {},
): Promise<void> {
  const { signal, timeoutMs, whole } = options
  const worktree = resolvePath(repository, path)
  let made = false
  try {
    await inTurn(repository, env, async () => {
      // Not killed halfway by an abort: a registration without its directory's name is one that git does not find again.
      signal?.throwIfAborted()
      const taken = existsSync(join(worktree, '.git'))
      const add = () => git(repository, ['worktree', 'add', '--detach', '--quiet', '--lock', '--no-checkout', path, commit], env, { timeoutMs })
      try {
        await add().catch((error: unknown) => {
          if (error instanceof GitError && PRUNED.test(error.stderr)) return add()
          throw error
        })
        made = true
      } catch (error) {
        // Without an exit status git was killed, and may have made it. One that refused has made nothing, and what is there is another's.
        made = !taken && error instanceof GitError && !error.exitCode
        throw error
      }
    })
    const patterns = () => join(pointer(join(worktree, '.git'), 'gitdir: '), 'info', 'sparse-checkout')
    if (whole) rmSync(patterns(), { force: true })
    // What `git worktree add` itself runs for the files. Named, so that git looks for no repository around a worktree that is gone.
    await git(
      worktree,
      ['reset', '--hard', '--quiet', '--no-recurse-submodules'],
      { ...env, GIT_DIR: join(worktree, '.git'), GIT_WORK_TREE: worktree },
      { signal, timeoutMs },
    )
    if (!whole && existsSync(patterns())) throw new Error(`${repository} shows only some of its files: run \`git sparse-checkout disable\` there`)
  } catch (error) {
    if (made) await removeWorktree(repository, worktree, env, Math.min(timeoutMs ?? REMOVAL_MS, REMOVAL_MS))
    throw error
  }
}

/** The longest a call waits for those before it in its repository: they take milliseconds, unless git has many files to delete or hangs. */
const TURN_MS = 10_000
/** A backstop for the question where a repository is, which reads two small files. */
const WHERE_MS = 2_000
/** The end of the last call asked for in each repository, by its common directory. */
const turns = new Map<string, Promise<void>>()

/**
 * Do `run`, which has git read, add or remove registrations of worktrees, after the calls of this process that came before it
 * in the same repository. `git worktree add`, `remove` and `list` read every registration, and fail with "failed to
 * read .../commondir" when another one goes meanwhile. After `TURN_MS` it no longer waits, so one that hangs does not
 * hold the others. Not inside another turn of the same repository: it would wait for itself.
 */
export async function inTurn<T>(repository: string, env: Record<string, string>, run: () => Promise<T>): Promise<T> {
  // A linked checkout shares the registrations of its repository.
  const key = await git(repository, ['rev-parse', '--git-common-dir'], env, { timeoutMs: WHERE_MS })
    .then((directory) => realpathSync(resolvePath(repository, directory.replace(/\n$/, ''))))
    .catch(() => repository)
  const before = turns.get(key)
  let end = () => {}
  const turn = new Promise<void>((done) => {
    end = done
  })
  turns.set(key, turn)
  let timer: NodeJS.Timeout | undefined
  try {
    if (before)
      await Promise.race([
        before,
        new Promise<void>((done) => {
          timer = setTimeout(done, TURN_MS)
        }),
      ])
    clearTimeout(timer)
    return await run()
  } finally {
    end()
    if (turns.get(key) === turn) turns.delete(key)
  }
}

/** Whether `path` is registered as a linked worktree of the repository, its directory present or not. The repository's own checkout is not one. */
export async function hasWorktree(repository: string, path: string, env: Record<string, string> = {}, signal?: AbortSignal): Promise<boolean> {
  // The first entry is the repository itself.
  const [, ...linked] = (await inTurn(repository, env, () => git(repository, ['worktree', 'list', '--porcelain'], env, { signal })))
    .split('\n')
    .filter((line) => line.startsWith('worktree '))
  return linked.includes(`worktree ${path}`)
}

/**
 * Remove the worktree at `path` and its registration, locked or not, its directory present or not (`--force` twice). It
 * never runs a repository-wide `git worktree prune`. Cleanup is best-effort, and git is ended after `timeoutMs`. Never
 * unlink the path after git returns: it may no longer be our worktree.
 */
export async function removeWorktree(repository: string, path: string, env: Record<string, string> = {}, timeoutMs?: number): Promise<void> {
  await inTurn(repository, env, () => git(repository, ['worktree', 'remove', '--force', '--force', path], env, { timeoutMs })).catch(() => undefined)
}

/** Longer than any path git writes into such a file; a Worker can leave one of any size. */
const POINTER_BYTES = 16 * 1024

/** The text of a file that a Worker can have written. Never a link, a pipe or a file of more than `bytes`. */
function plain(file: string, bytes: number): string {
  const held = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const found = fstatSync(held)
    if (!found.isFile() || found.size > bytes) throw new Error(`not a file of at most ${bytes} bytes`)
    return readFileSync(held, 'utf8')
  } finally {
    closeSync(held)
  }
}

/** The path that a file of one line names, taken from the directory of the file. */
function pointer(file: string, prefix = ''): string {
  const text = plain(file, POINTER_BYTES)
  if (!text.startsWith(prefix)) throw new Error(`no ${prefix}`)
  return resolvePath(dirname(file), text.slice(prefix.length).replace(/\r?\n$/, ''))
}

/**
 * The git directory that `git worktree add` made for `worktree` in `common`, the common git directory of the repository. Files
 * are read here and no git is run: the `.git` file of a worktree is a Worker's to write, and git goes where it leads. It must
 * name a directory of `common/worktrees` that names this worktree back; anything else throws.
 */
export function worktreeGitDirectory(common: string, worktree: string): string {
  try {
    if (!lstatSync(worktree).isDirectory()) throw new Error('not a directory')
    const own = pointer(join(worktree, '.git'), 'gitdir: ')
    const known = join(realpathSync(common), 'worktrees', basename(own))
    if (!lstatSync(known).isDirectory() || realpathSync(own) !== known) throw new Error('not a worktree of the repository')
    const back = pointer(join(known, 'gitdir'))
    if (basename(back) !== '.git' || realpathSync(dirname(back)) !== realpathSync(worktree)) throw new Error('the git directory of another worktree')
    return known
  } catch (error) {
    throw new Error(`${worktree} is not a git repository of its own`, { cause: error })
  }
}

/** The mode of a link to a commit, as a submodule is recorded. */
const GITLINK = '160000'
/** One path in each line, as git reads them. */
const lines = (paths: string[]) => paths.map((path) => `${path}\n`).join('')
/** The path of a line of `ls-files --stage` or `diff-tree`, as git quotes it. */
const pathOf = (line: string) => line.slice(line.indexOf('\t') + 1)

const ESCAPES: Record<string, string> = { a: '\x07', b: '\b', t: '\t', n: '\n', v: '\v', f: '\f', r: '\r' }
/** A path as git writes it, to be read. */
const readable = (path: string) => unquoted(path).toString()
/** The bytes of a path as git writes it with `core.quotePath`: a name need not be UTF-8. */
function unquoted(path: string): Buffer {
  if (!path.startsWith('"')) return Buffer.from(path)
  return Buffer.from(
    path.slice(1, -1).replace(/\\([0-7]{3}|.)/g, (_, code: string) => (code.length === 3 ? String.fromCharCode(parseInt(code, 8)) : (ESCAPES[code] ?? code))),
    'latin1',
  )
}

/** The file or directory in `worktree` that git names `path`. */
const at = (worktree: string, path: string) => Buffer.concat([Buffer.from(`${worktree}/`), unquoted(path)])

/** Whether `path` is a directory in `worktree`, a resolved path, and no symlink leads to it. */
async function isDirectoryIn(worktree: string, path: string): Promise<boolean> {
  const full = at(worktree, path)
  try {
    return (await lstat(full)).isDirectory() && (await realpath(full, 'buffer')).equals(full)
  } catch {
    return false
  }
}

/** The paths of the directories git could not open and of the tracked files it could not look at, from what it said. It says no more, and ends well. */
const unseen = (stderr: string) =>
  [...stderr.matchAll(/^(?:warning: could not open directory|error: cannot lstat) '(.*)$/gm)].map(([, rest]) => rest!.replace(/': [^']*$/, ''))

/**
 * The directories, as git writes them, of those of `paths` that cannot be looked at: one may be listed and not entered, or its
 * path with the name of a file is longer than a call takes. Git ends at the first new file in one.
 */
async function notEntered(worktree: string, paths: string[]): Promise<string[]> {
  const closed = new Set<string>()
  for (const path of paths) {
    const directory = path.slice(0, path.lastIndexOf('/') + 1) + (path.startsWith('"') ? '"' : '')
    if (!path.includes('/') || closed.has(directory)) continue
    await lstat(at(worktree, path)).catch(() => closed.add(directory))
  }
  return [...closed]
}

const NAMES = 3
const NAME_CHARS = 200
const ODD = /[\p{C}\p{Zl}\p{Zp}]/gu
/** A few of the names in one line. One that a line cannot hold, or that looks quoted, is quoted. */
function named(names: Set<string>): string {
  const few = [...names]
    .slice(0, NAMES)
    .map((name) => {
      const cut = name.length <= NAME_CHARS ? name : `${name.slice(0, NAME_CHARS)}…`
      return cut.search(ODD) < 0 && !cut.startsWith('"') ? cut : JSON.stringify(cut).replace(ODD, (odd) => `\\u{${odd.codePointAt(0)!.toString(16)}}`)
    })
    .join(', ')
  return names.size > NAMES ? `${few} and ${names.size - NAMES} more` : few
}

/** The line of the message of a capture that is not whole: who finds only its commit reads it there. */
const LEFT_OUT = 'Left-Out: '
/** What the capture that made the commit left out, if it is one that is not whole. */
export async function leftOutOf(repository: string, commit: string): Promise<string | undefined> {
  const line = (await git(repository, ['cat-file', 'commit', commit])).split('\n').findLast((line) => line.startsWith(LEFT_OUT))
  return line?.slice(LEFT_OUT.length)
}

/**
 * Capture everything in the worktree, tracked or not (ignored files excepted), as one commit on `base`; an unchanged
 * worktree is `base` itself. Commits the Worker made are flattened into it. What git cannot add is left out, as is a nested
 * repository, and `leftOut` names it, also when nothing else changed. The commit is made with a private index, so
 * the worktree's own index is neither trusted nor changed. An aborted `signal` kills the git call that runs and fails the capture.
 *
 * What a Worker left is data. The calls that read and write content take the configuration from the repository alone, and not
 * from the worktree's own git directory; those that look there, for its HEAD and its index, run nothing a configuration names.
 * A submodule of the base is recorded as the ID of its commit: `git add` asks each one that the index holds for its state, in
 * a git that follows the configuration it finds there, so those are kept from it. Any other nested repository would be an ID
 * of a commit that nobody has.
 *
 * A tracked file that is not there fails the capture when the worktree's index marks it as left out, or while a sparse checkout is
 * on in the worktree: it would count as deleted.
 *
 * With `flush` false git is not told to flush what it writes.
 */
export async function captureTree(
  repository: string,
  worktree: string,
  base: string,
  message: string,
  env: Record<string, string> = {},
  signal?: AbortSignal,
  flush = true,
): Promise<Captured> {
  // Few calls, because a stopped Attempt has little time for its capture. The path comes first and may hold any character.
  const [, directory, baseTree] = /^(.*)\n(\w+)\n$/s.exec(await git(repository, ['rev-parse', '--git-common-dir', `${base}^{tree}`], env, { signal })) ?? []
  if (directory === undefined) throw new Error(`git does not say where the git directory of ${repository} is`)
  const common = realpathSync(resolvePath(repository, directory))
  const own = worktreeGitDirectory(common, worktree)
  const top = realpathSync(worktree)
  const scratch = mkdtempSync(join(tmpdir(), 'system-index-'))
  try {
    const index = { GIT_INDEX_FILE: join(scratch, 'index') }
    const places = { ...env, GIT_COMMON_DIR: common, GIT_WORK_TREE: top }
    // A split index would leave its shared part in the git directory of the repository.
    const heard = (args: string[], more: Record<string, string>, input?: string) =>
      ran(
        top,
        ['-c', 'core.quotePath=true', '-c', 'core.splitIndex=false', '-c', 'core.sparseCheckout=false', ...args],
        { ...places, ...more },
        { input, signal, flush },
      )
    const call = async (args: string[], more: Record<string, string>, input?: string) => (await heard(args, more, input)).stdout
    const scratched = { GIT_DIR: common, ...index }
    const inside = (args: string[], input?: string) => call(args, scratched, input)
    // Seed tracked paths from the attempt's commits: a later ignore rule must not hide a newly committed file.
    await call(['read-tree', 'HEAD'], { GIT_DIR: own, ...index })
    const listIgnored = ['ls-files', '--stage', '--cached', '--ignored', '--exclude-standard']
    const committed = (await inside(listIgnored)).split('\n').filter(Boolean).map(pathOf)
    // Tracked files that an ignore rule now matches stay tracked. Pass git's quoted paths through to the scratch
    // index; add --all then captures the working copies, not the staged bytes.
    const ignored = await call(listIgnored, { GIT_DIR: own })
    if (ignored) await inside(['update-index', '--index-info'], ignored)
    // Those that the Worker took out of its index stay out. An index that is not there says nothing.
    const tracked = new Set(ignored.split('\n').filter(Boolean).map(pathOf))
    let taken = committed.filter((path) => !tracked.has(path))
    if (taken.length > 0) {
      // Its own configuration can say otherwise what is ignored, so the whole index is asked.
      const held = existsSync(join(own, 'index')) ? new Set((await call(['ls-files'], { GIT_DIR: own })).split('\n')) : undefined
      taken = held === undefined ? [] : taken.filter((path) => !held.has(path))
    }
    const hides = (path: string) => new Error(`${worktree} hides ${path} (git sparse-checkout), which would count as deleted`)
    for (const line of (await call(['ls-files', '-t'], { GIT_DIR: own })).split('\n'))
      if (line.startsWith('S ') && !(await lstat(at(top, line.slice(2))).catch(() => undefined))) throw hides(line.slice(2))
    const add = ['add', '--all', '--ignore-errors']
    const nested: string[] = []
    const listed = await heard(['ls-files', '-t', '--stage', '--deleted'], scratched)
    // An index that was removed or read anew has no marks. The patterns stay when a sparse checkout ends, so its setting is asked, not by `call`, which sets it off.
    const missing = listed.stdout.split('\n').find((line) => line.startsWith('R '))
    if (missing && existsSync(join(own, 'info', 'sparse-checkout'))) {
      const on = await git(top, ['config', '--type=bool', '--default=false', '--get', 'core.sparseCheckout'], { ...places, GIT_DIR: own }, { signal })
      if (on === 'true\n') throw hides(pathOf(missing))
    }
    for (const line of listed.stdout.split('\n')) if (line.startsWith('H 160000 ') && (await isDirectoryIn(top, pathOf(line)))) nested.push(pathOf(line))
    const out = new Set(taken)
    const kept = nested.filter((path) => !out.has(path))
    // This reads the commit of each, and leaves one that has none, or is not checked out, as it is.
    if (kept.length > 0) await inside(['update-index', '--stdin'], lines(kept))
    if (taken.length > 0) await inside(['update-index', '--force-remove', '--stdin'], lines(taken))
    /** Adds all but the directories in `closed`, and gives the names of what git could not add. */
    const addAll = async (closed: string[]): Promise<string[]> => {
      // The quotes of a path go around the whole pattern.
      const except = [...kept, ...closed].map((path) => (path.startsWith('"') ? `":(exclude,literal)${path.slice(1)}` : `:(exclude,literal)${path}`))
      try {
        return [...closed.map(readable), ...unseen((await heard([...add, '--pathspec-from-file=-'], scratched, lines(['.', ...except]))).stderr)]
      } catch (error) {
        if (!(error instanceof GitError)) throw error
        const rest = async (...args: string[]) => (await inside(['ls-files', ...args])).split('\n').filter(Boolean)
        // With 1 it added the others, and the index tells which it did not. With another status it stopped before them.
        if (error.exitCode === 1) {
          const left = [...(await rest('--others', '--exclude-standard')), ...(await rest('--modified'))]
          if (left.length === 0) throw error
          return [...[...closed, ...left].map(readable), ...unseen(error.stderr)]
        }
        // Once: what is left out is still listed.
        const more = closed.length > 0 ? [] : await notEntered(top, await rest('--others', '--exclude-standard'))
        if (more.length === 0) throw error
        return addAll(more)
      }
    }
    const left = new Set([...(await addAll([])), ...unseen(listed.stderr)])
    let tree = (await inside(['write-tree'])).trim()
    if (tree !== baseTree) {
      // A link at a commit that the base has too, as of a submodule that moved, is none to a commit that nobody has. `.gitmodules` cannot hide one.
      const links = (await inside(['diff-tree', '-r', '--ignore-submodules=none', baseTree!, tree])).split('\n').flatMap((line) => {
        const [before, after, from, to] = line.slice(1).split('\t')[0]!.split(' ')
        return before === GITLINK || after === GITLINK ? [{ before, after, from, to, path: pathOf(line) }] : []
      })
      const known = new Set(links.filter(({ before }) => before === GITLINK).map(({ from }) => from))
      const fresh = links.filter(({ before, after, to }) => after === GITLINK && before !== GITLINK && !known.has(to)).map(({ path }) => path)
      if (fresh.length > 0) {
        await inside(['update-index', '--force-remove', '--stdin'], lines(fresh))
        tree = (await inside(['write-tree'])).trim()
        for (const path of fresh) left.add(readable(path))
      }
    }
    const leftOut = left.size > 0 ? { leftOut: named(left) } : {}
    if (tree === baseTree) return { repository, commit: base, tree, parent: base, ...leftOut }
    const commit = (
      await inside(['commit-tree', tree, '-p', base, '-m', message, ...(leftOut.leftOut === undefined ? [] : ['-m', `${LEFT_OUT}${leftOut.leftOut}`])])
    ).trim()
    return { repository, commit, tree, parent: base, ...leftOut }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

/**
 * Create the branch `name` at `commit`. One that is already there is left alone, and it is an error when it points at
 * another commit: a branch is never moved.
 */
export async function createBranch(repository: string, name: string, commit: string): Promise<void> {
  const ref = `refs/heads/${name}`
  if ((await resolve(repository, ref)) === commit) return
  // An empty old value means the ref must not exist yet.
  await git(repository, ['update-ref', ref, commit, ''])
}

/** The repository whose top directory is `top`, and no other: git alone would go on to one that `top` lies in. */
const placeOf = (top: string) => ({ GIT_DIR: join(top, '.git'), GIT_WORK_TREE: top })

/** What the last commit of the repository at `top` has of the file `path`. A GitError where it has none. */
export const committedFile = (top: string, path: string, options: GitOptions): Promise<string> =>
  git(top, ['cat-file', 'blob', `HEAD:${path}`], placeOf(top), options)

/** A backstop for one call of `commitFile`: a git that is killed halfway leaves its lock behind. */
const COMMIT_MS = 60_000
/** How long it waits before it asks again for a lock. */
const AGAIN_MS = 200

/**
 * What git keeps in its directory while a merge, revert, cherry-pick or rebase is under way, also one whose changes only wait
 * for a commit. A commit made meanwhile would end that state or become a part of it.
 */
const UNFINISHED = ['MERGE_HEAD', 'REVERT_HEAD', 'CHERRY_PICK_HEAD', 'MERGE_MSG', 'SQUASH_MSG', 'sequencer', 'rebase-merge', 'rebase-apply']

/**
 * Why `commitFile` left a file: git ignores it, its own `conflict` is not resolved, a merge or the like is `unfinished`, HEAD is
 * `detached`, it lies in a repository `elsewhere`, or a mark in the index keeps its changes `hidden`.
 */
export type NotCommitted = 'ignored' | 'conflict' | 'unfinished' | 'detached' | 'elsewhere' | 'hidden'

/**
 * Commit the file `path` of the repository at `top` as it is now, tracked before or not, on the branch that is checked out, and
 * no other file: what is staged or changed elsewhere stays so. A lock of another git is waited for until the time `until`, in
 * milliseconds. Nothing is given when the last commit has the file as it is, and else why it was left. It starts no garbage
 * collection.
 */
export async function commitFile(top: string, path: string, message: string, until: number): Promise<NotCommitted | undefined> {
  const run = (...args: string[]) => git(top, ['-c', 'gc.auto=0', '-c', 'maintenance.auto=false', ...args], placeOf(top), { timeoutMs: COMMIT_MS })
  const call = (...args: string[]) => run(...args, '--', path)
  for (;;) {
    try {
      const state = await call('status', '--porcelain', '--untracked-files=all', '--ignored')
      if (state === '') {
        const listed = await call('ls-files', '-v')
        return listed.startsWith('H ') ? undefined : listed === '' ? 'elsewhere' : 'hidden'
      }
      if (state.startsWith('!!')) return 'ignored'
      // `commit --only` would take the file with its marks of the conflict. A `stash pop` leaves one without any of UNFINISHED.
      if (/^(?:U|.U|AA|DD)/.test(state)) return 'conflict'
      const places = (await run('rev-parse', ...UNFINISHED.flatMap((name) => ['--git-path', name]))).split('\n').filter(Boolean)
      if (places.some((place) => existsSync(resolvePath(top, place)))) return 'unfinished'
      if ((await run('branch', '--show-current')) === '') return 'detached'
      // `commit` takes no path that the index does not know.
      const fresh = state.startsWith('??')
      if (fresh) await call('add')
      try {
        await call('commit', '--quiet', '--only', '-m', message)
      } catch (error) {
        if (fresh) await call('rm', '--cached', '--force', '--quiet').catch(() => {})
        throw error
      }
      return undefined
    } catch (error) {
      if (!(error instanceof GitError && error.locked) || Date.now() + AGAIN_MS > until) throw error
      await sleep(AGAIN_MS)
    }
  }
}

/** The bytes of files as they are, whatever attributes the machine or the folder gives them: these come before every other. */
const AS_IT_IS = '* -text -ident -filter !working-tree-encoding\n'
/** The same commit for the same files, so that a request sent again finds its Work. */
const TIMELESS = { GIT_AUTHOR_DATE: '@0 +0000', GIT_COMMITTER_DATE: '@0 +0000' }
/** An object ID for an index that is only asked for names; the object need not be there. */
const NO_CONTENT = 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391'
/** How often a folder is read that changes meanwhile. */
const READS = 3

/** A path as git reads it on a line, whatever its bytes. */
const quoted = (path: Buffer) => `"${Array.from(path, (byte) => `\\${byte.toString(8).padStart(3, '0')}`).join('')}"`

/** The files in `folder` at any depth, but for links and what a name with a dot in front holds. It throws for a directory that cannot be read. */
async function filesIn(folder: string): Promise<Buffer[]> {
  const files: Buffer[] = []
  const directories = [Buffer.alloc(0)]
  for (const directory of directories)
    for (const entry of await readdir(Buffer.concat([Buffer.from(`${folder}/`), directory]), { withFileTypes: true, encoding: 'buffer' })) {
      if (entry.name.toString('latin1').startsWith('.')) continue
      const path = Buffer.concat([directory, entry.name])
      if (entry.isDirectory()) directories.push(Buffer.concat([path, Buffer.from('/')]))
      else if (entry.isFile()) files.push(path)
    }
  return files
}

/** Makes a bare repository of the empty directory `path`, whose mode stays as it is, whatever the user's configuration shares. */
async function emptyRepository(path: string): Promise<void> {
  await git(path, ['init', '--bare', '--quiet', '--object-format=sha1', '--template=', '--shared=umask'])
  await git(path, ['config', 'core.sharedRepository', 'umask'])
  // On macOS git would give the names of files another form than they have.
  await git(path, ['config', 'core.precomposeUnicode', 'false'])
  mkdirSync(join(path, 'info'), { recursive: true })
  writeFileSync(join(path, 'info', 'attributes'), AS_IT_IS)
}

/**
 * The files of `folder` that match one of the git pathspecs `patterns`, as they are now, as one commit without a parent and
 * without a ref in a new bare repository at `repository`, which only its owner can open and which has the objects of this
 * snapshot alone. Links and names with a dot in front are left out at any depth; a repository inside the folder is read as any
 * directory. The commit has the bytes of each file, whatever attributes and ignore rules say, and the names as they are
 * stored; a pattern matches a name with its accents composed or decomposed.
 *
 * Nothing is written or locked in the folder, and no git looks for a repository there.
 *
 * It throws, with the folder and the cause, when the folder is not whole to be read, when nothing matches, and when the files
 * change each time they are read. Then it leaves nothing at `repository`; a call that is killed leaves what it made there.
 */
export async function snapshotFolder(folder: string, patterns: readonly string[], repository: string): Promise<GitTree> {
  const forms = [...new Set(patterns.flatMap((pattern) => [pattern, pattern.normalize('NFC'), pattern.normalize('NFD')]))]
  const read = async (top: string): Promise<GitTree> => {
    await emptyRepository(repository)
    // In the repository, so that it goes with it: an index has the names of files.
    const scratch = join(repository, 'reading')
    mkdirSync(scratch)
    const inside = (index: string, args: string[], input?: string) =>
      git(
        top,
        ['-c', 'core.quotePath=true', '-c', 'core.splitIndex=false', ...args],
        { ...TIMELESS, GIT_DIR: repository, GIT_WORK_TREE: top, GIT_INDEX_FILE: join(scratch, index) },
        { input },
      )
    /** The paths that match, sorted by git, which asks an index of nothing but names. */
    const matching = async (names: string): Promise<string[]> => {
      await inside(names, ['update-index', '--index-info'], lines((await filesIn(top)).map((path) => `100644 ${NO_CONTENT}\t${quoted(path)}`)))
      return (await inside(names, ['ls-files', '--', ...forms])).split('\n').filter(Boolean)
    }
    const paths = await matching('before')
    if (paths.length === 0) throw new Error(`no file in it matches ${patterns.join(', ')}`)
    const state = () =>
      Promise.all(
        paths.map(async (path) => {
          const found = await lstat(at(top, path), { bigint: true })
          return found.isFile() ? `${found.dev} ${found.ino} ${found.size} ${found.mtimeNs} ${found.ctimeNs}` : undefined
        }),
      )
    const before = await state()
    await inside('files', ['update-index', '--add', '--stdin'], lines(paths))
    const after = await state()
    const changed = paths.find((_, n) => before[n] === undefined || before[n] !== after[n])
    if (changed !== undefined) throw new Error(`${readable(changed)} changed while it was read`)
    // A file that was moved during the walk can be missing from it.
    const there = new Set(paths)
    const come = (await matching('after')).find((path) => !there.has(path))
    if (come !== undefined) throw new Error(`${readable(come)} came while the others were read`)
    const tree = (await inside('files', ['write-tree'])).trim()
    const commit = (await inside('files', ['commit-tree', tree, '-m', 'The files of a folder'])).trim()
    rmSync(scratch, { recursive: true })
    return { repository: realpathSync(repository), commit, tree }
  }
  try {
    const top = realpathSync(folder)
    for (let turn = 1; ; turn++) {
      mkdirSync(repository, { mode: 0o700 })
      try {
        return await read(top)
      } catch (error) {
        // Each reading begins anew: the texts that the last one found are not of the snapshot.
        rmSync(repository, { recursive: true, force: true })
        if (turn === READS) throw error
      }
    }
  } catch (error) {
    throw new Error(`the folder ${folder} could not be read: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
  }
}
