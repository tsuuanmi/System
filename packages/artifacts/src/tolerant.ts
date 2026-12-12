/**
 * A reader of stored records that a newer release may have written (Item i-39). It parses with the record's own strict zod schema and,
 * while the only issues are `unrecognized_keys`, drops those keys from a clone and parses again; any other issue returns an
 * `UnreadableRecord`. It never throws and never writes: stored bytes stay as they are, and writers keep the strict schema.
 */
import { z } from 'zod'

/** A stored document the schema does not read: the raw document and where it failed (`path.to.field`, `(root)` for the document itself). */
export interface UnreadableRecord {
  readonly unreadable: true
  readonly raw: unknown
  readonly paths: string[]
}

export const isUnreadable = (value: unknown): value is UnreadableRecord =>
  typeof value === 'object' && value !== null && (value as { unreadable?: unknown }).unreadable === true && 'raw' in value

const readers = new WeakSet<object>()
const dropped = new WeakMap<object, string[]>()

/** True for a schema made by `readStored`. */
export const isTolerantReader = (schema: unknown): boolean => typeof schema === 'object' && schema !== null && readers.has(schema)

/** The paths of the keys this release did not know and dropped when it read `value` (undefined when it dropped none). */
export const droppedKeys = (value: unknown): string[] | undefined => (typeof value === 'object' && value !== null ? dropped.get(value) : undefined)

const MAX_ROUNDS = 64

/** Reads a stored document with `schema`, tolerating keys it does not know. */
export function readStored<T>(schema: z.ZodType<T>): z.ZodType<T | UnreadableRecord> {
  const reader = z.unknown().transform((raw): T | UnreadableRecord => {
    const clone = structuredClone(raw)
    const removed: string[] = []
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      let result: ReturnType<typeof schema.safeParse>
      try {
        result = schema.safeParse(clone)
      } catch {
        return { unreadable: true, raw, paths: ['(root)'] }
      }
      if (result.success) {
        if (removed.length > 0 && typeof result.data === 'object' && result.data !== null) dropped.set(result.data, removed)
        return result.data
      }
      const issues = result.error.issues
      if (!issues.every((issue) => issue.code === 'unrecognized_keys')) {
        return { unreadable: true, raw, paths: issues.map((issue) => issue.path.join('.') || '(root)') }
      }
      for (const issue of issues) {
        if (issue.code !== 'unrecognized_keys') continue
        let at: unknown = clone
        for (const step of issue.path) at = (at as Record<PropertyKey, unknown> | undefined)?.[step]
        for (const key of issue.keys) {
          if (typeof at === 'object' && at !== null) delete (at as Record<string, unknown>)[key]
          removed.push([...issue.path, key].join('.'))
        }
      }
    }
    return { unreadable: true, raw, paths: ['(root)'] }
  })
  readers.add(reader)
  return reader as unknown as z.ZodType<T | UnreadableRecord>
}
