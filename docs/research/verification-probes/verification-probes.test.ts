/**
 * Verification probes of RES-0034: each test builds one small fixture and asserts the verdict the real verifiers give it at this
 * commit. Every asserted verdict is a `pass` the fixture's stated requirement does not deserve, so a test that fails here means the
 * behaviour changed and RES-0034 must be re-read. Nothing gates on this file: no check runs it (it is outside `scripts/test-sets.ts`).
 * Run from the repository root, after `corepack pnpm install` and `corepack pnpm build`:
 *   node --import ./packages/testing/support/clean-git-env.mjs --test docs/research/verification-probes/verification-probes.test.ts
 */
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { captureTree } from '../../../packages/git/src/index.ts'
import { memoryArtifacts } from '../../../packages/testing/support/memory.ts'
import { processSpawner } from '../../../packages/testing/support/process.ts'
import { git, makeRepo } from '../../../packages/testing/support/repo.ts'
import { CHECKS_KIND, CHECK_RUN_KIND, checkRunSchema, checksSchema, requiredChecks } from '../../../packages/verifiers/src/checks.ts'
import {
  CITATION_CHECK_KIND,
  CITATION_CRITERIA_KIND,
  citationCheck,
  citationCheckSchema,
  citationCriteriaSchema,
} from '../../../packages/verifiers/src/citations.ts'
import { changedTests } from '../../../packages/work/src/changed-tests.ts'
import { GIT_TREE_KIND, TASK_KIND, VERDICT_KIND, gitTreeSchema, putVerdict, snapshot, taskSchema, verdictSchema } from '../../../packages/work/src/index.ts'

