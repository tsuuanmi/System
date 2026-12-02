/**
 * The git operations System runs: one safe `git` call (no hooks, no signing, no prompt), a detached
 * worktree added and removed, and a worktree captured as an exact commit. Capture is the technique of
 * System 1's worktree recorder (tsuuanmi/system f199a27, packages/plugins/agent-workers/src/worktrees.ts);
 * its worktree ownership and landing are not used.
 */
import { execFile, execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
/** Never run repository hooks or sign; never prompt. */
const SAFE = ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'core.fsmonitor=false']
/** The commit identity of the product: every commit System makes is by System, whoever asked for it. */
const IDENTITY = {
  GIT_AUTHOR_NAME: 'System', GIT_AUTHOR_EMAIL: 'system@localhost',
  GIT_COMMITTER_NAME: 'System', GIT_COMMITTER_EMAIL: 'system@localhost',
  GIT_TERMINAL_PROMPT: '0',
}
/**
 * A call waits for progress, not for a wall clock: a network command that moves fewer than `LOW_SPEED_LIMIT` bytes/s for
 * `LOW_SPEED_TIME` s is stopped by git itself (http), and ssh stops one whose peer answers no keep-alive for
 * `ServerAliveInterval * ServerAliveCountMax` s. A caller's own setting wins; a caller's GIT_SSH or GIT_SSH_COMMAND is left alone.
 */
const STALL_ENV = { GIT_HTTP_LOW_SPEED_LIMIT: '1000', GIT_HTTP_LOW_SPEED_TIME: '60' }
const STALL_SSH = 'ssh -o ServerAliveInterval=15 -o ServerAliveCountMax=4'

/** What a capture returns; `@system/work`'s `GitTreeContent` has this shape. */
export interface CapturedTree { repository: string; commit: string; tree: string; parent?: string }

/** What a call may ask beyond its arguments. */
export interface GitOptions {
  /** A backstop only: the call is killed after this long in total. Absent, nothing kills a call that is making progress. */
  timeoutMs?: number
  /** Largest output taken, in bytes (default 16 MiB). */
  maxBuffer?: number
  /** Written to git's standard input, which is then closed. */
  input?: string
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

function environment(env: Record<string, string>): Record<string, string> {
  return {
    PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: process.env.HOME ?? '/',
    ...STALL_ENV, ...('GIT_SSH' in env || 'GIT_SSH_COMMAND' in env ? {} : { GIT_SSH_COMMAND: STALL_SSH }),
    ...IDENTITY, ...env,
  }
}

function failure(error: unknown, args: string[], dir: string, timeoutMs: number | undefined, exitCode: number | string | undefined, killed: boolean | undefined): GitError {
  const e = error as Error & { code?: string; stdout?: string | Buffer; stderr?: string | Buffer }
  const stderr = (e.stderr ?? '').toString()
  const said = e.code === 'ENOENT' ? 'git is not installed' : killed && timeoutMs !== undefined ? `it took longer than ${timeoutMs / 1000} s` : (stderr || e.message).trim()
  return new GitError(`git ${args[0]} in ${dir} failed: ${said}`, exitCode, (e.stdout ?? '').toString(), stderr)
}

export async function git(dir: string, args: string[], env: Record<string, string> = {}, options: GitOptions = {}): Promise<string> {
  const { timeoutMs, maxBuffer = 16 * 1024 * 1024, input } = options
  try {
    const call = run('git', ['-C', dir, ...SAFE, ...args], {
      env: environment(env), maxBuffer, ...(timeoutMs === undefined ? {} : { timeout: timeoutMs, killSignal: 'SIGKILL' as const }),
    })
    if (input !== undefined) call.child.stdin?.end(input)
    return (await call).stdout
  } catch (error) {
    const e = error as { code?: number | string; killed?: boolean }
    throw failure(error, args, dir, timeoutMs, e.code, e.killed)
  }
}

/** `git`, blocking: for the few places that cannot wait (a synchronous interface). The same environment, errors and options (but `input`). */
export function gitSync(dir: string, args: string[], env: Record<string, string> = {}, options: Omit<GitOptions, 'input'> = {}): string {
  const { timeoutMs, maxBuffer = 16 * 1024 * 1024 } = options
  try {
    return execFileSync('git', ['-C', dir, ...SAFE, ...args], {
      env: environment(env), maxBuffer, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
      ...(timeoutMs === undefined ? {} : { timeout: timeoutMs, killSignal: 'SIGKILL' as const }),
    })
  } catch (error) {
    const e = error as { status?: number | null; code?: string; signal?: string }
    throw failure(error, args, dir, timeoutMs, e.code ?? e.status ?? undefined, e.signal === 'SIGKILL')
  }
}

/** Check `commit` out, detached, into a new worktree at `path`. */
export async function addWorktree(repository: string, path: string, commit: string): Promise<void> {
  await git(repository, ['worktree', 'add', '--detach', '--quiet', path, commit])
}

/**
 * Capture everything in the worktree, tracked or not (ignored files excepted),
 * as one commit on `base`; an unchanged worktree is `base` itself.
 */
export async function captureTree(repository: string, worktree: string, base: string, message: string): Promise<CapturedTree> {
  const scratch = mkdtempSync(join(tmpdir(), 'system-index-'))
  try {
    const index = { GIT_INDEX_FILE: join(scratch, 'index') }
    const inside = (args: string[]) => git(worktree, args, index)
    await inside(['read-tree', base])
    await inside(['add', '--all', '--', '.'])
    const tree = (await inside(['write-tree'])).trim()
    const baseTree = (await git(repository, ['rev-parse', `${base}^{tree}`])).trim()
    // rel-4: the `Docs-Unchanged:` trailers of commits the attempt made on `base` carry into the recorded commit (the one `docs.py impact` reads).
    const waivers = (await git(worktree, ['log', `${base}..HEAD`, '--format=%(trailers:key=Docs-Unchanged,valueonly,unfold)']).catch(() => '')).split('\n').map((l) => l.trim()).filter(Boolean)
    // sysfix-1: a waiver alone (same tree) is still a change, so it is recorded rather than lost as "no change".
    if (tree === baseTree && !waivers.length) return { repository, commit: base, tree, parent: base }
    const full = waivers.length ? `${message}\n${[...new Set(waivers)].map((w) => `Docs-Unchanged: ${w}`).join('\n')}` : message
    const commit = (await inside(['commit-tree', tree, '-p', base, '-m', full])).trim()
    return { repository, commit, tree, parent: base }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

export async function removeWorktree(repository: string, path: string): Promise<void> {
  await git(repository, ['worktree', 'remove', '--force', path]).catch(() => undefined)
  rmSync(path, { recursive: true, force: true })
  await git(repository, ['worktree', 'prune']).catch(() => undefined)
}
