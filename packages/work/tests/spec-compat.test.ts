import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import { Artifacts } from '@system/artifacts'
import { memoryBlobStore, memoryRecordTable } from '../../testing/support/memory.ts'
import { specStore } from '../src/index.ts'
import { assertConsistent, fixture } from '../../testing/support/fixture.ts'

// specprefer-1, specread-1: a stored spec stays readable for as long as it is stored (AGENTS.md), so this read path is not removed.
// specprefer-1: a Work of the previous release pinned a spec whose Worker step has `prefer`.
test('a spec stored by the previous release with `prefer` on a Worker step is read without it', async () => {
  const table = memoryRecordTable()
  const blobs = memoryBlobStore()
  const previous = new Artifacts(table, blobs)
  previous.registerKind({ kind: 'workflow-spec', schemaVersion: 1, content: z.any() })
  const stored = await previous.put({
    kind: 'workflow-spec',
    schemaVersion: 1,
    content: {
      workflow: { id: 'research', version: 1 },
      steps: [{ id: 'investigate', capabilities: ['web.research'], prefer: 'web.browse', outputs: ['report'] }],
    },
    classification: 'operator-shared',
    producer: { type: 'operator', ref: 'tan' },
  })
  const specs = specStore(new Artifacts(table, blobs), [])
  const spec = specs.getSpec(stored.id)
  assert.ok(spec)
  assert.equal('prefer' in spec.steps[0]!, false)
  assert.deepEqual(spec.steps[0]!.id, 'investigate')
})

// specread-1: the read path of a stored spec stays for as long as the spec is stored, so a finished Work replays through it.
test('the replay of a finished Work whose pinned spec holds `prefer` matches its stored state', async () => {
  const f = fixture()
  const done = await f.controller.run((await f.admit('brainstorm.yaml')).id)
  assert.equal(done.state.status, 'succeeded')
  const pinned = f.specStore.getSpec(done.state.specId)!
  const table = memoryRecordTable()
  const blobs = memoryBlobStore()
  const previous = new Artifacts(table, blobs)
  previous.registerKind({ kind: 'workflow-spec', schemaVersion: 1, content: z.any() })
  const index = pinned.steps.findIndex((s) => 'capabilities' in s)
  assert.ok(index >= 0)
  const steps = pinned.steps.map((s, i) => (i === index ? { ...s, prefer: 'web.browse' } : s))
  const stored = await previous.put({
    kind: 'workflow-spec',
    schemaVersion: 1,
    content: { ...pinned, steps },
    classification: 'operator-shared',
    producer: { type: 'operator', ref: 'tan' },
  })
  const real = specStore(new Artifacts(table, blobs), [])
  assert.equal('prefer' in real.getSpec(stored.id)!.steps[index]!, false)
  f.specStore.getSpec = () => real.getSpec(stored.id)
  assertConsistent(f, done.id)
})
