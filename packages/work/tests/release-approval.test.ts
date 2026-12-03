/** rel-2: a `release-approval@1` binds the Operator's approval to one commit. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Artifacts } from '@system/artifacts'
import { memoryBlobStore, memoryRecordTable } from '../../testing/support/memory.ts'
import { OperatorRecords, registerRecordKinds } from '../src/operator-records.ts'

const tan = { operatorId: 'tan' }

test('a release approval stores the commit, the operator and the time; the commit is 7 to 40 hex', async () => {
  const artifacts = new Artifacts(memoryRecordTable(), memoryBlobStore())
  registerRecordKinds(artifacts)
  const records = new OperatorRecords(artifacts, () => '2026-11-28T10:00:00.000Z')
  const { approval } = await records.add('approval', { commit: 'ABCDEF1234' }, tan)
  assert.equal((artifacts.get(approval) as { envelope: { kind: string } }).envelope.kind, 'release-approval')
  assert.deepEqual(records.all('approval'), [{ commit: 'abcdef1234', operator: 'tan', at: '2026-11-28T10:00:00.000Z' }])
  await assert.rejects(records.add('approval', { commit: 'abc12' }, tan))
  await assert.rejects(records.add('approval', { commit: 'main' }, tan))
})
