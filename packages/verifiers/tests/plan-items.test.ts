/** Unit tests for `plan.items-check` (Item itemf-8, ADR-0033 decision 6). */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { GIT_TREE_KIND, TASK_KIND, gitTreeSchema, taskSchema } from '@system/work'
import { z } from 'zod'
import { git } from '../../testing/support/repo.ts'
import { memoryArtifacts } from '../../testing/support/memory.ts'
import {
  PLAN_ITEMS_CHECK_KIND,
  PLAN_ITEMS_CRITERIA,
  PLAN_ITEMS_CRITERIA_KIND,
  checkItemStream,
  planItemsCheck,
  planItemsCheckSchema,
  planItemsCriteriaSchema,
} from '../src/plan-items.ts'

const INTENT_HEX = '5bd55ddadb12'

const validItemYaml = (id: string, extra = '') =>
  [
    `id: ${id}`,
    `title: Title for ${id}`,
    `goal: Goal for ${id}`,
    'anchors:',
    '  - path: README.md',
    '    excerpt: hello',
    'files:',
    '  - path: README.md',
    '    why: update',
    'tests:',
    '  - path: tests/a.test.ts',
    '    name: works',
    'entryNone: unit fixture',
    'doneWhen:',
    '  - text: test passes',
    extra,
  ]
    .filter(Boolean)
    .join('\n') + '\n'

function makeArtifacts() {
  const dir = mkdtempSync(join(tmpdir(), 'plan-items-test-'))
  const { artifacts } = memoryArtifacts()
  artifacts.registerKind({ ...TASK_KIND, content: taskSchema })
  artifacts.registerKind({ ...GIT_TREE_KIND, content: gitTreeSchema })
  artifacts.registerKind({ kind: 'intent', schemaVersion: 1, content: z.object({ title: z.string(), body: z.string() }).strict() })
  artifacts.registerKind({ ...PLAN_ITEMS_CRITERIA_KIND, content: planItemsCriteriaSchema })
  artifacts.registerKind({ ...PLAN_ITEMS_CHECK_KIND, content: planItemsCheckSchema })
  return { dir, artifacts }
}

function makeRepo(dir: string, withItems = true): { repository: string; commit: string; tree: string } {
  const repository = join(dir, 'repo')
  mkdirSync(repository, { recursive: true })
  git(repository, 'init', '--quiet', '-b', 'dev')
  writeFileSync(join(repository, 'README.md'), 'hello\n')
  if (withItems) {
    mkdirSync(join(repository, '.system', 'items'), { recursive: true })
    writeFileSync(join(repository, '.system', 'items', 'a-1.yaml'), validItemYaml('a-1'))
  } else {
    writeFileSync(join(repository, 'STATUS.md'), '# Repo\n\nAim: test\n\n- [ ] a-1 Existing\n')
  }
  git(repository, 'add', '.')
  git(repository, 'commit', '--quiet', '-m', 'base')
  const commit = git(repository, 'rev-parse', 'HEAD').trim()
  const tree = git(repository, 'rev-parse', 'HEAD^{tree}').trim()
  return { repository, commit, tree }
}

test('checkItemStream accepts a valid YAML stream and refuses bad YAML, schema errors, duplicates, cycles and wrong intent', () => {
  const ok = checkItemStream(`${validItemYaml('a-2', `intent: ${INTENT_HEX}`)}---\n${validItemYaml('a-3', `intent: ${INTENT_HEX}\nafter: [a-2]`)}`, INTENT_HEX)
  assert.deepEqual(ok, { items: ['a-2', 'a-3'], problems: [] })

  const badYaml = checkItemStream('id: [unterminated\n')
  assert.ok(badYaml.problems.length > 0)

  const badSchema = checkItemStream('id: a-2\ntitle: Missing fields\n')
  assert.ok(badSchema.problems.length > 0)

  const wrongIntent = checkItemStream(validItemYaml('a-2', 'intent: abcdef012345'), INTENT_HEX)
  assert.match(wrongIntent.problems.join('; '), /intent must be 5bd55ddadb12/)

  const dup = checkItemStream(`${validItemYaml('a-2')}---\n${validItemYaml('a-2')}`)
  assert.match(dup.problems.join('; '), /duplicate Item id a-2/)

  const cycle = checkItemStream(`${validItemYaml('a-2', 'after: [a-3]')}---\n${validItemYaml('a-3', 'after: [a-2]')}`)
  assert.match(cycle.problems.join('; '), /cycle: a-2 -> a-3 -> a-2/)

  const empty = checkItemStream('\n---\n')
  assert.deepEqual(empty.problems, ['no Items proposed'])
})

