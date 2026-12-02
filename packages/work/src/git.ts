/**
 * The git operations that need System's kinds and errors: snapshot a commit, pin it, and the
 * fetch checks of a branch. The git call itself, worktrees and capture are `@system/git`.
 */
import { realpathSync } from 'node:fs'
import { join } from 'node:path'
import { git } from '@system/git'
import { WorkError } from './errors.ts'
import type { GitTreeContent } from './kinds.ts'
import { repositoryConfig } from './repository.ts'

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
export async function fetchOrigin(repository: string, branch: string): Promise<{ state: 'fetched' | 'skipped' } | { state: 'failed'; error: string }> {
  const { remote } = await repositoryConfig(repository)
  const hasOrigin = await git(repository, ['remote', 'get-url', remote]).then(() => true, () => false)
  if (!hasOrigin) return { state: 'skipped' }
  try {
    await git(repository, ['fetch', '--quiet', remote, `+refs/heads/${branch}:refs/remotes/${remote}/${branch}`], remoteEnv())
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
export async function ensureOriginBranch(repository: string, branch: string): Promise<string | undefined> {
  const { remote: origin, integrationBranch } = await repositoryConfig(repository)
  const have = () => git(repository, ['rev-parse', '--verify', '--quiet', `refs/remotes/${origin}/${branch}^{commit}`]).then(() => true, () => false)
  const lastFetched = (error: string) => `fetch of origin ${branch} failed (${error}); ${origin}/${branch} was taken as last fetched`
  // Fetch first: it is the one call that is needed when the branch exists (a missing one is told apart below).
  let fetched = await fetchOrigin(repository, branch)
  if (fetched.state === 'fetched' && (await have())) return undefined
  let listError: Error | undefined
  const remote = await git(repository, ['ls-remote', '--heads', origin, `refs/heads/${branch}`], remoteEnv()).catch((error: Error) => { listError = error; return '' })
  if (listError) {
    const error = listError.message.replace(/\s+/g, ' ').slice(0, 300)
    if (await have()) return lastFetched(error)
    throw new WorkError(`cannot read ${origin} for ${branch}: ${error}`)
  }
  if (!remote.trim()) {
    try {
      await git(repository, ['push', '--quiet', origin, `refs/remotes/${origin}/${integrationBranch}:refs/heads/${branch}`], remoteEnv())
    } catch (error) {
      if (!(await git(repository, ['ls-remote', '--heads', origin, `refs/heads/${branch}`], remoteEnv()).catch(() => '')).trim()) {
        throw new WorkError(`cannot create ${branch} from ${origin}/${integrationBranch} on ${origin}: ${(error as Error).message.replace(/\s+/g, ' ').slice(0, 300)}`)
      }
    }
  }
  fetched = await fetchOrigin(repository, branch)
  if (fetched.state === 'failed' && (await have())) return lastFetched(fetched.error)
  if (fetched.state === 'failed' || !(await have())) throw new WorkError(`cannot fetch ${branch} from ${origin}${fetched.state === 'failed' ? `: ${fetched.error}` : ''}`)
  return undefined
}

/**
 * ckt-8: the Items merged into `branch` since it was cut from the integration branch: the `Item: <id>` trailers of the commits of `<remote>/<branch>` that
 * the remote's integration branch lacks, oldest first, each once. Fetches both first (a failed fetch is no refusal: the refs as last fetched are read).
 * Throws a `WorkError` when `origin` has no `branch`.
 */
export async function milestoneItems(repository: string, branch: string): Promise<string[]> {
  const { remote, integrationBranch } = await repositoryConfig(repository)
  await fetchOrigin(repository, integrationBranch)
  const fetched = await fetchOrigin(repository, branch)
  const have = await git(repository, ['rev-parse', '--verify', '--quiet', `refs/remotes/${remote}/${branch}^{commit}`]).then(() => true, () => false)
  if (!have) throw new WorkError(`${branch} does not exist on ${remote}${fetched.state === 'failed' ? ` (fetch failed: ${fetched.error})` : ''}`)
  const log = await git(repository, ['log', '--reverse', '--format=%B%x00', `refs/remotes/${remote}/${integrationBranch}..refs/remotes/${remote}/${branch}`])
  const items = [...log.matchAll(/^Item: (\S+)\s*$/gm)].map((m) => m[1]!)
  return [...new Set(items)]
}

/**
 * A `ref` that names a local branch with an `origin/<branch>` counterpart is checked against the origin: fetch it
 * (a failure is no refusal and comes back as the note), and refuse when the origin has commits the local
 * branch lacks, naming both commits and `origin/<branch>`. An explicit `origin/<branch>` is fetched too (never refused; the note on failure). A commit or `HEAD` is left alone.
 * Returns a note for the caller when the fetch failed.
 */
export async function freshBranch(repository: string, ref: string | undefined): Promise<string | undefined> {
  if (!ref) return undefined
  const { remote: origin } = await repositoryConfig(repository)
  const explicit = ref.startsWith(`${origin}/`) ? ref.slice(origin.length + 1) : undefined
  if (explicit) {
    const fetched = await fetchOrigin(repository, explicit)
    return fetched.state === 'failed' ? `fetch of ${origin} ${explicit} failed (${fetched.error}); ${ref} was taken as last fetched` : undefined
  }
  const top = (await git(repository, ['rev-parse', '--show-toplevel'])).trim()
  const resolve = (full: string) => git(top, ['rev-parse', '--verify', '--quiet', `${full}^{commit}`]).then((out) => out.trim(), () => undefined)
  if (!(await resolve(`refs/heads/${ref}`))) return undefined
  const fetched = await fetchOrigin(top, ref)
  if (fetched.state === 'skipped') return undefined
  const local = await resolve(`refs/heads/${ref}`)
  const remote = await resolve(`refs/remotes/${origin}/${ref}`)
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
