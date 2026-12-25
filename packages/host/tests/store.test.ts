/**
 * What the store of the previous release holds. `work.test.ts` opens that store with this tree and can only find a kind of
 * record unreadable that is in it, so every kind the schema of this tree knows has to be there.
 */
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { recordSchema } from '../../work/src/record.ts'

/** What the schema has and the release that wrote the store does not write, named as the test names it. */
const newerThanTheStore: string[] = [
  'admitted.submittedFrom',
  'attempt-lost.reason',
  'observed.blocked',
  'observed.findings',
  'observed.timedOut',
  'published.ends',
  'published.evidence',
  'published.step',
  'published.writers',
  'verified.machine',
  'verified.returned',
  'verified.returnedStderr',
  'verified.returnedStdout',
]

test('the store of the previous release holds every type of event, every optional field of each, and every outcome of `published`', () => {
  const store = new DatabaseSync(resolve(import.meta.dirname, 'fixtures', 'previous-release', 'state.sqlite'), { readOnly: true })
  const events = store.prepare('SELECT value FROM u_system_work_work').all().flatMap((row) => (JSON.parse(String(row.value)) as { events: Record<string, unknown>[] }).events)
  store.close()

  const [admitted] = recordSchema.shape.events.def.items
  const later = recordSchema.shape.events.def.rest.options
  const missing: string[] = []
  for (const event of [admitted, ...later]) {
    const type = event.shape.type.value
    const stored = events.filter((one) => one.type === type)
    if (stored.length === 0) missing.push(type)
    for (const [name, field] of Object.entries(event.shape)) {
      if (field.def.type === 'optional' && !stored.some((one) => one[name] !== undefined)) missing.push(`${type}.${name}`)
    }
    if ('outcome' in event.shape) {
      for (const outcome of event.shape.outcome.options) if (!stored.some((one) => one.outcome === outcome)) missing.push(`${type} with outcome ${outcome}`)
    }
  }
  assert.deepEqual(missing.sort(), newerThanTheStore.toSorted(), 'what the store lacks is not what is listed as newer than it: see "Remake the store of the previous release" in docs/operations/recovery-and-releases.md')
})