test('planItemsCheck pins item-files format from .system/items/ and intent from Task context, and verifies YAML', async () => {
  const { dir, artifacts } = makeArtifacts()
  try {
    const verifier = planItemsCheck(artifacts)
    const intent = await artifacts.put({
      kind: 'intent',
      schemaVersion: 1,
      content: { title: 'Test', body: 'Body' },
      classification: 'public',
      producer: { type: 'operator', ref: 't' },
    })
    const intentHex = intent.id.slice('sha256:'.length, 'sha256:'.length + 12)

    const itemsRepo = makeRepo(join(dir, 'with-items'), true)
    const itemsBase = await artifacts.put({
      ...GIT_TREE_KIND,
      content: itemsRepo,
      classification: 'public',
      producer: { type: 'system', ref: 't' },
    })
    const itemsTask = await artifacts.put({
      ...TASK_KIND,
      content: { instructions: 'plan', base: itemsBase.id, context: [intent.id] },
      classification: 'public',
      producer: { type: 'operator', ref: 't' },
    })
    const itemsCriteria = await verifier.criteria({ capability: 'plan.items-check', name: PLAN_ITEMS_CRITERIA, input: itemsTask.id, operatorId: 't' })
    const pinnedItems = artifacts.get(itemsCriteria)
    assert.equal(pinnedItems.state, 'stored')
    assert.deepEqual(pinnedItems.envelope.content, { name: PLAN_ITEMS_CRITERIA, format: 'item-files', intent: intentHex })

    const putText = (text: string) => putTextIn(artifacts, text)

    const passFile = await putText(validItemYaml('a-2', `intent: ${intentHex}`))
    const passResult = await verifier.verify({
      workId: 'w1',
      attemptId: 'a1',
      stepId: 'check',
      capability: 'plan.items-check',
      subject: passFile,
      criteria: itemsCriteria,
    })
    assert.equal(passResult.verdict, 'pass', passResult.reason)
    assert.equal(passResult.evidence.length, 1)

    const failFile = await putText('id: a-2\ntitle: bad\n')
    const failResult = await verifier.verify({
      workId: 'w1',
      attemptId: 'a2',
      stepId: 'check',
      capability: 'plan.items-check',
      subject: failFile,
      criteria: itemsCriteria,
    })
    assert.equal(failResult.verdict, 'fail')
    assert.equal(failResult.failure?.kind, 'check')

    await assert.rejects(() => verifier.criteria({ capability: 'plan.items-check', name: 'unknown-v1', operatorId: 't' }), /unknown criteria/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

const putTextIn = (artifacts: ReturnType<typeof makeArtifacts>['artifacts'], text: string) =>
  artifacts
    .putBytes({
      kind: 'file',
      schemaVersion: 1,
      data: Buffer.from(text, 'utf8'),
      mediaType: 'text/plain',
      classification: 'public',
      producer: { type: 'worker', ref: 'w' },
    })
    .then((a) => a.id)

test('persisted status-lines criteria still verify their stored subject', async () => {
  const { dir, artifacts } = makeArtifacts()
  try {
    const verifier = planItemsCheck(artifacts)
    const criteria = (
      await artifacts.put({
        ...PLAN_ITEMS_CRITERIA_KIND,
        content: { name: PLAN_ITEMS_CRITERIA, format: 'status-lines', intent: INTENT_HEX },
        classification: 'public',
        producer: { type: 'system', ref: 't' },
      })
    ).id
    const verify = async (text: string, attemptId: string) =>
      verifier.verify({
        workId: 'w2',
        attemptId,
        stepId: 'check',
        capability: 'plan.items-check',
        subject: await putTextIn(artifacts, text),
        criteria,
      })
    const ok = await verify(`- [ ] a-2 Carry out a-2 (intent: ${INTENT_HEX}) (after: a-1)\n`, 'a3')
    assert.equal(ok.verdict, 'pass', ok.reason)
    assert.equal((await verify('not a line\n', 'a4')).verdict, 'fail')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('planItemsCheck falls back to status-lines when the base has no .system/items/', async () => {
  const { dir, artifacts } = makeArtifacts()
  try {
    const verifier = planItemsCheck(artifacts)
    const intent = await artifacts.put({
      kind: 'intent',
      schemaVersion: 1,
      content: { title: 'Test', body: 'Body' },
      classification: 'public',
      producer: { type: 'operator', ref: 't' },
    })
    const statusRepo = makeRepo(join(dir, 'status-only'), false)
    const statusBase = await artifacts.put({
      ...GIT_TREE_KIND,
      content: statusRepo,
      classification: 'public',
      producer: { type: 'system', ref: 't' },
    })
    const statusTask = await artifacts.put({
      ...TASK_KIND,
      content: { instructions: 'plan', base: statusBase.id, context: [intent.id] },
      classification: 'public',
      producer: { type: 'operator', ref: 't' },
    })
    const statusCriteria = await verifier.criteria({ capability: 'plan.items-check', name: PLAN_ITEMS_CRITERIA, input: statusTask.id, operatorId: 't' })
    const passLine = await putTextIn(artifacts, `- [ ] a-2 Carry out a-2 (intent: ${intent.id.slice('sha256:'.length, 'sha256:'.length + 12)}) (after: a-1)\n`)
    const lineOk = await verifier.verify({
      workId: 'w2',
      attemptId: 'a3',
      stepId: 'check',
      capability: 'plan.items-check',
      subject: passLine,
      criteria: statusCriteria,
    })
    assert.equal(lineOk.verdict, 'pass', lineOk.reason)

    const badLine = await putTextIn(artifacts, 'not a line\n')
    const lineBad = await verifier.verify({
      workId: 'w2',
      attemptId: 'a4',
      stepId: 'check',
      capability: 'plan.items-check',
      subject: badLine,
      criteria: statusCriteria,
    })
    assert.equal(lineBad.verdict, 'fail')
    const pinned = artifacts.get(statusCriteria)
    assert.equal(pinned.state, 'stored')
    assert.equal((pinned.envelope.content as { format: string }).format, 'status-lines')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
