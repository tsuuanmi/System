/**
 * The one git-repository builder of the tests. Identity, signing and the default branch are set here and nowhere else: every git
 * command it runs ignores the developer's global and system git config (`GIT_CONFIG_GLOBAL`/`GIT_CONFIG_SYSTEM` are `/dev/null`), so a user
 * whose config signs commits or names another default branch gets the same results as CI. Provides `makeRepo` (a work tree, optionally
 * with a bare origin) and `git` / `gitIn` / `GIT_ENV` for a test that runs git in a directory it made another way.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

export const AUTHOR = { name: 't', email: 't@t' } as const

/** The environment of every git command the builder runs: no config files, a fixed identity, no signing, `main` as the default branch. */
export const GIT_ENV: Readonly<Record<string, string>> = {
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: AUTHOR.name,
  GIT_AUTHOR_EMAIL: AUTHOR.email,
  GIT_COMMITTER_NAME: AUTHOR.name,
  GIT_COMMITTER_EMAIL: AUTHOR.email,
  GIT_CONFIG_COUNT: '4',
  GIT_CONFIG_KEY_0: 'commit.gpgsign',
  GIT_CONFIG_VALUE_0: 'false',
  GIT_CONFIG_KEY_1: 'tag.gpgsign',
  GIT_CONFIG_VALUE_1: 'false',
  GIT_CONFIG_KEY_2: 'init.defaultBranch',
  GIT_CONFIG_VALUE_2: 'main',
  GIT_CONFIG_KEY_3: 'protocol.file.allow',
  GIT_CONFIG_VALUE_3: 'always',
}

/** `git -C dir ...args` under {@link GIT_ENV} (plus `env`), stdout as git wrote it; a failure throws with git's stderr in the message. */
export function gitInRaw(dir: string, args: readonly string[], env: Record<string, string> = {}): string {
  try {
    return execFileSync('git', ['-C', dir, ...args], { env: { ...process.env, ...GIT_ENV, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (error) {
    const stderr = String((error as { stderr?: unknown }).stderr ?? '').trim()
    throw new Error(`git ${args.join(' ')} (in ${dir}) failed: ${stderr || (error as Error).message}`)
  }
}

/** {@link gitInRaw} with the output trimmed. */
export const gitIn = (dir: string, args: readonly string[], env: Record<string, string> = {}): string => gitInRaw(dir, args, env).trim()

/** `gitIn` with the directory first and the arguments spread: `git(dir, 'rev-parse', 'HEAD')`. */
export const git = (dir: string, ...args: string[]): string => gitIn(dir, args)

/** `git` with the output as git wrote it (a `show` of a file keeps its final newline). */
export const gitRaw = (dir: string, ...args: string[]): string => gitInRaw(dir, args)

export interface Repo {
  /** The work tree (the bare repository itself when `bare`). */
  dir: string
  /** The temporary directory holding everything this call made. */
  root: string
  /** The bare origin, when `remote` was asked for. */
  origin?: string
  /** Runs git in `dir`; stdout, trimmed. */
  git(...args: string[]): string
  /** The same with the author and committer dates fixed to `at`. */
  gitAt(at: string, ...args: string[]): string
  /** Writes `files` (path to text), stages everything and commits (empty commits allowed); the new commit's ID. */
  commit(message: string, files?: Record<string, string>): string
  /** Writes one file (its folders made), unstaged. */
  write(path: string, text: string): void
  /** A clone of this repository's origin (or of this repository when it has none) in `root/<name>`, on its branch. */
  clone(name?: string): Repo
  /** Removes `root`. */
  cleanup(): void
}

export interface MakeRepoOptions {
  /** Committed together as the first commit (`init`); without it the repository has no commit. */
  files?: Record<string, string>
  /** The initial branch (default `main`). */
  branch?: string
  /** Where the temporary directory is made (default `os.tmpdir()`); a test that removes its own scratch directory at the end passes it. */
  tmp?: string
  /** A bare repository, no work tree. */
  bare?: boolean
  /** A bare origin at `root/origin.git`, added as a remote (`origin`, or the name given); with `files` the branch is pushed to it. */
  remote?: boolean | string
}

export function makeRepo(options: MakeRepoOptions = {}): Repo {
  const root = realpathSync(mkdtempSync(join(options.tmp ?? tmpdir(), 'system-repo-')))
  const branch = options.branch ?? 'main'
  try {
    const dir = join(root, options.bare ? 'repo.git' : 'repo')
    gitIn(root, ['init', '-q', ...(options.bare ? ['--bare'] : []), '-b', branch, dir])
    const repo = wrap(root, dir, branch)
    if (options.files) {
      if (options.bare) throw new Error('makeRepo: a bare repository takes no files')
      repo.commit('init', options.files)
    }
    if (options.remote) {
      if (options.bare) throw new Error('makeRepo: a bare repository takes no remote')
      const name = options.remote === true ? 'origin' : options.remote
      const origin = join(root, 'origin.git')
      gitIn(root, ['init', '-q', '--bare', '-b', branch, origin])
      repo.git('remote', 'add', name, origin)
      if (options.files) repo.git('push', '-q', name, branch)
      repo.origin = origin
    }
    return repo
  } catch (error) {
    rmSync(root, { recursive: true, force: true })
    throw error
  }
}

function wrap(root: string, dir: string, branch: string): Repo {
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
  const repo: Repo = {
    dir,
    root,
    git: (...args) => gitIn(dir, args),
    gitAt: (at, ...args) => gitIn(dir, args, { GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at }),
    write,
    commit(message, files = {}) {
      for (const [path, text] of Object.entries(files)) write(path, text)
      gitIn(dir, ['add', '-A'])
      gitIn(dir, ['commit', '-q', '--allow-empty', '-m', message])
      return gitIn(dir, ['rev-parse', 'HEAD'])
    },
    clone(name = 'clone') {
      const target = join(root, name)
      gitIn(root, ['clone', '-q', '-b', branch, repo.origin ?? dir, target])
      const cloned = wrap(root, target, branch)
      cloned.origin = repo.origin ?? dir
      return cloned
    },
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  }
  return repo
}
