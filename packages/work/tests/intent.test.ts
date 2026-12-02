import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Artifacts } from '@system/artifacts'
import type { Envelope } from '@system/artifacts/contract'
import { memoryBlobStore, memoryRecordTable } from '../../test/support/memory.ts'
import { OperatorRecords, registerRecordKinds } from '../src/operator-records.ts'
import { GIT_TREE_KIND, TASK_KIND, gitTreeSchema, taskSchema } from '../src/kinds.ts'

const producer = { type: 'operator' as const, ref: 'tan' }
const tan = { operatorId: 'tan' }
/** The Intent `add` stored, as its Artifact. */
const addIntent = async (artifacts: Artifacts, intent: Record<string, unknown>) => { const { intent: id } = await new OperatorRecords(artifacts).add('intent', intent as never, tan); return (artifacts.get(id) as { envelope: Envelope }).envelope }
const storedIntents = (artifacts: Artifacts) => new OperatorRecords(artifacts).all('intent')
const body = '## Outcome\nA\n\n## Why\nB\n\n## Constraints\nC\n\n## Out of scope\nD\n'

function store(): Artifacts {
  const artifacts = new Artifacts(memoryRecordTable(), memoryBlobStore())
  registerRecordKinds(artifacts)
  artifacts.registerKind({ ...TASK_KIND, content: taskSchema })
  artifacts.registerKind({ ...GIT_TREE_KIND, content: gitTreeSchema })
  return artifacts
}

test('an intent has a title and a body; supersedes is optional', async () => {
  const artifacts = store()
  const envelope = await addIntent(artifacts, { title: 'Say what is wanted', body })
  assert.equal(envelope.kind, 'intent')
  assert.equal(envelope.schemaVersion, 1)
  assert.deepEqual(envelope.content, { title: 'Say what is wanted', body })
  const read = artifacts.get(envelope.id)
  assert.ok(read.state === 'stored')
})

test('an intent without a title, or with an empty body, is refused', async () => {
  await assert.rejects(addIntent(store(), { body }))
  await assert.rejects(addIntent(store(), { title: '', body }))
  await assert.rejects(addIntent(store(), { title: 'x', body: '' }))
  await assert.rejects(addIntent(store(), { title: 'x', body, extra: 1 }))
  await assert.rejects(addIntent(store(), { title: '', body }))
})

test('a changed intent is a new one that names the earlier one; an unknown or non-intent one is refused', async () => {
  const artifacts = store()
  const first = await addIntent(artifacts, { title: 'One', body })
  const second = await addIntent(artifacts, { title: 'Two', body, supersedes: first.id })
  assert.notEqual(second.id, first.id)
  assert.equal((second.content as { supersedes: string }).supersedes, first.id)
  assert.ok(artifacts.get(first.id).state === 'stored', 'the earlier intent stays')
  await assert.rejects(addIntent(artifacts, { title: 'Three', body, supersedes: `sha256:${'0'.repeat(64)}` }), /supersedes/)
  const task = await artifacts.put({ ...TASK_KIND, content: { instructions: 'x' }, classification: 'local-private', producer })
  await assert.rejects(addIntent(artifacts, { title: 'Four', body, supersedes: task.id }), /intent@1/)
})

test('in-2: task new --item puts the Item\'s Intent Artifact in the Task\'s context; an Item without intent is unchanged', async () => {
  const { mkdtempSync, writeFileSync, realpathSync } = await import('node:fs')
  const { execFileSync } = await import('node:child_process')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { WorkService } = await import('../src/index.ts')
  const artifacts = store()
  const intent = await addIntent(artifacts, { title: 'Wanted', body })
  const other = await addIntent(artifacts, { title: 'Other', body })
  const prefix = intent.id.slice('sha256:'.length, 'sha256:'.length + 12)
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'intent-item-')))
  const git = (...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { stdio: 'pipe' })
  git('init', '-q', '-b', 'dev')
  writeFileSync(join(dir, 'STATUS.md'), `Aim: x\n- [ ] a-1 Plain\n- [ ] a-2 Wanted (intent: ${prefix})\n- [ ] a-3 Lost (intent: 000000000000)\n`)
  git('add', '.')
  git('commit', '-qm', 's')
  const service = new WorkService(undefined as never, artifacts, undefined as never)
  const ctx = (id: string) => (artifacts.get(id) as { envelope: { content: { context?: string[] } } }).envelope.content.context
  assert.deepEqual(ctx((await service.newTask('x', dir, 'dev', { type: 'human', operatorId: 'tan' }, [], 'a-1')).task), undefined)
  assert.deepEqual(ctx((await service.newTask('x', dir, 'dev', { type: 'human', operatorId: 'tan' }, [], 'a-2')).task), [intent.id])
  // Already in context: not twice; others stay.
  assert.deepEqual(ctx((await service.newTask('x', dir, 'dev', { type: 'human', operatorId: 'tan' }, [other.id, intent.id], 'a-2')).task), [other.id, intent.id])
  await assert.rejects(service.newTask('x', dir, 'dev', { type: 'human', operatorId: 'tan' }, [], 'a-3'), /intent 000000000000/)
})

test('settledBy is optional and only `operator`; it is stored as given', async () => {
  await assert.rejects(addIntent(store(), { title: 'x', body, settledBy: 'caller' }))
  const artifacts = store()
  const envelope = await addIntent(artifacts, { title: 'Settled', body, settledBy: 'operator' })
  assert.deepEqual(envelope.content, { title: 'Settled', body, settledBy: 'operator' })
  assert.deepEqual(storedIntents(artifacts), [{ at: envelope.createdAt, settledBy: 'operator' }])
  const plain = await addIntent(artifacts, { title: 'Plain', body })
  // Two Intents may share a millisecond, so `at` cannot tell them apart: compare the whole list, whatever its order.
  const stored = storedIntents(artifacts)
  assert.equal(stored.length, 2)
  assert.deepEqual(stored.filter((i) => i.at === envelope.createdAt && i.settledBy === 'operator').length, 1)
  assert.deepEqual(stored.filter((i) => i.settledBy === undefined), [{ at: plain.createdAt }])
})
