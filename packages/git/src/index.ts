/**
 * The git operations System runs: one safe `git` call (no hooks, no signing, no prompt), an exact commit pinned from a
 * ref, a detached worktree added and removed, a worktree captured as one exact commit, and a branch created once.
 * Callers also use git() for explicit remote fetches and plain pushes.
 */
import { execFile } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve as resolvePath } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
/** Never run repository hooks or sign; never prompt. */
const SAFE = ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'core.fsmonitor=false']
/** The commit identity of the product: every commit System makes is by System, whoever asked for it. */
export const IDENTITY = {
  GIT_AUTHOR_NAME: 'System',
  GIT_AUTHOR_EMAIL: 'system@localhost',
  GIT_COMMITTER_NAME: 'System',
  GIT_COMMITTER_EMAIL: 'system@localhost',
}
/**
 * A read never takes the optional index lock (it must not race the user's own git), never fetches a missing object lazily
 * from a promisor remote, and never downloads LFS content.
 */
const HARDEN = { GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_LFS_SKIP_SMUDGE: '1' }

const SHA = /^[0-9a-f]{40}$/

/** An exact state of a repository: the commit, its tree, and for a capture the commit it was made on. */
export interface GitTree {
  repository: string
  commit: string
  tree: string
  parent?: string
}

/** What a call may ask beyond its arguments. */
export interface GitOptions {
  /** A backstop only: the call is killed after this long in total. Absent, nothing kills a call that is making progress. */
  timeoutMs?: number
  /** Written to git's standard input, which is then closed. */
  input?: string
  /** Aborted, the call is killed and fails. */
  signal?: AbortSignal
}

