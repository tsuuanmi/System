/**
 * ADR-0027 decision 1: the merge of a change with the base's current tip, for a verify step that `merge`s. The same merge the publish step builds
 * (`git merge-tree`, a commit whose parents are the tip, then the change), stored as a `git-tree` Artifact whose parent is the tip, so the checks run
 * on what would be pushed. Standard considered: git's own merge machinery (GitHub's merge queue checks a `merge_group` commit the same way).
 */
import type { Artifacts } from '@system/artifacts/contract'
import { git, isAncestor, mergeTree, resolve } from '@system/git'
import { GIT_TREE_KIND, fetchOrigin, pin, remoteRef, repositoryConfig } from '@system/work/contract'
import type { GitTreeContent } from '@system/work'

export type Merged =
  /** There is nothing to merge: the repository has no remote or no such base, or the base's tip is already in the change. The change is checked as it is. */
  | { kind: 'alone' }
  /** `base` is the Artifact of the tip, for a failing verdict to reopen the Worker step on. */
  | { kind: 'merged'; tip: string; branch: string; tree: GitTreeContent; id: string; base: string }
  /** The change conflicts with the tip in `files`; `base` is the Artifact of the tip. */
  | { kind: 'conflict'; tip: string; branch: string; files: string[]; base: string }

const producer = { type: 'system' as const, ref: 'code.required-checks' }

/** `branch` is the Batch branch the Task names; absent, the repository's integration branch. A failed fetch goes on with the tip as last fetched. */
export async function mergeWithBase(artifacts: Artifacts, change: GitTreeContent, branch: string | undefined): Promise<Merged> {
  const { repository } = change
  const config = await repositoryConfig(repository)
  const name = branch ?? config.integrationBranch
  await fetchOrigin(repository, name)
  const tip = await resolve(repository, remoteRef(config, name))
  if (!tip || (await isAncestor(repository, tip, change.commit))) return { kind: 'alone' }
  const store = async (content: GitTreeContent) =>
    (await artifacts.put({ ...GIT_TREE_KIND, content, subject: { type: 'git-commit', ref: content.commit }, classification: 'local-private', producer })).id
  const merged = await mergeTree(repository, tip, change.commit)
  const storeTip = async () => {
    await pin(repository, tip)
    const tree = (await resolve(repository, tip, 'tree'))!
    return store({ repository, commit: tip, tree, parent: tip })
  }
  if ('conflicts' in merged) return { kind: 'conflict', tip, branch: name, files: merged.conflicts, base: await storeTip() }
  const commit = (await git(repository, ['commit-tree', merged.tree, '-p', tip, '-p', change.commit, '-m', `Merge ${change.commit} into ${name}`])).trim()
  await pin(repository, commit)
  const tree: GitTreeContent = { repository, commit, tree: merged.tree, parent: tip }
  return { kind: 'merged', tip, branch: name, tree, id: await store(tree), base: await storeTip() }
}
