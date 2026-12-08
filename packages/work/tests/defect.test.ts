import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Artifacts } from '@system/artifacts'
import type { Envelope } from '@system/artifacts/contract'
import { memoryBlobStore, memoryRecordTable } from '../../testing/support/memory.ts'
import { OperatorRecords, registerRecordKinds } from '../src/operator-records.ts'
import { TASK_KIND, taskSchema } from '../src/kinds.ts'

const producer = { type: 'operator' as const, ref: 'tan' }
const tan = { operatorId: 'tan' }
const records = (artifacts: Artifacts) => new OperatorRecords(artifacts)
const envelope = (artifacts: Artifacts, id: string) => (artifacts.get(id) as { envelope: Envelope }).envelope
const addDefect = async (artifacts: Artifacts, input: Record<string, unknown>) =>
  envelope(artifacts, (await records(artifacts).add('defect', input as never, tan)).defect)
const withdrawDefect = async (artifacts: Artifacts, input: Record<string, unknown>) =>
  envelope(artifacts, (await records(artifacts).add('withdrawal', input as never, tan)).withdrawal)
const storedDefects = (artifacts: Artifacts) => records(artifacts).all('defect')
const storedWithdrawals = (artifacts: Artifacts) => records(artifacts).all('withdrawal')
const input = { subject: 'ms-1', foundBy: 'w', reason: 'r', guardrail: 'packages/work/tests/defect.test.ts', date: '2026-11-17' }
const unknown = `sha256:${'0'.repeat(64)}`

function store(): Artifacts {
  const artifacts = new Artifacts(memoryRecordTable(), memoryBlobStore())
  registerRecordKinds(artifacts)
  artifacts.registerKind({ ...TASK_KIND, content: taskSchema })
  return artifacts
}

test('a defect that supersedes names a stored defect; an unknown or non-defect ID is refused', async () => {
  const artifacts = store()
  const first = await addDefect(artifacts, input)
  const second = await addDefect(artifacts, { ...input, subject: 'ms-2', supersedes: first.id })
  assert.deepEqual(second.lineage, { supersedes: [first.id] })
  assert.equal((second.content as { supersedes: string }).supersedes, first.id)
  assert.deepEqual(
    storedDefects(artifacts)
      .map((d) => d.id)
      .sort(),
    [first.id, second.id].sort(),
  )
  await assert.rejects(addDefect(artifacts, { ...input, supersedes: unknown }), /supersedes/)
  const task = await artifacts.put({ ...TASK_KIND, content: { instructions: 'x' }, classification: 'local-private', producer })
  await assert.rejects(addDefect(artifacts, { ...input, supersedes: task.id }), /escaped-defect@1/)
})

test('a withdrawal names a stored defect; an unknown or non-defect ID is refused', async () => {
  const artifacts = store()
  const first = await addDefect(artifacts, input)
  const w = await withdrawDefect(artifacts, { withdraws: first.id, reason: 'wrong carrier' })
  assert.equal(w.kind, 'escaped-defect-withdrawal')
  assert.deepEqual(
    storedWithdrawals(artifacts).map((x) => x.withdraws),
    [first.id],
  )
  assert.ok(artifacts.get(first.id).state === 'stored', 'the withdrawn defect stays')
  await assert.rejects(withdrawDefect(artifacts, { withdraws: unknown, reason: 'x' }), /withdraws/)
  const task = await artifacts.put({ ...TASK_KIND, content: { instructions: 'x' }, classification: 'local-private', producer })
  await assert.rejects(withdrawDefect(artifacts, { withdraws: task.id, reason: 'x' }), /escaped-defect@1/)
  await assert.rejects(withdrawDefect(artifacts, { withdraws: first.id, reason: '' }))
})

test('guard-1: guardrail is stored on escaped-defect@1, optional in the schema for N-1 records, and a superseding record may add it', async () => {
  const artifacts = store()
  const withGuardrail = await addDefect(artifacts, input)
  assert.equal((withGuardrail.content as { guardrail?: string }).guardrail, input.guardrail)

  // A record stored before `guardrail` existed (N-1) still parses and is returned by all('defect').
  const legacy = await addDefect(artifacts, { subject: 'ms-3', foundBy: 'w', reason: 'before guardrail', date: '2026-11-17' })
  assert.equal((legacy.content as { guardrail?: string }).guardrail, undefined)
  assert.equal(storedDefects(artifacts).find((d) => d.id === legacy.id)?.guardrail, undefined)

  // A superseding defect (def-2) may add a guardrail to an old defect.
  const fixed = await addDefect(artifacts, {
    subject: 'ms-3',
    foundBy: 'w',
    reason: 'before guardrail',
    guardrail: 'none: one-off mistake',
    date: '2026-11-18',
    supersedes: legacy.id,
  })
  assert.equal(storedDefects(artifacts).find((d) => d.id === fixed.id)?.guardrail, 'none: one-off mistake')
})
