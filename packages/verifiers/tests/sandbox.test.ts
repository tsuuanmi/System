/**
 * The checks of `code.required-checks` and `release.install-check` run in DSH's Sandbox (Item sbx-6): the check's worktree and scratch home are
 * writable, the passwd home and `$DSH_HOME/system` are hidden, the network is kept. Real bubblewrap, a real git repository, a real process.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { memoryArtifacts } from '../../test-support/memory.ts'
import { localSandbox } from '../../test-support/local-sandbox.ts'
import { layerSkip } from '../../test-support/layer-gate.ts'
import { processSpawner } from '../../test-support/process.ts'
import { GIT_TREE_KIND, TASK_KIND, gitTreeSchema, snapshot, taskSchema } from '@system/work'
import { CHECKS_KIND, CHECK_RUN_KIND, checkRunSchema, checksSchema, requiredChecks } from '../src/checks.ts'
import { INSTALL_CHECK_V1, installCheck } from '../src/install-check.ts'

const skip = layerSkip('bwrap', 'unprivileged user namespaces are off here (bubblewrap cannot start)')
const root = mkdtempSync(join(tmpdir(), 'system-verifier-sandbox-'))
const RUN = `s${process.pid}-${Date.now().toString(36)}`
const producer = { type: 'operator' as const, ref: 'tester' }
const was = process.env.DSH_HOME
let state = ''

before(() => {
  process.env.DSH_HOME = join(root, 'dsh')
  state = join(root, 'dsh', 'system')
  mkdirSync(join(state, 'credentials'), { recursive: true })
  writeFileSync(join(state, 'credentials', 'TOKEN'), 'ghp_secret')
})
after(() => {
  if (was === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = was
  rmSync(root, { recursive: true, force: true })
})

const store = () => memoryArtifacts({ ...TASK_KIND, content: taskSchema }, { ...GIT_TREE_KIND, content: gitTreeSchema }, { ...CHECKS_KIND, content: checksSchema }, { ...CHECK_RUN_KIND, content: checkRunSchema }).artifacts

function repo(yaml: string): string {
  const dir = mkdtempSync(join(root, 'repo-'))
  const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } })
  git('init', '--quiet')
  mkdirSync(join(dir, '.system'))
  writeFileSync(join(dir, '.system', 'checks.yaml'), yaml)
  git('add', '.')
  git('commit', '--quiet', '-m', 'base')
  return dir
}

async function taskOn(artifacts: ReturnType<typeof store>, repository: string) {
  const treeId = (await artifacts.put({ ...GIT_TREE_KIND, content: await snapshot(repository), classification: 'local-private', producer })).id
  const task = (await artifacts.put({ ...TASK_KIND, content: { instructions: 'x', base: treeId }, inputs: [treeId], classification: 'local-private', producer })).id
  return { task, treeId }
}

const READ = () => `checks:\n  - name: reads-state\n    run: cat ${join(state, 'credentials', 'TOKEN')}\n`

test('a required check that reads the Host state fails in the Sandbox, and passes without it', { skip }, async () => {
  const artifacts = store()
  const { task, treeId } = await taskOn(artifacts, repo(READ()))
  const open = requiredChecks(artifacts, processSpawner)
  const criteria = await open.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: task, operatorId: 't' })
  const request = { workId: 'w', attemptId: `${RUN}-open`, stepId: 'checks', capability: 'code.required-checks', subject: treeId, criteria }
  assert.equal((await open.verify(request)).verdict, 'pass', 'the file is readable outside the Sandbox')
  const confined = requiredChecks(artifacts, processSpawner, Date.now, {}, undefined, () => localSandbox())
  const result = await confined.verify({ ...request, attemptId: `${RUN}-confined` })
  assert.equal(result.verdict, 'fail', result.reason)
  assert.match(result.reason, /reads-state/)
  const run = artifacts.get(result.evidence[0]!)
  assert.ok(run.state === 'stored' && !(run.envelope.content as { stdoutTail: string }).stdoutTail.includes('ghp_secret'))
})

test('a required check still writes its worktree and scratch home inside the Sandbox', { skip }, async () => {
  const artifacts = store()
  const { task, treeId } = await taskOn(artifacts, repo('checks:\n  - name: writes\n    run: echo x > made.txt && echo y > "$HOME/made.txt" && git status --short\n'))
  const verifier = requiredChecks(artifacts, processSpawner, Date.now, {}, undefined, () => localSandbox())
  const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: task, operatorId: 't' })
  const result = await verifier.verify({ workId: 'w', attemptId: `${RUN}-w`, stepId: 'checks', capability: 'code.required-checks', subject: treeId, criteria })
  assert.equal(result.verdict, 'pass', result.reason)
})

test('a Sandbox that is not mounted, or enforces less than full, is an error of cause load: the check never runs unconfined', async () => {
  const artifacts = store()
  const { task, treeId } = await taskOn(artifacts, repo('checks:\n  - name: ran\n    run: "true"\n'))
  const criteria = await requiredChecks(artifacts, processSpawner).criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: task, operatorId: 't' })
  const request = { workId: 'w', attemptId: `${RUN}-load`, stepId: 'checks', capability: 'code.required-checks', subject: treeId, criteria }
  const none = await requiredChecks(artifacts, processSpawner, Date.now, {}, undefined, () => undefined).verify(request)
  assert.deepEqual([none.verdict, none.cause], ['error', 'load'])
  const partial = await requiredChecks(artifacts, processSpawner, Date.now, {}, undefined, () => ({ confine: async (argv) => ({ argv: [...argv], enforcement: 'partial' }) })).verify(request)
  assert.deepEqual([partial.verdict, partial.cause], ['error', 'load'])
  assert.match(partial.reason, /partial/)
})

test('an afterInstall check that reads the Host state fails in the Sandbox', { skip }, async () => {
  const bin = mkdtempSync(join(root, 'bin-'))
  writeFileSync(join(bin, 'system'), '#!/bin/sh\necho pong\n')
  chmodSync(join(bin, 'system'), 0o755)
  const artifacts = store()
  const yaml = `checks:\n  - name: noop\n    run: "true"\nafterInstall:\n  - name: pings\n    run: test "$(system ping)" = pong\n  - name: reads-state\n    run: cat ${join(state, 'credentials', 'TOKEN')}\n`
  const { task, treeId } = await taskOn(artifacts, repo(yaml))
  const verifier = installCheck(artifacts, processSpawner, bin, Date.now, () => localSandbox())
  const criteria = await verifier.criteria({ capability: 'release.install-check', name: INSTALL_CHECK_V1, input: task, operatorId: 't' })
  const result = await verifier.verify({ workId: 'w', attemptId: `${RUN}-i`, stepId: 'install', capability: 'release.install-check', subject: treeId, criteria })
  assert.equal(result.verdict, 'fail', result.reason)
  assert.match(result.reason, /reads-state/)
  assert.doesNotMatch(result.reason, /pings/)
})
