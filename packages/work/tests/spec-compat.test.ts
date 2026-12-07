import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import { Artifacts } from '@system/artifacts'
import { memoryBlobStore, memoryRecordTable } from '../../testing/support/memory.ts'
import { specStore } from '../src/index.ts'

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
