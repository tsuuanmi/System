/**
 * The git operations that need System's kinds and errors: snapshot a commit, pin it, and the
 * fetch checks of a branch. The git call itself, worktrees and capture are `@system/git`.
 */
import { mkdirSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { git } from '@system/git'
import { WorkError } from './errors.ts'
import type { GitTreeContent } from './kinds.ts'

const SHA = /^[0-9a-f]{40}$/

/**
 * The settings by which this process reaches a remote. `git()` runs with a minimal environment, which dropped them: a fetch
 * then went to the real host where the caller (the upgrade rehearsal, a user with `GIT_SSH_COMMAND` or an agent) meant another,
 * and wrote a diverged `origin/dev` that the install's unforced `git fetch origin dev:refs/remotes/origin/dev` refused (b684f18).
 */
const REMOTE_ENV = ['GIT_SSH', 'GIT_SSH_COMMAND', 'GIT_SSH_VARIANT', 'SSH_AUTH_SOCK']
const remoteEnv = (): Record<string, string> => Object.fromEntries(REMOTE_ENV.flatMap((key) => (process.env[key] === undefined ? [] : [[key, process.env[key]!]])))

/** The longest a fetch of `origin <branch>` may take before the caller goes on without it. */
const FETCH_MS = 20_000

/** sysfix-10: a fetched ref younger than this is taken as last fetched when the bound passes; an older one is waited for. */
export const DEFAULT_MAX_AGE_MS = 2 * 60_000

/** The file whose mtime is when `origin <branch>` was last fetched to completion (per ref: FETCH_HEAD also moves for other refs). */
export async function fetchMarker(repository: string, branch: string): Promise<string> {
  const dir = (await git(repository, ['rev-parse', '--absolute-git-dir'])).trim()
  return join(dir, 'system-fetched', encodeURIComponent(branch))
}

/** How long ago `origin <branch>` was last fetched to completion; infinite when never (or not by System). */
async function fetchAgeMs(repository: string, branch: string): Promise<number> {
  try { return Date.now() - statSync(await fetchMarker(repository, branch)).mtimeMs } catch { return Infinity }
}

/** The time a call may spend on `origin <branch>`: the short `boundMs` when its last fetch is younger than `maxAgeMs`, else `waitMs`. */
async function fetchBudget(repository: string, branch: string, boundMs: number, opts: FetchOptions): Promise<{ ms: number; age: number }> {
  const age = await fetchAgeMs(repository, branch)
  return { ms: opts.waitMs !== undefined && age >= (opts.maxAgeMs ?? DEFAULT_MAX_AGE_MS) ? Math.max(boundMs, opts.waitMs) : boundMs, age }
}

/** `waitMs` is how long a call whose ref was last fetched `maxAgeMs` ago or longer waits for the fetch (the client's timeout less what it has spent). */
export interface FetchOptions { waitMs?: number; maxAgeMs?: number }

const minutes = (age: number) => (age === Infinity ? 'never fetched by System' : `last fetched ${Math.round(age / 60_000)} min ago`)

/**
 * Fetch `origin <branch>` into `refs/remotes/origin/<branch>` (explicitly, so a repository whose origin refspec
 * names other branches is updated too). `skipped` when the repository has no `origin`; never throws.
 */
export async function fetchOrigin(repository: string, branch: string, timeoutMs = FETCH_MS): Promise<{ state: 'fetched' | 'skipped' } | { state: 'failed'; error: string }> {
  const hasOrigin = await git(repository, ['remote', 'get-url', 'origin']).then(() => true, () => false)
  if (!hasOrigin) return { state: 'skipped' }
  try {
    await git(repository, ['fetch', '--quiet', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`], remoteEnv(), timeoutMs)
    try {
      const marker = await fetchMarker(repository, branch)
      mkdirSync(join(marker, '..'), { recursive: true })
      writeFileSync(marker, new Date().toISOString())
    } catch { /* an unwritable marker only makes the next call wait for its fetch */ }
    return { state: 'fetched' }
  } catch (error) {
    return { state: 'failed', error: (error as Error).message.replace(/\s+/g, ' ').slice(0, 300) }
  }
}

/**
 * ckt-7: make sure `origin` has `branch`: fetch it, and when it is missing create it from `origin/dev` (a push that never
 * forces, so a branch another caller created meanwhile is fetched and used). Throws a `WorkError` when it cannot be done.
 * sysfix-3: when origin does not answer within `timeoutMs` but this clone already has `origin/<branch>`, it goes on with that
 * and returns a note saying so (task.new must answer within the client's timeout); with no such ref it throws.
 * sysfix-10: that holds only when the ref was fetched less than `maxAgeMs` ago; an older one is waited for up to `waitMs`.
 */
export async function ensureOriginBranch(repository: string, branch: string, timeoutMs = FETCH_MS, opts: FetchOptions = {}): Promise<string | undefined> {
  const have = () => git(repository, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}^{commit}`]).then(() => true, () => false)
  const { ms, age } = await fetchBudget(repository, branch, timeoutMs, opts)
  const deadline = Date.now() + ms
  const left = () => Math.max(1, deadline - Date.now())
  const cutShort = (error: string) => (ms > timeoutMs
    ? `origin ${branch} not fetched within ${Math.round(ms / 1000)} s (${error}); origin/${branch} was taken as last fetched, ${minutes(age)}`
    : `origin ${branch} cut short (${error}); origin/${branch} was taken as last fetched`)
  // Fetch first: it is the one call that is needed when the branch exists (a missing one is told apart below).
  let fetched = await fetchOrigin(repository, branch, left())
  if (fetched.state === 'fetched' && (await have())) return undefined
  let listError: Error | undefined
  const remote = await git(repository, ['ls-remote', '--heads', 'origin', `refs/heads/${branch}`], remoteEnv(), left()).catch((error: Error) => { listError = error; return '' })
  if (listError) {
    const error = listError.message.replace(/\s+/g, ' ').slice(0, 300)
    if (await have()) return cutShort(error)
    throw new WorkError(`cannot read origin for ${branch}: ${error}`)
  }
  if (!remote.trim()) {
    try {
      await git(repository, ['push', '--quiet', 'origin', `refs/remotes/origin/dev:refs/heads/${branch}`], remoteEnv(), left())
    } catch (error) {
      if (!(await git(repository, ['ls-remote', '--heads', 'origin', `refs/heads/${branch}`], remoteEnv(), left()).catch(() => '')).trim()) {
        throw new WorkError(`cannot create ${branch} from origin/dev on origin: ${(error as Error).message.replace(/\s+/g, ' ').slice(0, 300)}`)
      }
    }
  }
  fetched = await fetchOrigin(repository, branch, left())
  if (fetched.state === 'failed' && (await have())) return cutShort(fetched.error)
  if (fetched.state === 'failed' || !(await have())) throw new WorkError(`cannot fetch ${branch} from origin${fetched.state === 'failed' ? `: ${fetched.error}` : ''}`)
  return undefined
}

/**
 * ckt-8: the Items merged into `branch` since it was cut from `dev`: the `Item: <id>` trailers of the commits of `origin/<branch>` that
 * `origin/dev` lacks, oldest first, each once. Fetches both first (a failed fetch is no refusal: the refs as last fetched are read).
 * Throws a `WorkError` when `origin` has no `branch`.
 */
export async function milestoneItems(repository: string, branch: string): Promise<string[]> {
  await fetchOrigin(repository, 'dev')
  const fetched = await fetchOrigin(repository, branch)
  const have = await git(repository, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}^{commit}`]).then(() => true, () => false)
  if (!have) throw new WorkError(`${branch} does not exist on origin${fetched.state === 'failed' ? ` (fetch failed: ${fetched.error})` : ''}`)
  const log = await git(repository, ['log', '--reverse', '--format=%B%x00', `refs/remotes/origin/dev..refs/remotes/origin/${branch}`])
  const items = [...log.matchAll(/^Item: (\S+)\s*$/gm)].map((m) => m[1]!)
  return [...new Set(items)]
}

/**
 * A `ref` that names a local branch with an `origin/<branch>` counterpart is checked against the origin: fetch it
 * (bounded; a failure is no refusal and comes back as the note), and refuse when the origin has commits the local
 * branch lacks, naming both commits and `origin/<branch>`. An explicit `origin/<branch>` is fetched too (never refused; the note on failure). A commit or `HEAD` is left alone.
 * Returns a note for the caller when the fetch failed.
 */
export async function freshBranch(repository: string, ref: string | undefined, timeoutMs = FETCH_MS, opts: FetchOptions = {}): Promise<string | undefined> {
  if (!ref) return undefined
  const explicit = /^origin\/(.+)$/.exec(ref)
  if (explicit) {
    const { ms, age } = await fetchBudget(repository, explicit[1]!, timeoutMs, opts)
    const fetched = await fetchOrigin(repository, explicit[1]!, ms)
    return fetched.state === 'failed' ? `fetch of origin ${explicit[1]} failed (${fetched.error}); ${ref} was taken as last fetched${ms > timeoutMs ? `, ${minutes(age)}` : ''}` : undefined
  }
  const top = (await git(repository, ['rev-parse', '--show-toplevel'])).trim()
  const resolve = (full: string) => git(top, ['rev-parse', '--verify', '--quiet', `${full}^{commit}`]).then((out) => out.trim(), () => undefined)
  if (!(await resolve(`refs/heads/${ref}`))) return undefined
  const fetched = await fetchOrigin(top, ref, (await fetchBudget(top, ref, timeoutMs, opts)).ms)
  if (fetched.state === 'skipped') return undefined
  const local = await resolve(`refs/heads/${ref}`)
  const remote = await resolve(`refs/remotes/origin/${ref}`)
  if (local && remote && local !== remote && !(await git(top, ['merge-base', '--is-ancestor', remote, local]).then(() => true, () => false))) {
    throw new WorkError(`${ref} (${local.slice(0, 12)}) lacks commits of origin/${ref} (${remote.slice(0, 12)})${fetched.state === 'failed' ? ' as last fetched' : ''}; use origin/${ref} as the ref, or update ${ref}`)
  }
  return fetched.state === 'failed' ? `fetch of origin ${ref} failed (${fetched.error}); ${ref} was taken as the local branch has it` : undefined
}

/** Resolve `ref` in the repository that contains `path`. */
export async function snapshot(path: string, ref = 'HEAD'): Promise<GitTreeContent> {
  const repository = realpathSync((await git(path, ['rev-parse', '--show-toplevel'])).trim())
  const commit = (await git(repository, ['rev-parse', '--verify', `${ref}^{commit}`])).trim()
  const tree = (await git(repository, ['rev-parse', `${commit}^{tree}`])).trim()
  if (!SHA.test(commit) || !SHA.test(tree)) throw new Error(`could not resolve ${ref} in ${repository}`)
  return { repository, commit, tree }
}

/** Keep a commit reachable so garbage collection never drops an Artifact's subject. */
export async function pin(repository: string, commit: string): Promise<void> {
  await git(repository, ['update-ref', `refs/system/artifacts/${commit}`, commit])
}
