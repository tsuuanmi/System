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
  /** The Item its Task names, read leniently from the raw `admitted` event; absent when even that does not read. */
  item?: { id: string; repository?: string }
}

/** The Item of a stored Work document, whatever else in it a newer release changed: the first event's `item`, if it has a string `id`. */
function itemOfRaw(doc: unknown): NewerWork['item'] {
  const events = typeof doc === 'object' && doc !== null ? (doc as { events?: unknown }).events : undefined
  const first = Array.isArray(events) ? (events[0] as { type?: unknown; item?: { id?: unknown; repository?: unknown } } | undefined) : undefined
  const item = first?.type === 'admitted' ? first.item : undefined
  if (typeof item?.id !== 'string') return undefined
  return { id: item.id, ...(typeof item.repository === 'string' ? { repository: item.repository } : {}) }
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

/** Omits the Works a newer release wrote (frozen or unreadable) from `keys`, makes `get` of one throw, and refuses every write to a Work read with a dropped key or unreadable. */
export function guardedWorkTable(raw: RawWorkTable): GuardedWorkTable {
  const describe = (id: string): NewerWork | undefined => {
    const value = raw.get(id)
    const named = (item: NewerWork['item']) => (item ? { item } : {})
    if (isUnreadable(value)) return { id, kind: 'unreadable', details: `does not read at ${value.paths.join(', ')}`, ...named(itemOfRaw(value.raw)) }
    const dropped = droppedKeys(value)
    return dropped ? { id, kind: 'dropped-keys', details: `keys this release does not know: ${dropped.join(', ')}`, ...named(itemOfRaw(value)) } : undefined
  }
  const refuse = (id: string): void => {
    const newer = describe(id)
    if (newer) throw new NewerReleaseError(id, newer.details)
  }
  return {
    keys: () => [...raw.keys()].filter((id) => !describe(id))[Symbol.iterator](),
    get(key) {
      refuse(key)
      return raw.get(key) as WorkRecord | undefined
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
