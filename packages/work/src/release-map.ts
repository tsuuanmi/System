/**
 * Which merged Works' commits are in the running release (`releaseHolds`, asked by the Host), for the Gate and for ProjectStatus:
 * asked only for this repository's Works of the Items some Item names in `released:`, and remembered per process.
 */
import type { WorkRecord } from './record.ts'
import type { Item } from './status-parse.ts'
import { itemOf, mergeCommitOf } from './status.ts'

export type ReleaseHolds = (repository: string, commit: string) => Promise<boolean | undefined>
export type Released = (mergeCommit: string) => boolean | undefined

/** How long a `false` answer (not in the running release yet) is believed by a read that only shows it (`staleNo`): a release can make it true. A `true` stays true. The Gate never believes a remembered `false`. */
const NOT_RELEASED_TTL_MS = 60_000
const answers = new WeakMap<ReleaseHolds, Map<string, { held: boolean; at: number }>>()

/** `releaseHolds` for one commit, remembered per process for `true`/`false` answers (a `false` for a minute); `undefined` (unknown) is never remembered. */
async function holds(releaseHolds: ReleaseHolds, repository: string, commit: string, now: number, staleNo: boolean): Promise<boolean | undefined> {
  const memo = answers.get(releaseHolds) ?? new Map<string, { held: boolean; at: number }>()
  answers.set(releaseHolds, memo)
  const key = `${repository}\0${commit}`
  const known = memo.get(key)
  if (known && (known.held || (staleNo && now - known.at < NOT_RELEASED_TTL_MS))) return known.held
  const held = await releaseHolds(repository, commit).catch(() => undefined)
  if (held === undefined) memo.delete(key)
  else memo.set(key, { held, at: now })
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
  options: { of?: string[]; now?: number; /** A remembered `false` of the last minute is believed: for a read that shows the state, never for a decision. */ staleNo?: boolean } = {},
): Promise<Released | undefined> {
  if (!releaseHolds) return undefined
  const named = options.of ? status.items.filter((i) => options.of!.includes(i.id)) : status.items
  const wanted = new Set(named.flatMap((i) => i.released ?? []))
  if (!wanted.size) return undefined
  const commits = new Set(records.filter((r) => { const ref = itemOf(r); return ref && ref.repository === status.repository && wanted.has(ref.id) }).flatMap((r) => mergeCommitOf(r) ?? []))
  if (!commits.size) return undefined
  const now = options.now ?? Date.now()
  const held = new Map<string, boolean | undefined>()
  await Promise.all([...commits].map(async (commit) => { held.set(commit, await holds(releaseHolds, status.repository, commit, now, options.staleNo ?? false)) }))
  return (commit) => held.get(commit)
}
