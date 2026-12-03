/**
 * Which merged Works' commits are in the running release (`releaseHolds`, asked by the Host), for the Gate and for ProjectStatus:
 * asked only for this repository's Works of the Items some Item names in `released:`, and remembered per process.
 */
import type { WorkRecord } from './record.ts'
import type { Item } from './status-parse.ts'
import { factsOf } from './facts.ts'

export type ReleaseHolds = (repository: string, commit: string) => Promise<boolean | undefined>
export type Released = (mergeCommit: string) => boolean | undefined

const answers = new WeakMap<ReleaseHolds, Map<string, boolean>>()

/**
 * `releaseHolds` for one commit, remembered for the life of the process for `true` and `false`: the running release is the
 * Host's own code, read once at its start, and a release restarts the Host, so neither answer changes while it runs.
 * `undefined` (not known yet, such as a commit not fetched) is never remembered.
 */
async function holds(releaseHolds: ReleaseHolds, repository: string, commit: string): Promise<boolean | undefined> {
  const memo = answers.get(releaseHolds) ?? new Map<string, boolean>()
  answers.set(releaseHolds, memo)
  const key = `${repository}\0${commit}`
  const known = memo.get(key)
  if (known !== undefined) return known
  const held = await releaseHolds(repository, commit).catch(() => undefined)
  if (held !== undefined) memo.set(key, held)
  return held
}

/**
 * Whether each merged Work's commit is in the running release, for the Items that some Item names in `released:` (all of the
 * repository's, or only those `of` named Items' lists); asked only for this repository's Works of those Items. Undefined when nothing needs asking.
 */
export async function releaseMap(
  status: { repository: string; items: Item[] },
  records: WorkRecord[],
  releaseHolds: ReleaseHolds | undefined,
  options: { of?: string[] } = {},
): Promise<Released | undefined> {
  if (!releaseHolds) return undefined
  const named = options.of ? status.items.filter((i) => options.of!.includes(i.id)) : status.items
  const wanted = new Set(named.flatMap((i) => i.released ?? []))
  if (!wanted.size) return undefined
  const commits = new Set(
    records
      .map(factsOf)
      .filter(({ item }) => item && item.repository === status.repository && wanted.has(item.id))
      .flatMap((f) => f.mergeCommit ?? []),
  )
  if (!commits.size) return undefined
  const held = new Map<string, boolean | undefined>()
  await Promise.all(
    [...commits].map(async (commit) => {
      held.set(commit, await holds(releaseHolds, status.repository, commit))
    }),
  )
  return (commit) => held.get(commit)
}
