/**
 * The Work-specific part of the tolerant read (Item i-39): a Work a newer release wrote (a key or an event this release does not know) is
 * never rewritten by this release. The generic reader is `readStored` in `@system/artifacts/contract`.
 */
import { droppedKeys, isUnreadable, type UnreadableRecord } from '@system/artifacts/contract'
import type { WorkTable } from './controller-types.ts'
import type { WorkRecord } from './record.ts'

/** A Work this release must not read or write because a newer release wrote it. */
export class NewerReleaseError extends Error {
  readonly work: string
  constructor(work: string, details: string) {
    super(`Work ${work} was written by a newer release (${details}); this release does not change it`)
    this.name = 'NewerReleaseError'
    this.work = work
  }
}

/** A Work a newer release wrote: `dropped-keys` reads without the keys (and is frozen), `unreadable` does not read at all. */
export interface NewerWork {
  id: string
  kind: 'dropped-keys' | 'unreadable'
  details: string
}

/** The row's table as the domain holds it: each value reads, or is an `UnreadableRecord`. */
export interface RawWorkTable {
  get(key: string): WorkRecord | UnreadableRecord | undefined
  put(key: string, value: WorkRecord): Promise<void>
  update(key: string, fn: (current: WorkRecord) => WorkRecord): Promise<WorkRecord>
  keys(): IterableIterator<string>
}

export interface GuardedWorkTable extends WorkTable {
  /** The Works a newer release wrote, by ID. */
  newer(): NewerWork[]
}

/** Omits unreadable Works from `keys`, makes `get` of one throw, and refuses every write to a Work read with a dropped key or unreadable. */
export function guardedWorkTable(raw: RawWorkTable): GuardedWorkTable {
  const describe = (id: string): NewerWork | undefined => {
    const value = raw.get(id)
    if (isUnreadable(value)) return { id, kind: 'unreadable', details: `does not read at ${value.paths.join(', ')}` }
    const dropped = droppedKeys(value)
    return dropped ? { id, kind: 'dropped-keys', details: `keys this release does not know: ${dropped.join(', ')}` } : undefined
  }
  const refuse = (id: string): void => {
    const newer = describe(id)
    if (newer) throw new NewerReleaseError(id, newer.details)
  }
  return {
    keys: () => [...raw.keys()].filter((id) => !isUnreadable(raw.get(id)))[Symbol.iterator](),
    get(key) {
      const value = raw.get(key)
      if (isUnreadable(value)) throw new NewerReleaseError(key, describe(key)!.details)
      return value
    },
    async put(key, value) {
      refuse(key)
      await raw.put(key, value)
    },
    update(key, fn) {
      try {
        refuse(key)
      } catch (error) {
        return Promise.reject(error)
      }
      // the callback runs inside the table's queue, where a Work frozen since the check above is refused again
      return raw.update(key, (current) => {
        refuse(key)
        return fn(current)
      })
    },
    newer: () => [...raw.keys()].flatMap((id) => describe(id) ?? []).sort((a, b) => (a.id < b.id ? -1 : 1)),
  }
}
