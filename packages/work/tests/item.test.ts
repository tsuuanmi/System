/** itemf-1: the `item@1` schema of an Item file (ADR-0033 decision 2) and its committed JSON Schema. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { ITEM_KIND, itemJsonSchema, itemSchema } from '../src/item.ts'

const full = {
  id: 'itemf-1',
  title: 'The schema',
  goal: 'Parse an Item file.',
  anchors: [{ path: 'packages/work/src/kinds.ts', excerpt: 'export const TASK_KIND' }],
  files: [{ path: 'packages/work/src/item.ts', why: 'the schema', new: true }],
  tests: [{ path: 'packages/work/tests/item.test.ts', name: 'parses', redFirst: true }],
  entryNone: 'no Host operation reads an Item file yet',
  doneWhen: [{ text: 'it parses', test: { path: 'packages/work/tests/item.test.ts', name: 'parses' } }],
  after: ['itemf-0'],
  released: ['itemf-00'],
  intent: '5bd55ddadb12',
  workflow: 'develop',
  branch: 'm/items',
  tier: 'standard',
  runtimes: ['claude'],
  invariants: ['none'],
  outOfScope: ['reading'],
}
const without = (key: string) => Object.fromEntries(Object.entries(full).filter(([k]) => k !== key))

test('item@1: a full Item parses, and intent and workflow are optional', () => {
  assert.deepEqual(ITEM_KIND, { kind: 'item', schemaVersion: 1 })
  assert.equal(itemSchema.safeParse(full).success, true)
  assert.equal(itemSchema.safeParse({ ...without('entryNone'), entry: 'item.claim' }).success, true)
  const minimal = Object.fromEntries(Object.entries(full).filter(([k]) => k !== 'intent' && k !== 'workflow'))
  assert.equal(itemSchema.safeParse(minimal).success, true)
})

test('item@1: each required field missing, and an unknown key, are refused', () => {
  for (const key of ['id', 'title', 'goal', 'anchors', 'files', 'tests', 'doneWhen']) assert.equal(itemSchema.safeParse(without(key)).success, false, key)
  assert.equal(itemSchema.safeParse(without('entryNone')).success, false, 'entry or entryNone')
  assert.equal(itemSchema.safeParse({ ...full, repo: '/x' }).success, false)
  assert.equal(itemSchema.safeParse({ ...full, state: 'done' }).success, false)
  assert.equal(itemSchema.safeParse({ ...full, anchors: [{ path: 'a', excerpt: '' }] }).success, false)
  assert.equal(itemSchema.safeParse({ ...full, id: 'Bad' }).success, false)
})

test('item@1: tier is economy, standard or frontier, never a model name', () => {
  for (const tier of ['economy', 'standard', 'frontier']) assert.equal(itemSchema.safeParse({ ...full, tier }).success, true)
  assert.equal(itemSchema.safeParse({ ...full, tier: 'claude-opus-5-5' }).success, false)
})

test('item@1: entry with entryNone is refused', () => {
  assert.equal(itemSchema.safeParse({ ...full, entry: 'item.claim' }).success, false)
})

test('item@1: the committed JSON Schema equals the generated one', () => {
  const committed = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '.system', 'item.schema.json')
  assert.deepEqual(JSON.parse(readFileSync(committed, 'utf8')), itemJsonSchema())
})

test('a title over 100 characters or with a newline is refused', () => {
  assert.equal(itemSchema.safeParse({ ...full, title: 'x'.repeat(100) }).success, true)
  assert.equal(itemSchema.safeParse({ ...full, title: 'x'.repeat(101) }).success, false)
  assert.equal(itemSchema.safeParse({ ...full, title: 'one\ntwo' }).success, false)
})
