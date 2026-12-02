/**
 * The default branch names and the patterns over them, with no imports (as `status-parse.ts`, which uses them, has none).
 * `repository.ts` reads `.system/repository.yaml` over these defaults; nothing else spells them.
 */

/** A branch name as System accepts one (letters, digits, `.`, `_`, `/`, `-`). */
export const BRANCH_NAME = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/

/** The shape of any Batch branch: some prefix ending in `/`, then a name. It tells a Batch branch from `dev` or `main` before the repository's own prefix is known. */
export const BATCH_SHAPE = /^[A-Za-z0-9._/-]+\/[a-z0-9][a-z0-9-]*$/

export const DEFAULTS = { integrationBranch: 'dev', releaseBranch: 'main', batchPrefix: 'm/', remote: 'origin' } as const

/** The remote-tracking ref of `branch`: `refs/remotes/<remote>/<branch>`. The one place this is spelled; `config` is a repository's or an effect's `{ remote }`. */
export const remoteRef = (config: { remote: string }, branch: string): string => `refs/remotes/${config.remote}/${branch}`

/** The local ref of `branch`: `refs/heads/<branch>`. */
export const localRef = (branch: string): string => `refs/heads/${branch}`

/** The pattern of a Batch branch name for `prefix`: `<prefix><name>` (lower case letters, digits and -). */
export function batchPattern(prefix: string): RegExp {
  return new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}[a-z0-9][a-z0-9-]*$`)
}