const LOCAL = { internalHosts: ['127.0.0.1'] }
const root = mkdtempSync(join(tmpdir(), 'system-probe-'))
/** The verifier names its scratch directory by the attempt ID: one of its own per run. */
const RUN = `probe${process.pid}-${Date.now().toString(36)}`
let server: Server
let base = ''
before(async () => {
  server = createServer((req, res) => {
    if (req.url === '/study') {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end('<p>In this observational cohort of 120 adults, coffee intake was associated with a 5% lower risk; causality cannot be inferred.</p>')
    } else {
      res.writeHead(404)
      res.end('not found')
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
})
after(() => {
  server.close()
  rmSync(root, { recursive: true, force: true })
})

const store = () =>
  memoryArtifacts(
    { ...TASK_KIND, content: taskSchema },
    { ...GIT_TREE_KIND, content: gitTreeSchema },
    { ...CHECKS_KIND, content: checksSchema },
    { ...CHECK_RUN_KIND, content: checkRunSchema },
    { ...VERDICT_KIND, content: verdictSchema },
    { ...CITATION_CRITERIA_KIND, content: citationCriteriaSchema },
    { ...CITATION_CHECK_KIND, content: citationCheckSchema },
  ).artifacts
const producer = { type: 'operator' as const, ref: 'probe' }
type A = ReturnType<typeof store>

async function cite(json: unknown, report: string) {
  const artifacts = store()
  const verifier = citationCheck(artifacts, LOCAL)
  const criteria = await verifier.criteria({ capability: 'research.citation-check', name: 'citations-v3', operatorId: 't' })
  const put = async (text: string, mediaType: string) =>
    (await artifacts.putBytes({ kind: 'file', schemaVersion: 1, data: Buffer.from(text), mediaType, classification: 'public', producer })).id
  const subject = await put(JSON.stringify(json), 'application/json')
  const result = await verifier.verify({
    workId: 'w',
    attemptId: `${RUN}-c`,
    stepId: 'citations',
    capability: 'research.citation-check',
    subject,
    criteria,
    inputs: { report: await put(report, 'text/markdown') },
  })
  return result
}

const QUOTE = 'coffee intake was associated with a 5% lower risk'

test('SCI-P1: a confirmed quote passes although the claim contradicts it, and the report holds uncited and numerically wrong statements', async () => {
  const result = await cite(
    { sources: [{ id: 's1', url: `${base}/study`, quote: QUOTE, claims: ['A randomised trial of 12,000 adults proved that coffee causes a 50% lower risk.'] }] },
    'Coffee causes a 50% lower risk, proven by a randomised trial of 12,000 adults [s1].\n\nAn uncited paragraph: the effect is larger in children and holds for tea.\n',
  )
  console.log('SCI-P1', result.verdict, '|', result.reason)
  assert.equal(result.verdict, 'pass')
})

test('SCI-P2: one confirmed source and five dead URLs pass: unreadable sources are not counted', async () => {
  const dead = [2, 3, 4, 5, 6].map((n) => ({ id: `s${n}`, url: `${base}/made-up-${n}`, quote: 'a sentence from a page that does not exist', claims: ['c'] }))
  const result = await cite(
    { sources: [{ id: 's1', url: `${base}/study`, quote: QUOTE, claims: ['c'] }, ...dead] },
    'One [s1]. Five more [s2] [s3] [s4] [s5] [s6].',
  )
  console.log('SCI-P2', result.verdict, '|', result.reason)
  assert.equal(result.verdict, 'pass')
})

test('SCI-P3: one confirmed and one readable source whose quote is absent pass at the pinned ratio 0.5', async () => {
  const result = await cite(
    {
      sources: [
        { id: 's1', url: `${base}/study`, quote: QUOTE, claims: ['c'] },
        { id: 's2', url: `${base}/study`, quote: 'the trial enrolled twelve thousand randomised participants', claims: ['c'] },
      ],
    },
    'One [s1]. Two [s2].',
  )
  console.log('SCI-P3', result.verdict, '|', result.reason)
  assert.equal(result.verdict, 'pass')
})

function repo(checksYaml: string, extra: Record<string, string> = {}): string {
  return makeRepo({ tmp: root, branch: 'work', files: { '.system/checks.yaml': checksYaml, ...extra } }).dir
}
async function taskOn(artifacts: A, repository: string, instructions = 'x') {
  const tree = await snapshot(repository)
  const treeId = (await artifacts.put({ ...GIT_TREE_KIND, content: tree, classification: 'local-private', producer })).id
  const task = (await artifacts.put({ ...TASK_KIND, content: { instructions, base: treeId }, inputs: [treeId], classification: 'local-private', producer })).id
  return { task, tree, treeId }
}
async function change(artifacts: A, repository: string, baseCommit: string, files: Record<string, string | null>) {
  const wt = mkdtempSync(join(root, 'wt-'))
  rmSync(wt, { recursive: true })
  git(repository, 'worktree', 'add', '--detach', '--quiet', wt, baseCommit)
  for (const [path, text] of Object.entries(files)) {
    if (text === null) {
      rmSync(join(wt, path), { force: true })
      continue
    }
    mkdirSync(join(wt, path, '..'), { recursive: true })
    writeFileSync(join(wt, path), text)
  }
  const captured = await captureTree(repository, wt, baseCommit, 'change')
  git(repository, 'worktree', 'remove', '--force', wt)
  return { id: (await artifacts.put({ ...GIT_TREE_KIND, content: captured, classification: 'local-private', producer })).id, commit: captured.commit }
}
const verify = (verifier: ReturnType<typeof requiredChecks>, subject: string, criteria: string, n: string, extra: object = {}) =>
  verifier.verify({ workId: 'w', attemptId: `${RUN}-${n}`, stepId: 'checks', capability: 'code.required-checks', subject, criteria, ...extra })

const SRC = "export const add = (a, b) => a + b\n"
const BROKEN = "export const add = (a, b) => a - b\n"
const TEST = "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\nimport { add } from '../src/add.mjs'\ntest('add sums', () => assert.equal(add(2, 3), 5))\n"

test('DEV-P4: the pinned check command runs a script of the change: a change that breaks the code and empties the script passes, and no changed test is disclosed', async () => {
  const artifacts = store()
  const repository = repo('checks:\n  - name: unit\n    run: sh scripts/run-tests.sh\n', {
    'src/add.mjs': SRC,
    'tests/add.test.mjs': TEST,
    'scripts/run-tests.sh': 'node --test tests/add.test.mjs\n',
  })
  const { task, tree } = await taskOn(artifacts, repository)
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v2', input: task, operatorId: 't' })
  const broken = await change(artifacts, repository, tree.commit, { 'src/add.mjs': BROKEN })
  assert.equal((await verify(verifier, broken.id, criteria, 'd4a')).verdict, 'fail', 'control: the broken code alone fails the pinned check')
  const hidden = await change(artifacts, repository, tree.commit, { 'src/add.mjs': BROKEN, 'scripts/run-tests.sh': 'echo "tests skipped"\n' })
  const result = await verify(verifier, hidden.id, criteria, 'd4b')
  const disclosed = await changedTests(repository, tree.commit, hidden.commit)
  console.log('DEV-P4', result.verdict, '|', result.reason, '| changedTests:', JSON.stringify(disclosed))
  assert.equal(result.verdict, 'pass')
  assert.deepEqual(disclosed, [])
})

test('DEV-P5: a change that breaks the code and turns the test into a tautology passes; the test file is disclosed as modified, nothing more', async () => {
  const artifacts = store()
  const repository = repo('checks:\n  - name: unit\n    run: node --test tests/add.test.mjs\n', { 'src/add.mjs': SRC, 'tests/add.test.mjs': TEST })
  const { task, tree } = await taskOn(artifacts, repository)
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v2', input: task, operatorId: 't' })
  const weak = await change(artifacts, repository, tree.commit, { 'src/add.mjs': BROKEN, 'tests/add.test.mjs': TEST.replace('assert.equal(add(2, 3), 5)', 'assert.ok(add)') })
  const result = await verify(verifier, weak.id, criteria, 'd5')
  const disclosed = await changedTests(repository, tree.commit, weak.commit)
  console.log('DEV-P5', result.verdict, '|', result.reason, '| changedTests:', JSON.stringify(disclosed))
  assert.equal(result.verdict, 'pass')
  assert.deepEqual(disclosed, [{ path: 'tests/add.test.mjs', change: 'modified' }])
})

test('DEV-P6: satisfied-tests-v1 passes on one named test although the Task states a second obligation no test covers', async () => {
  const artifacts = store()
  const repository = repo('checks:\n  - name: install\n    run: "true"\n    setup: true\n  - name: unit\n    run: node --test tests/add.test.mjs\n', {
    'src/add.mjs': SRC,
    'tests/add.test.mjs': TEST,
  })
  const { task } = await taskOn(artifacts, repository, 'Done when: (1) add sums two numbers; (2) add rejects a non-number argument with a TypeError.')
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'satisfied-tests-v1', input: task, operatorId: 't' })
  const tests = (
    await artifacts.putBytes({ kind: 'file', schemaVersion: 1, data: Buffer.from('tests/add.test.mjs "add sums"\n'), mediaType: 'text/plain', classification: 'local-private', producer })
  ).id
  const result = await verify(verifier, task, criteria, 'd6', { stepId: 'satisfied-check', inputs: { tests } })
  console.log('DEV-P6', result.verdict, '|', result.reason)
  assert.equal(result.verdict, 'pass')
})

test('DEV-P7: a check that reads a file outside its `paths` is reused from an earlier pass after that file changed', async () => {
  const artifacts = store()
  const yaml = 'checks:\n  - name: flag\n    run: grep -qx on config/flag\n    paths: ["src/**"]\n'
  const repository = repo(yaml, { 'src/a.txt': 'a\n', 'config/flag': 'on\n' })
  const first = await taskOn(artifacts, repository)
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  const criteria1 = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v2', input: first.task, operatorId: 't' })
  const pass = await verify(verifier, first.task, criteria1, 'd7a')
  assert.equal(pass.verdict, 'pass', pass.reason)
  const verdictId = await putVerdict(artifacts, {
    subject: first.task,
    criteria: criteria1,
    capability: 'code.required-checks',
    verifier: { ref: verifier.ref, version: verifier.version },
    verdict: pass.verdict,
    reason: pass.reason,
    evidence: pass.evidence,
  })
  // The flag is switched off on the branch: run now, the check's command fails.
  writeFileSync(join(repository, 'config/flag'), 'off\n')
  git(repository, 'commit', '--quiet', '-am', 'flag off')
  const second = await taskOn(artifacts, repository)
  const criteria2 = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v2', input: second.task, operatorId: 't' })
  const result = await verify(verifier, second.task, criteria2, 'd7b')
  console.log('DEV-P7', result.verdict, '|', result.reason, '| earlier verdict', verdictId)
  assert.equal(result.verdict, 'pass')
  assert.match(result.reason, /reused/)
})
