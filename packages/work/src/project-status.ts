/**
 * ProjectStatus: the one reader of a repository's STATUS.md for the Host. `status`, `status.items`, the Ready count of `workers.list`
 * and the Gate's decisions all read STATUS.md (`readStatus`), the Works and the running release the same way; this module builds the
 * release-holds map once per read and derives the Items and the Ready count from one shared context (`statusContext`). Per request:
 * nothing is kept between reads except the process's answers of `releaseHolds` (`releaseMap`).
 */
import { readStatus, type StatusFile } from './gate.ts'
import type { LiveAttempt } from './live.ts'
import type { Claim, WorkRecord } from './record.ts'
import type { Item } from './status-parse.ts'
import { releaseMap, type ReleaseHolds } from './release-map.ts'
import { itemStates, readyCount, statusContext, type ItemState } from './status.ts'

export interface ProjectStatusOptions {
  records: WorkRecord[]
  claims?: Claim[]
  releaseHolds?: ReleaseHolds
  filter?: { state?: 'todo' | 'doing' | 'done'; item?: string }
  /** The live attempts of a Work, for the progress of a `doing` Item. */
  live?: (workId: string) => LiveAttempt[]
  /** Reads STATUS.md; default `readStatus` (git). A test replaces it. */
  read?: (path: string) => Promise<StatusFile>
  /** The Items that come after themselves; default `cyclic`. A test counts the calls. */
  cyclic?: (items: Item[]) => Set<string>
}

export interface ProjectStatus {
  /** The repository's top level, as STATUS.md names it. */
  repository: string
  /** The Items that pass `filter`, as data. */
  items: ItemState[]
  /** How STATUS.md was read, then its problems. */
  notes: string[]
  /** True when the tip has no STATUS.md. */
  missing: boolean
  problems: string[]
  /** The Items Ready (todo, nobody on them, not Blocked, not skipped by the two-failed-Works rule); `filter` does not change it. */
  readyCount: number
}

/** Read STATUS.md of the repository containing `repository` and derive its Items and Ready count from the Works, claims and the running release. */
export async function projectStatus(repository: string, options: ProjectStatusOptions): Promise<ProjectStatus> {
  const { records, claims = [], releaseHolds, filter = {}, live, read = readStatus, cyclic } = options
  const status = await read(repository)
  const released = await releaseMap(status, records, releaseHolds, { staleNo: true })
  const context = statusContext(status, records, cyclic)
  return {
    repository: status.repository,
    items: itemStates(status, status.repository, records, live, filter, claims, released, context),
    notes: [status.note, ...status.problems],
    missing: !!status.missing,
    problems: status.problems,
    readyCount: readyCount(status, status.repository, records, claims, released, context),
  }
}
