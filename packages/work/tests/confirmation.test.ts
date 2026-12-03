/** ms-2: a `confirmation@1` names a stored Artifact the operator confirmed. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Artifacts } from '@system/artifacts'
import { memoryBlobStore, memoryRecordTable } from '../../testing/support/memory.ts'
import { OperatorRecords, registerRecordKinds } from '../src/operator-records.ts'

const tan = { operatorId: 'tan' }
function store(): Artifacts {
  const artifacts = new Artifacts(memoryRecordTable(), memoryBlobStore())
  registerRecordKinds(artifacts)
  return artifacts
}

test('a confirmation names a stored Artifact, the operator, a date and a note', async () => {
  const artifacts = store()
  const now = () => '2026-11-17T10:00:00.000Z'
  const records = new OperatorRecords(artifacts, now)
  const subject = { id: (await records.add('intent', { title: 'T', body: 'B' }, tan)).intent }
  const envelope = (
    artifacts.get((await records.add('confirmation', { subject: subject.id, note: 'labels checked' }, tan)).confirmation) as {
      envelope: { kind: string; content: unknown }
    }
  ).envelope
  assert.equal(envelope.kind, 'confirmation')
  assert.deepEqual(envelope.content, { subject: subject.id, by: 'operator', date: '2026-11-17T10:00:00.000Z', note: 'labels checked' })
  assert.deepEqual(records.all('confirmation'), [{ subject: subject.id, by: 'operator', date: '2026-11-17T10:00:00.000Z', note: 'labels checked' }])
  await assert.rejects(records.add('confirmation', { subject: `sha256:${'0'.repeat(64)}`, note: 'x' }, tan), /not a stored Artifact/)
  await assert.rejects(records.add('confirmation', { subject: subject.id, note: '' }, tan))
})
