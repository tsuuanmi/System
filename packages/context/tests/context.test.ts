import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { captureContext, readContextPage, type ContextArtifactStore } from '../src/index.ts'

function fixture() {
  const saved = new Map<string, Uint8Array>()
  let puts = 0
  const store: ContextArtifactStore = {
    async putBytes(input) {
      puts++
      assert.equal(input.kind, 'file')
      assert.equal(input.schemaVersion, 1)
      const copy = new Uint8Array(input.data)
      const id = `sha256:${createHash('sha256').update(copy).digest('hex')}`
      saved.set(id, copy)
      return { id }
    },
    async readBytes(id) {
      const bytes = saved.get(id)
      if (!bytes) throw new Error('missing source Artifact')
      return bytes
    },
  }
  return { store, saved, count: () => puts }
}

const options = { classification: 'local-private' as const, producer: { type: 'system' as const, ref: 'test' }, maxChars: 512 }

test('small raw result remains complete and stored before exposure', async () => {
  const f = fixture()
  const view = await captureContext(f.store, 'Small result', options)
  assert.equal(view.kind, 'full')
  assert.equal(view.incomplete, false)
  assert.equal(view.text, 'Small result')
  assert.equal(f.count(), 1)
  assert.deepEqual(f.saved.get(view.source.artifactId), new Uint8Array(Buffer.from('Small result')))
})

test('indented JSON can be compacted losslessly without claiming missing records', async () => {
  const f = fixture()
  const raw = JSON.stringify({ entries: Array.from({ length: 9 }, (_, i) => ({ id: i, empty: null, foo: '' })), data: 'x' }, null, 2)
  const view = await captureContext(f.store, raw, options)
  assert.equal(view.kind, 'compact')
  assert.equal(view.incomplete, false)
  assert.deepEqual(JSON.parse(view.text), JSON.parse(raw))
  const page = await readContextPage(f.store, view.source)
  assert.equal(page.text, raw)
})

test('large records are never sliced in a preview and omissions are explicit', async () => {
  const f = fixture()
  const records = Array.from({ length: 40 }, (_, id) => ({ id, name: 'abc'.repeat(7), status: 'okay' }))
  const view = await captureContext(f.store, JSON.stringify(records), options)
  assert.equal(view.kind, 'preview')
  assert.equal(view.incomplete, true)
  assert.ok((view.shownRecords ?? 0) > 0)
  assert.ok((view.omittedRecords ?? 0) > 0)
  assert.equal((view.shownRecords ?? 0) + (view.omittedRecords ?? 0), records.length)
  assert.match(view.text, /INCOMPLETE JSON preview/)
  assert.ok(view.text.length <= 512)
  for (const r of records.slice(0, view.shownRecords)) assert.ok(view.text.includes(JSON.stringify(r)))
  assert.equal((await readContextPage(f.store, view.source)).text, JSON.stringify(records))
})

test('single oversize record is not partially emitted', async () => {
  const view = await captureContext(fixture().store, JSON.stringify([{ huge: 'x'.repeat(10000) }]), options)
  assert.equal(view.kind, 'preview')
  assert.equal(view.shownRecords, 0)
  assert.equal(view.omittedRecords, 1)
  assert.ok(!view.text.includes('xxxxxxxxxx'))
})

test('large plain text exposes only complete lines and retains the entire original', async () => {
  const f = fixture()
  const raw = 'first line\n' + 'x'.repeat(10000) + '\nlast line\n'
  const view = await captureContext(f.store, raw, options)
  assert.equal(view.kind, 'preview')
  assert.match(view.text, /first line\n/)
  assert.doesNotMatch(view.text, /last line/)
  assert.match(view.text, /additional lines omitted/)
  assert.equal((await readContextPage(f.store, view.source, 0, 6000)).nextOffset, 6000)
})

test('reopening UTF-8 source paginates Unicode code points, and detects tampering', async () => {
  const f = fixture()
  const raw = '🐈' + 'ế'.repeat(700)
  const view = await captureContext(f.store, raw, options)
  const first = await readContextPage(f.store, view.source, 0, 512)
  assert.equal(first.text, '🐈' + 'ế'.repeat(511))
  const second = await readContextPage(f.store, view.source, first.nextOffset!, 512)
  assert.equal(first.text + second.text, raw)
  f.saved.set(view.source.artifactId, new Uint8Array(Buffer.from('tampered')))
  await assert.rejects(() => readContextPage(f.store, view.source), /integrity mismatch/)
})

test('unpaired UTF-16 surrogate cannot be stored as a mismatched UTF-8 source', async () => {
  await assert.rejects(() => captureContext(fixture().store, '\ud800', options), /non-round-trippable/)
})

test('save/read failures, oversized limits and invalid ranges fail closed', async () => {
  const store: ContextArtifactStore = {
    async putBytes() { throw new Error('storage unavailable') },
    async readBytes() { throw new Error('unavailable') },
  }
  await assert.rejects(() => captureContext(store, 'raw', options), /storage unavailable/)
  await assert.rejects(() => captureContext(fixture().store, 'raw', { ...options, maxChars: 100 }), RangeError)
  const f = fixture()
  const view = await captureContext(f.store, 'source', options)
  await assert.rejects(() => readContextPage(f.store, view.source, -1), RangeError)
  await assert.rejects(() => readContextPage(f.store, view.source, 99), RangeError)
  await assert.rejects(() => readContextPage(f.store, view.source, 0, 0), RangeError)
  f.saved.clear()
  await assert.rejects(() => readContextPage(f.store, view.source), /missing source Artifact/)
})
