/**
 * ADR-0027 decisions 1 and 3 (Item speed-3): a verify step that `merge`s checks the merge of the change with the base's current tip,
 * not the change alone. Against a real repository with a bare origin and the real Artifact store over in-memory tables.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { captureTree } from '@system/git'
import { GIT_TREE_KIND, TASK_KIND, VERDICT_KIND, gitTreeSchema, snapshot, taskSchema, verdictSchema, type GitTreeContent } from '@system/work'
import { memoryArtifacts } from '../../testing/support/memory.ts'
import { processSpawner } from '../../testing/support/process.ts'
import { git, makeRepo } from '../../testing/support/repo.ts'
import { CHECKS_KIND, CHECK_RUN_KIND, checkRunSchema, checksSchema, requiredChecks, type CheckRun } from '../src/checks.ts'

const root = mkdtempSync(join(tmpdir(), 'system-merge-checks-'))
after(() => rmSync(root, { recursive: true, force: true }))
const RUN = `m${process.pid}-${Date.now().toString(36)}`
const producer = { type: 'operator' as const, ref: 'tester' }

/** `pr-only` runs on a pull request, `merge-only` on a merge group; both must run on a merge (the tiers add up). */
const CHECKS = [
  'checks:',
  '  - name: both-files',
  '    run: test -f theirs.txt && test -f mine.txt',
  '  - name: pr-only',
  '    run: "true"',
  '    on: [pull_request]',
  '  - name: merge-only',
  '    run: "true"',
  '    on: [merge_group]',
  '',
].join('\n')

async function world() {
  const { artifacts } = memoryArtifacts(
    { ...TASK_KIND, content: taskSchema },
    { ...GIT_TREE_KIND, content: gitTreeSchema },
    { ...CHECKS_KIND, content: checksSchema },
    { ...CHECK_RUN_KIND, content: checkRunSchema },
    { ...VERDICT_KIND, content: verdictSchema },
  )
  const origin = makeRepo({ tmp: root, branch: 'dev', remote: true, files: { 'a.txt': 'a\n', '.system/checks.yaml': CHECKS } })
  const repository = origin.dir
  const tree = await snapshot(repository)
  const treeId = (await artifacts.put({ ...GIT_TREE_KIND, content: tree, classification: 'local-private', producer })).id
  const task = (
    await artifacts.put({ ...TASK_KIND, content: { instructions: 'x', base: treeId }, inputs: [treeId], classification: 'local-private', producer })
  ).id
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v2', input: task, operatorId: 't' })
  /** The Worker's change on the Task's base. */
  const change = async (files: Record<string, string>) => {
    const work = mkdtempSync(join(root, 'wt-'))
    rmSync(work, { recursive: true })
    git(repository, 'worktree', 'add', '--detach', '--quiet', work, tree.commit)
    for (const [path, text] of Object.entries(files)) writeFileSync(join(work, path), text)
    const captured = await captureTree(repository, work, tree.commit, 'change')
    git(repository, 'worktree', 'remove', '--force', work)
    return (await artifacts.put({ ...GIT_TREE_KIND, content: captured, classification: 'local-private', producer })).id
  }
  /** Another Work merged into the base after this one's base. */
  const moveBase = (files: Record<string, string>) => {
    const other = origin.clone('other')
    other.commit('another work', files)
    other.git('push', '-q', 'origin', 'dev')
    return other.git('rev-parse', 'HEAD')
  }
  let n = 0
  const verify = (subject: string, merge = true) =>
    verifier.verify({
      workId: 'w',
      attemptId: `${RUN}-${n++}`,
      stepId: 'checks',
      capability: 'code.required-checks',
      subject,
      criteria,
      event: 'pull_request',
      ...(merge ? { merge: true } : {}),
    })
  return { artifacts, repository, verify, change, moveBase }
}

test('speed-3: a base that moved after the Work gets a verdict bound to the merge commit, two parents, the tip first', async () => {
  const w = await world()
  const subject = await w.change({ 'mine.txt': 'mine\n' })
  const tip = w.moveBase({ 'theirs.txt': 'theirs\n' })
  const result = await w.verify(subject)
  assert.equal(result.verdict, 'pass', result.reason)
  assert.equal(result.subject, subject)
  const merges = result.evidence.flatMap((id) => {
    const content = w.artifacts.content<GitTreeContent>(id, GIT_TREE_KIND.kind)
    return content ? [content] : []
  })
  assert.equal(merges.length, 1, 'the merge commit is stored as one git-tree Artifact in the evidence')
  const merged = merges[0]!
  assert.equal(merged.parent, tip)
  const parents = git(w.repository, 'rev-list', '--parents', '-n', '1', merged.commit).split(' ').slice(1)
  assert.deepEqual(parents, [tip, w.artifacts.requireContent<GitTreeContent>(subject, GIT_TREE_KIND.kind).commit])
  const runs = result.evidence.flatMap((id) => w.artifacts.content<CheckRun>(id, CHECK_RUN_KIND.kind) ?? [])
  assert.ok(runs.length >= 3 && runs.every((run) => run.commit === merged.commit), 'every check ran on the merge commit')
  assert.deepEqual(runs.map((run) => run.name).sort(), ['both-files', 'merge-only', 'pr-only'], 'the pull_request and merge_group tiers both ran')
})

test('speed-3: a change that conflicts with the base tip fails with the conflict and names the tip as the new base', async () => {
  const w = await world()
  const subject = await w.change({ 'a.txt': 'mine\n' })
  const tip = w.moveBase({ 'a.txt': 'theirs\n' })
  const result = await w.verify(subject)
  assert.equal(result.verdict, 'fail')
  assert.equal(result.failure?.kind, 'conflict')
  assert.ok(result.base, 'the Artifact of the tip is the base the Worker step is reopened on')
  assert.equal(w.artifacts.requireContent<GitTreeContent>(result.base!, GIT_TREE_KIND.kind).commit, tip)
  assert.match(result.reason, /a\.txt/)
})

test('speed-3: a base that did not move checks the change itself, and without `merge` the change is checked alone', async () => {
  const w = await world()
  const subject = await w.change({ 'mine.txt': 'mine\n', 'theirs.txt': 'x\n' })
  const still = await w.verify(subject)
  assert.equal(still.verdict, 'pass', still.reason)
  assert.equal(still.evidence.filter((id) => w.artifacts.content(id, GIT_TREE_KIND.kind)).length, 0)
  w.moveBase({ 'c.txt': 'c\n' })
  const alone = await w.verify(subject, false)
  assert.equal(alone.verdict, 'pass', alone.reason)
  assert.equal(alone.evidence.filter((id) => w.artifacts.content(id, GIT_TREE_KIND.kind)).length, 0)
})
