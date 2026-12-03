/**
 * meas-2: merges no Work made. The first-parent merges of the repository's integration branch and Batch branches in a report's range
 * whose commit no Work recorded (`factsOf`'s `mergeCommit`) are a person's: each assists the Item its commits name (`<item>: ...`
 * at the start of a subject on the merged side). A merge naming no Item is left out.
 */
import { git } from '@system/git'
import { localRef, remoteRef, repoRef } from './refs.ts'
import { ITEM_ID } from './status-parse.ts'

interface HandMerge {
  item: string
  commit: string
  at: string
}

const SUBJECT_ITEM = /^([a-z][a-z0-9-]*-[0-9]+):/

async function refs(repository: string): Promise<string[]> {
  const { top, config } = await repoRef(repository)
  const { integrationBranch, batchPrefix } = config
  const out = await git(top, [
    'for-each-ref',
    '--format=%(refname)',
    localRef(integrationBranch),
    remoteRef(config, integrationBranch),
    localRef(batchPrefix),
    remoteRef(config, batchPrefix),
  ])
  const names = out
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  // Prefer the remote ref of a branch when both exist: it is the published one.
  return names.filter((n) => !n.startsWith(localRef('')) || !names.includes(remoteRef(config, n.slice(localRef('').length))))
}

/** The hand merges of `repositories` at or after `since` and before `until`, those whose commit is not in `recorded` (full hashes). */
export async function handMerges(
  repositories: readonly string[],
  since: string,
  until: string | undefined,
  recorded: ReadonlySet<string>,
): Promise<HandMerge[]> {
  const found: HandMerge[] = []
  for (const repository of repositories) {
    try {
      const seen = new Set<string>()
      for (const ref of await refs(repository)) {
        const log = await git(repository, ['log', '--merges', '--first-parent', '--format=%H%x1f%cI%x1f%P%x1e', ref])
        for (const entry of log.split('\x1e')) {
          const [commit, time, parents] = entry.trim().split('\x1f')
          const [first, second] = parents?.split(/\s+/) ?? []
          if (!commit || !time || !first || !second || seen.has(commit)) continue
          seen.add(commit)
          const at = new Date(time).toISOString()
          if (at < new Date(since).toISOString() || (until !== undefined && at >= new Date(until).toISOString()) || recorded.has(commit)) continue
          const subjects = (await git(repository, ['log', '--format=%s', `${first}..${second}`])).split('\n')
          const item = subjects.map((s) => SUBJECT_ITEM.exec(s)?.[1]).find((i) => i !== undefined && ITEM_ID.test(i))
          if (item) found.push({ item, commit, at })
        }
      }
    } catch {
      /* not a repository: no merges known */
    }
  }
  return found
}
