import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import { memoryBlobStore, memoryRecordTable } from '../../testing/support/memory.ts'
import { Artifacts, ArtifactError, type PutContent } from '../src/artifacts.ts'

function store() {
  const records = memoryRecordTable()
  const artifacts = new Artifacts(records, memoryBlobStore())
  artifacts.registerKind({ kind: 'note', schemaVersion: 1, content: z.object({ text: z.string() }).strict() })
  artifacts.registerKind({ kind: 'other', schemaVersion: 1, content: z.object({ n: z.number() }) })
  return { artifacts, records }
}

const worker = { type: 'worker', ref: 'claude-code' } as const
const note = (text: string): PutContent => ({ kind: 'note', schemaVersion: 1, content: { text }, classification: 'public', producer: worker })

test('content reads the parsed content of an Artifact of the kind; undefined when missing, of another kind or bytes; requireContent throws', async () => {
  const { artifacts } = store()
  const stored = await artifacts.put(note('hello'))
  const other = await artifacts.put({ kind: 'other', schemaVersion: 1, content: { n: 1 }, classification: 'public', producer: worker })
  const bytes = await artifacts.putBytes({
    kind: 'file',
    schemaVersion: 1,
    data: new Uint8Array([1]),
    mediaType: 'text/plain',
    classification: 'public',
    producer: worker,
  })
  const absent = `sha256:${'0'.repeat(64)}`
  assert.deepEqual(artifacts.content<{ text: string }>(stored.id, 'note'), { text: 'hello' })
  assert.deepEqual(artifacts.requireContent(stored.id, 'note'), { text: 'hello' })
  assert.equal(artifacts.content(other.id, 'note'), undefined)
  assert.equal(artifacts.content(bytes.id, 'file'), undefined)
  assert.equal(artifacts.content(absent, 'note'), undefined)
  for (const id of [other.id, bytes.id, absent])
    assert.throws(
      () => artifacts.requireContent(id, 'note'),
      (e: unknown) => e instanceof ArtifactError && e.code === 'unknown-input',
    )
  assert.throws(
    () => artifacts.content('nope', 'note'),
    (e: unknown) => e instanceof ArtifactError && e.code === 'invalid-id',
  )
})

test('content throws when the kind of the stored Artifact is not registered or the stored content no longer fits its schema', async () => {
  const { artifacts, records } = store()
  const stored = await artifacts.put(note('x'))
  const record = records.get(stored.id)!
  await records.put(stored.id, { ...record, envelope: { ...record.envelope, content: { text: 1 } } })
  assert.throws(
    () => artifacts.content(stored.id, 'note'),
    (e: unknown) => e instanceof ArtifactError && e.code === 'invalid-content' && /text/.test(e.message),
  )
  const bare = new Artifacts(records, memoryBlobStore())
  assert.throws(
    () => bare.content(stored.id, 'note'),
    (e: unknown) => e instanceof ArtifactError && e.code === 'unknown-kind',
  )
})
