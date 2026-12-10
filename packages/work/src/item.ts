/**
 * `item@1` (ADR-0033 decision 2): the schema of an Item file, `.system/items/<id>.yaml`. The file's location is its
 * repository, and its state (todo, doing, done) is computed from Works, so neither is a field. Its JSON Schema 2020-12
 * is committed as `.system/item.schema.json`, written by `bin/item-schema.ts` and kept equal by `tests/item.test.ts`.
 */
import { z } from 'zod'
import { ITEM_ID } from './status-parse.ts'

export const ITEM_KIND = { kind: 'item', schemaVersion: 1 } as const

const text = z.string().min(1)
export const TITLE_MAX = 100
const itemId = z.string().regex(ITEM_ID)
const testRef = z.object({ path: text, name: text }).strict()

const itemShape = {
  id: itemId,
  /** One short line. */
  title: z
    .string()
    .min(1)
    .max(TITLE_MAX)
    .regex(/^[^\r\n]*$/, 'a title is one line'),
  goal: text,
  /** Where the Item's change starts: a path and an excerpt that must hold at the integration tip. */
  anchors: z.array(z.object({ path: text, excerpt: text }).strict()),
  files: z.array(z.object({ path: text, why: text, new: z.boolean().optional() }).strict()),
  tests: z.array(z.object({ path: text, name: text, redFirst: z.boolean().optional() }).strict()),
  /** The operation a Host smoke test goes through; `entryNone` says why there is none. Never both. */
  entry: text.optional(),
  entryNone: text.optional(),
  doneWhen: z.array(z.object({ text, test: testRef.optional() }).strict()),
  after: z.array(itemId).optional(),
  released: z.array(itemId).optional(),
  /** The first 12 hex digits of the `intent@1` Artifact this Item serves. */
  intent: z
    .string()
    .regex(/^[0-9a-f]{12}$/)
    .optional(),
  workflow: text.optional(),
  branch: text.optional(),
  /** A tier, never a model name. */
  tier: z.enum(['economy', 'standard', 'frontier']).optional(),
  runtimes: z.array(text).optional(),
  invariants: z.array(text).optional(),
  outOfScope: z.array(text).optional(),
}

const exactlyOneEntry = { message: 'exactly one of entry and entryNone' }
const hasOneEntry = (item: { entry?: unknown; entryNone?: unknown }) => (item.entry === undefined) !== (item.entryNone === undefined)

export const itemSchema = z.object(itemShape).strict().refine(hasOneEntry, exactlyOneEntry)
/** The parameter of `item.new` (ADR-0041): an `item@1` whose `id` may be left out for the Host to allocate. A stored file always has its `id`. */
export const newItemSchema = z
  .object({ ...itemShape, id: itemId.optional() })
  .strict()
  .refine(hasOneEntry, exactlyOneEntry)
export type ItemFile = z.infer<typeof itemSchema>

/** The JSON Schema 2020-12 of `itemSchema`, as `.system/item.schema.json` commits it. */
export const itemJsonSchema = (): Record<string, unknown> => z.toJSONSchema(itemSchema, { io: 'input' }) as Record<string, unknown>
