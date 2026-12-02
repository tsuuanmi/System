/**
 * The git operations that need System's kinds and errors: snapshot a commit, pin it, and the
 * fetch checks of a branch. The git call itself, worktrees and capture are `@system/git`.
 */
import { realpathSync } from 'node:fs'
import { join } from 'node:path'
import { git } from '@system/git'
import { WorkError } from './errors.ts'
import type { GitTreeContent } from './kinds.ts'
import { exists, localRef, remoteRef, repoRef, type RepoRef } from './refs.ts'

const SHA = /^[0-9a-f]{40}$/

/**
 * The settings by which this process reaches a remote. `git()` runs with a minimal environment, which dropped them: a fetch
 * then went to the real host where the caller (the upgrade rehearsal, a user with `GIT_SSH_COMMAND` or an agent) meant another,
 * and wrote a diverged `origin/dev` that the install's unforced `git fetch origin dev:refs/remotes/origin/dev` refused (b684f18).
 */
const REMOTE_ENV = ['GIT_SSH', 'GIT_SSH_COMMAND', 'GIT_SSH_VARIANT', 'SSH_AUTH_SOCK']
const remoteEnv = (): Record<string, string> => Object.fromEntries(REMOTE_ENV.flatMap((key) => (process.env[key] === undefined ? [] : [[key, process.env[key]!]])))

/**
 * Fetch `<remote> <branch>` (the remote of `.system/repository.yaml`, `origin` by default) into `refs/remotes/<remote>/<branch>` (explicitly, so a repository whose origin refspec
 * names other branches is updated too). `skipped` when the repository has no `origin`; never throws.
 */
export async function fetchOrigin(repository: RepoRef | string, branch: string): Promise<{ state: 'fetched' | 'skipped' } | { state: 'failed'; error: string }> {
  const repo = typeof repository === 'string' ? await repoRef(repository) : repository
  const { remote } = repo.config
  const hasOrigin = await git(repo.top, ['remote', 'get-url', remote]).then(() => true, () => false)
  if (!hasOrigin) return { state: 'skipped' }
  try {
    await git(repo.top, ['fetch', '--quiet', remote, `+${localRef(branch)}:${remoteRef(repo.config, branch)}`], remoteEnv())
    return { state: 'fetched' }
  } catch (error) {
    return { state: 'failed', error: (error as Error).message.replace(/\s+/g, ' ').slice(0, 300) }
  }
}

/**
 * ckt-7: make sure the remote has `branch`: fetch it, and when it is missing create it from the remote's integration branch (a push that never
 * forces, so a branch another caller created meanwhile is fetched and used). Throws a `WorkError` when it cannot be done.
 * When origin fails but this clone already has `origin/<branch>`, it goes on with that and returns a note saying so.
 * tmo-2: a git call has no wall-clock bound of its own (@system/git stops a stalled transfer, not a slow one); none shares a budget of a few seconds.
 */
export async function ensureOriginBranch(repo: RepoRef, branch: string): Promise<string | undefined> {
  const { remote: origin, integrationBranch } = repo.config
  const repository = repo.top
  const have = () => exists(repo, remoteRef(repo.config, branch))
  const lastFetched = (error: string) => `fetch of origin ${branch} failed (${error}); ${origin}/${branch} was taken as last fetched`
  // Fetch first: it is the one call that is needed when the branch exists (a missing one is told apart below).
  let fetched = await fetchOrigin(repo, branch)
  if (fetched.state === 'fetched' && (await have())) return undefined
  let listError: Error | undefined
  const remote = await git(repository, ['ls-remote', '--heads', origin, localRef(branch)], remoteEnv()).catch((error: Error) => { listError = error; return '' })
  if (listError) {
    const error = listError.message.replace(/\s+/g, ' ').slice(0, 300)
    if (await have()) return lastFetched(error)
    throw new WorkError(`cannot read ${origin} for ${branch}: ${error}`)
  }
  if (!remote.trim()) {
    try {
      await git(repository, ['push', '--quiet', origin, `${repo.integrationRef()}:${localRef(branch)}`], remoteEnv())
    } catch (error) {
      if (!(await git(repository, ['ls-remote', '--heads', origin, localRef(branch)], remoteEnv()).catch(() => '')).trim()) {
        throw new WorkError(`cannot create ${branch} from ${origin}/${integrationBranch} on ${origin}: ${(error as Error).message.replace(/\s+/g, ' ').slice(0, 300)}`)
      }
    }
  }
  fetched = await fetchOrigin(repo, branch)
  if (fetched.state === 'failed' && (await have())) return lastFetched(fetched.error)
  if (fetched.state === 'failed' || !(await have())) throw new WorkError(`cannot fetch ${branch} from ${origin}${fetched.state === 'failed' ? `: ${fetched.error}` : ''}`)
  return undefined
}

