/**
 * One repository, resolved once per request: its root and `.system/repository.yaml` (`repoRef`), and the refs of its integration branch,
 * release branch and Batch branches on its remote, spelled in one place (`remoteRef`, in `branch-names.ts`). Nothing here is cached across
 * requests: the file can change, so each request resolves again and passes the `RepoRef` down.
 */
import { git } from '@system/git'
import { remoteRef } from './branch-names.ts'
import { repositoryConfig, type RepositoryConfig } from './repository.ts'

export { localRef, remoteRef } from './branch-names.ts'

export interface RepoRef {
  /** The repository's root (the path given when it is not inside a work tree). */
  top: string
  config: RepositoryConfig
  /** `refs/remotes/<remote>/<integrationBranch>` */
  integrationRef(): string
  /** `refs/remotes/<remote>/<releaseBranch>` */
  releaseRef(): string
  /** `refs/remotes/<remote>/<batchPrefix><name>` */
  batchRef(name: string): string
}

/** Resolve the repository that contains `path`: its root and configuration (the defaults when its commit has no file; throws when the file is invalid). */
export async function repoRef(path: string): Promise<RepoRef> {
  const top = await git(path, ['rev-parse', '--show-toplevel']).then((out) => out.trim() || path, () => path)
  const config = await repositoryConfig(top)
  return {
    top, config,
    integrationRef: () => remoteRef(config, config.integrationBranch),
    releaseRef: () => remoteRef(config, config.releaseBranch),
    batchRef: (name) => remoteRef(config, `${config.batchPrefix}${name}`),
  }
}

/** Whether `ref` names a commit in the repository. */
export function exists(repo: Pick<RepoRef, 'top'>, ref: string): Promise<boolean> {
  return git(repo.top, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).then(() => true, () => false)
}

/** The commit the remote-tracking ref of a role points at (as last fetched); undefined when the repository has none. A Batch branch is named without its prefix. */
export async function tip(repo: RepoRef, role: 'integration' | 'release' | { batch: string }): Promise<string | undefined> {
  const ref = role === 'integration' ? repo.integrationRef() : role === 'release' ? repo.releaseRef() : repo.batchRef(role.batch)
  return git(repo.top, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).then((out) => out.trim(), () => undefined)
}