/** A failed git call; `exitCode` is the exit status (a number) or the system error code, `stdout` what it wrote before failing. Its message is for humans: read the fields. */
export class GitError extends Error {
  readonly exitCode: number | string | undefined
  readonly stdout: string
  readonly stderr: string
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

function failure(error: unknown, args: string[], dir: string, timeoutMs: number | undefined): GitError {
  const e = error as Error & { code?: number | string; killed?: boolean; stdout?: string | Buffer; stderr?: string | Buffer }
  const stderr = (e.stderr ?? '').toString()
  const said =
    e.code === 'ENOENT'
      ? 'git is not installed'
      : e.killed && timeoutMs !== undefined
        ? `it took longer than ${timeoutMs / 1000} s`
        : (stderr || e.message).trim()
  return new GitError(`git ${args[0]} in ${dir} failed: ${said}`, e.code, (e.stdout ?? '').toString(), stderr)
}

export async function git(dir: string, args: string[], env: Record<string, string> = {}, options: GitOptions = {}): Promise<string> {
  // Git silently ignores -C '' and would operate on the caller's checkout instead.
  if (dir === '') throw new GitError(`git ${args[0]} failed: empty working directory`, undefined, '', '')
  const { timeoutMs, input, signal } = options
  try {
    const call = run('git', ['-C', dir, ...SAFE, ...args], {
      env: environment(env),
      maxBuffer: Infinity,
      killSignal: 'SIGKILL',
      ...(timeoutMs === undefined ? {} : { timeout: timeoutMs }),
      ...(signal === undefined ? {} : { signal }),
    })
    // Always send EOF, including when no input was supplied. Git's exit, not a late EPIPE, is the call's result.
    call.child.stdin?.on('error', () => {})
    call.child.stdin?.end(input)
    return (await call).stdout
  } catch (error) {
    throw failure(error, args, dir, timeoutMs)
  }
}

/** The full object id `rev` names as a commit (or `tree`), or undefined when it names none: `rev-parse --verify --quiet` exits 1 for that, and any other failure is a GitError. */
export async function resolve(repo: string, rev: string, kind: 'commit' | 'tree' = 'commit'): Promise<string | undefined> {
  try {
    return (await git(repo, ['rev-parse', '--verify', '--quiet', `${rev}^{${kind}}`])).trim()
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

/** Keep a commit reachable so garbage collection never drops the subject of a record. */
export async function pin(repository: string, commit: string, env: Record<string, string> = {}): Promise<void> {
  await git(repository, ['update-ref', `refs/system/artifacts/${commit}`, commit], env)
}

/**
 * Check `commit` out, detached, into a new worktree at `path`, locked (`git worktree lock`): a `git worktree prune` run
 * where `path` cannot be seen would otherwise drop its registration, and the capture would fail with "not a git
 * repository". git never prunes a locked worktree.
 *
 * Only the registration has a turn; the files come after it, however long that takes. When they fail to come, are aborted
 * or pass `timeoutMs`, the worktree is removed with its registration. A process that ends in between leaves a registered
 * worktree without its files, which `removeWorktree` removes. An abort is heard before the registration and during the
 * checkout. It ends git and no filter that git started: that is the caller's to end.
 */
export async function addWorktree(repository: string, path: string, commit: string, env: Record<string, string> = {}, options: Pick<GitOptions, 'signal' | 'timeoutMs'> = {}): Promise<void> {
  const { signal, timeoutMs } = options
  await inTurn(repository, env, async () => {
    // Not killed halfway by an abort: a registration without its directory's name is one that git does not find again.
    signal?.throwIfAborted()
    await git(repository, ['worktree', 'add', '--detach', '--quiet', '--lock', '--no-checkout', path, commit], env, { timeoutMs })
  })
  const worktree = resolvePath(repository, path)
  try {
    // What `git worktree add` itself runs for the files. Named, so that git looks for no repository around a worktree that is gone.
    await git(worktree, ['reset', '--hard', '--quiet', '--no-recurse-submodules'], { ...env, GIT_DIR: join(worktree, '.git'), GIT_WORK_TREE: worktree }, { signal, timeoutMs })
  } catch (error) {
    await removeWorktree(repository, worktree, env)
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
    .then((directory) => realpathSync(resolvePath(repository, directory.replace(/\n$/, '')))).catch(() => repository)
  const before = turns.get(key)
  let end = () => {}
  const turn = new Promise<void>((done) => { end = done })
  turns.set(key, turn)
  let timer: NodeJS.Timeout | undefined
  try {
    if (before) await Promise.race([before, new Promise<void>((done) => { timer = setTimeout(done, TURN_MS) })])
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
  const [, ...linked] = (await inTurn(repository, env, () => git(repository, ['worktree', 'list', '--porcelain'], env, { signal }))).split('\n').filter((line) => line.startsWith('worktree '))
  return linked.includes(`worktree ${path}`)
}

/**
 * Remove the worktree at `path` and its registration, locked or not, its directory present or not (`--force` twice). It
 * never runs a repository-wide `git worktree prune`. Cleanup is best-effort. Never unlink the path after git returns: it
 * may no longer be our worktree.
 */
export async function removeWorktree(repository: string, path: string, env: Record<string, string> = {}): Promise<void> {
  await inTurn(repository, env, () => git(repository, ['worktree', 'remove', '--force', '--force', path], env)).catch(() => undefined)
}

/**
 * Capture everything in the worktree, tracked or not (ignored files excepted), as one commit on `base`; an unchanged
 * worktree is `base` itself. Commits the Worker made are flattened into it. The commit is made with a private index, so
 * the worktree's own index is neither trusted nor changed. An aborted `signal` kills the git call that runs and fails the capture.
 */
export async function captureTree(repository: string, worktree: string, base: string, message: string, env: Record<string, string> = {}, signal?: AbortSignal): Promise<GitTree> {
  const scratch = mkdtempSync(join(tmpdir(), 'system-index-'))
  try {
    const index = { ...env, GIT_INDEX_FILE: join(scratch, 'index') }
    const inside = (args: string[]) => git(worktree, args, index, { signal })
    // Seed tracked paths from the attempt's commits: a later ignore rule must not hide a newly committed file.
    await inside(['read-tree', 'HEAD'])
    // Tracked files that an ignore rule now matches stay tracked. Pass git's quoted paths through to the scratch
    // index; add --all then captures the working copies, not the staged bytes.
    const ignored = await git(worktree, ['-c', 'core.quotePath=true', 'ls-files', '--stage', '--cached', '--ignored', '--exclude-standard'], env, { signal })
    if (ignored) await git(worktree, ['update-index', '--index-info'], index, { input: ignored, signal })
    await inside(['add', '--all', '--', '.'])
    const tree = (await inside(['write-tree'])).trim()
    const baseTree = (await git(repository, ['rev-parse', `${base}^{tree}`], env, { signal })).trim()
    if (tree === baseTree) return { repository, commit: base, tree, parent: base }
    const commit = (await inside(['commit-tree', tree, '-p', base, '-m', message])).trim()
    return { repository, commit, tree, parent: base }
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