/**
 * ckt-8: the Items merged into `branch` since it was cut from the integration branch: the `Item: <id>` trailers of the commits of `<remote>/<branch>` that
 * the remote's integration branch lacks, oldest first, each once. Fetches both first (a failed fetch is no refusal: the refs as last fetched are read).
 * Throws a `WorkError` when `origin` has no `branch`.
 */
export async function milestoneItems(repo: RepoRef, branch: string): Promise<string[]> {
  const { remote, integrationBranch } = repo.config
  await fetchOrigin(repo, integrationBranch)
  const fetched = await fetchOrigin(repo, branch)
  if (!(await exists(repo, remoteRef(repo.config, branch)))) throw new WorkError(`${branch} does not exist on ${remote}${fetched.state === 'failed' ? ` (fetch failed: ${fetched.error})` : ''}`)
  const log = await git(repo.top, ['log', '--reverse', '--format=%B%x00', `${repo.integrationRef()}..${remoteRef(repo.config, branch)}`])
  const items = [...log.matchAll(/^Item: (\S+)\s*$/gm)].map((m) => m[1]!)
  return [...new Set(items)]
}

/**
 * A `ref` that names a local branch with an `origin/<branch>` counterpart is checked against the origin: fetch it
 * (a failure is no refusal and comes back as the note), and refuse when the origin has commits the local
 * branch lacks, naming both commits and `origin/<branch>`. An explicit `origin/<branch>` is fetched too (never refused; the note on failure). A commit or `HEAD` is left alone.
 * Returns a note for the caller when the fetch failed.
 */
export async function freshBranch(repo: RepoRef, ref: string | undefined): Promise<string | undefined> {
  if (!ref) return undefined
  const { remote: origin } = repo.config
  const explicit = ref.startsWith(`${origin}/`) ? ref.slice(origin.length + 1) : undefined
  if (explicit) {
    const fetched = await fetchOrigin(repo, explicit)
    return fetched.state === 'failed' ? `fetch of ${origin} ${explicit} failed (${fetched.error}); ${ref} was taken as last fetched` : undefined
  }
  const top = repo.top
  const resolve = (full: string) => git(top, ['rev-parse', '--verify', '--quiet', `${full}^{commit}`]).then((out) => out.trim(), () => undefined)
  if (!(await resolve(localRef(ref)))) return undefined
  const fetched = await fetchOrigin(repo, ref)
  if (fetched.state === 'skipped') return undefined
  const local = await resolve(localRef(ref))
  const remote = await resolve(remoteRef(repo.config, ref))
  if (local && remote && local !== remote && !(await git(top, ['merge-base', '--is-ancestor', remote, local]).then(() => true, () => false))) {
    throw new WorkError(`${ref} (${local.slice(0, 12)}) lacks commits of ${origin}/${ref} (${remote.slice(0, 12)})${fetched.state === 'failed' ? ' as last fetched' : ''}; use ${origin}/${ref} as the ref, or update ${ref}`)
  }
  return fetched.state === 'failed' ? `fetch of ${origin} ${ref} failed (${fetched.error}); ${ref} was taken as the local branch has it` : undefined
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
