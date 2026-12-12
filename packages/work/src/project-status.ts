/**
 * ProjectStatus: the one reader of a repository's the Item files for the Host. `status`, `status.items`, the Ready count of `workers.list`
 * and the Gate's decisions all read the Item files (`readStatus`), the Works and the running release the same way; this module builds the
 * release-holds map once per read and derives the Items and the Ready count from one shared context (`statusContext`). Per request:
 * nothing is kept between reads except the process's answers of `releaseHolds` (`releaseMap`).
 */
import { readAt } from '@system/git'
import { checkAnchors } from './anchors.ts'
import { readStatus, type StatusFile } from './gate.ts'
import { DEFAULT_CLAIM_IDLE_DAYS, repositoryConfig } from './repository.ts'
import type { LiveAttempt } from './live.ts'
import type { Claim, WorkRecord } from './record.ts'
import type { Item } from './status-parse.ts'
import { releaseMap, type ReleaseHolds } from './release-map.ts'
import type { NewerWork } from './tolerant.ts'
import { itemStates, readyCount, statusContext, type ItemState } from './status.ts'

export interface ProjectStatusOptions {
  records: WorkRecord[]
  claims?: Claim[]
  releaseHolds?: ReleaseHolds
  filter?: { state?: 'todo' | 'doing' | 'done'; item?: string }
  /** The live attempts of a Work, for the progress of a `doing` Item. */
  live?: (workId: string) => LiveAttempt[]
  /** Reads the Item files; default `readStatus` (git). A test replaces it. */
  read?: (path: string) => Promise<StatusFile>
  /** The Works a newer release wrote (`WorkService.newer`): their Items are `doing` and each Work is one note. */
  newer?: NewerWork[]
  /** The Items that come after themselves; default `cyclic`. A test counts the calls. */
  cyclic?: (items: Item[]) => Set<string>
}

/** The Anchors an Item rests on: its file's. */
function anchorsOf(status: StatusFile, item: Item): { path: string; excerpt: string }[] {
  return status.itemFiles?.get(item.id)?.anchors ?? []
}

/**
 * Flag what `itemStates` cannot see: a `todo` Item whose Anchor no longer holds at the tip `status` was read at is `stale`, and a Claim
 * with no Work for `claimIdleDays` (`.system/repository.yaml`) is idle. Report only, nothing is ended or deleted. A repository that cannot be read here flags nothing.
 */
async function flagged(status: StatusFile, items: ItemState[], now: number): Promise<ItemState[]> {
  if (!items.some((i) => i.state === 'todo' || i.claimedBy)) return items
  let idleMs = DEFAULT_CLAIM_IDLE_DAYS * 86_400_000
  try {
    idleMs = (await repositoryConfig(status.repository)).claimIdleDays * 86_400_000
  } catch {
    // an unreadable config keeps the default
  }
  const out: ItemState[] = []
  for (const item of items) {
    const listed = status.items.find((i) => i.id === item.id)
    let next = item
    if (item.state === 'todo' && listed) {
      const anchors = anchorsOf(status, listed)
      const texts = new Map<string, string | undefined>()
      try {
        for (const { path } of anchors) texts.set(path, await readAt(status.repository, status.commit, path))
        const problems = anchors.length ? checkAnchors(anchors, (path) => texts.get(path), '') : []
        if (problems.length) next = { ...item, line: `${item.line}; stale: ${problems.join('; ')}`, stale: true, staleReason: problems }
      } catch {
        // a tip git cannot read: the Item is not flagged
      }
    }
    if (item.claimedBy && item.since !== undefined && now - Date.parse(item.since) > idleMs)
      next = { ...next, line: `${next.line}; claim idle`, idleClaim: true }
    out.push(next)
  }
  return out
}

export interface ProjectStatus {
  /** The repository's top level, as the Item files names it. */
  repository: string
  /** The Items that pass `filter`, as data. */
  items: ItemState[]
  /** How the Item files was read, then its problems. */
  notes: string[]
  /** The Items as the files lists them, with their markers (`itemList`), whatever `filter` kept. */
  itemList: Item[]
  /** True when the tip has no `.system/items/`. */
  missing: boolean
  problems: string[]
  /** The Items Ready (todo, nobody on them, not Blocked, not skipped by the two-failed-Works rule); `filter` does not change it. */
  readyCount: number
}

/** Read the Item files of the repository containing `repository` and derive its Items and Ready count from the Works, claims and the running release. */
export async function projectStatus(repository: string, options: ProjectStatusOptions): Promise<ProjectStatus> {
  const { records, claims = [], releaseHolds, filter = {}, live, read = readStatus, cyclic, newer = [] } = options
  const status = await read(repository)
  const released = await releaseMap(status, records, releaseHolds)
  const context = statusContext(status, records, cyclic, newer)
  const items = await flagged(status, itemStates(status, status.repository, records, live, filter, claims, released, context), Date.now())
  return {
    repository: status.repository,
    items,
    itemList: status.items,
    notes: [status.note, ...newer.map((w) => `${w.id} needs a newer release`), ...status.problems],
    missing: !!status.missing,
    problems: status.problems,
    readyCount: readyCount(status, status.repository, records, claims, released, context),
  }
}
