/**
 * Both verifiers against a real git repository, a local HTTP server and the
 * real Artifact store over in-memory tables.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import type { Spawner } from '@system/attempt'
import type { Artifacts } from '@system/artifacts/contract'
import { memoryArtifacts } from '../../testing/support/memory.ts'
import { processSpawner } from '../../testing/support/process.ts'
import { git, makeRepo } from '../../testing/support/repo.ts'
import { captureTree } from '@system/git'
import { GIT_TREE_KIND, TASK_KIND, VERDICT_KIND, putVerdict, verdictSchema, gitTreeSchema, snapshot, taskSchema, type GitTreeContent } from '@system/work'
import { failureLine } from '../src/reasons.ts'
import {
  CHECKS_KIND,
  CHECK_RUN_KIND,
  DEFAULT_NAMED_TEST_TIMEOUT_SECONDS,
  checkEnvSchema,
  checkRunSchema,
  checksSchema,
  requiredChecks,
  type CheckRun,
} from '../src/checks.ts'
import { inDependencyOrder, stopLeftovers } from '../src/check-run.ts'
import { parseChecksFile } from '@system/work/contract'
import {
  CITATION_CHECK_KIND,
  CITATION_CRITERIA_KIND,
  citationCheck,
  type CitationOptions,
  citationCheckSchema,
  citationCriteriaSchema,
  normalize,
} from '../src/citations.ts'

/** The test listener is on 127.0.0.1, an internal address: the verifier may fetch it only when told so. */
const LOCAL = { internalHosts: ['127.0.0.1'] }

const root = mkdtempSync(join(tmpdir(), 'system-verifiers-'))
/** The verifier's scratch directory is named by the attempt ID in the shared tmp: an ID of its own per test process, or a parallel run (or another user) removes the directory a check runs in and `spawn timeout` fails with ENOENT. */
const RUN = `t${process.pid}-${Date.now().toString(36)}`
let server: Server
let base = ''

before(async () => {
  server = createServer((req, res) => {
    if (req.url === '/article') {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end(
        '<html><body><p>System verifies <b>citations</b>&nbsp;exactly &amp; carefully.</p><script>var hidden = "secret quote here"</script></body></html>',
      )
    } else if (req.url === '/paris') {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end(
        '<p>Its capital, largest city and main cultural and economic centre is <a href="/wiki/Paris">Paris</a>, with a metropolitan population of over 13 million.</p>',
      )
    } else if (req.url === '/france') {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end('<p>Paris is the capital and most populous city of France.</p>')
    } else if (req.url === '/code-plain' || req.url === '/code-html' || req.url === '/code-bare') {
      if (req.url === '/code-bare') res.writeHead(200)
      else res.writeHead(200, { 'content-type': req.url === '/code-plain' ? 'text/plain; charset=utf-8' : 'text/html' })
      res.end('if (a < b) {\n  // Paris is the capital and largest city of France.\n  run()\n} else if (c > d) {}\n')
    } else if (req.url === '/forbidden') {
      res.writeHead(403)
      res.end('no bots')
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
const producer = { type: 'operator' as const, ref: 'tester' }

function repo(checksYaml?: string, extra: Record<string, string> = {}): string {
  return makeRepo({ tmp: root, branch: 'work', files: { 'value.txt': 'good\n', ...(checksYaml ? { '.system/checks.yaml': checksYaml } : {}), ...extra } }).dir
}

async function taskOn(artifacts: Artifacts, repository: string): Promise<{ task: string; tree: GitTreeContent; treeId: string }> {
  const tree = await snapshot(repository)
  const treeId = (await artifacts.put({ ...GIT_TREE_KIND, content: tree, classification: 'local-private', producer })).id
  const task = (
    await artifacts.put({ ...TASK_KIND, content: { instructions: 'x', base: treeId }, inputs: [treeId], classification: 'local-private', producer })
  ).id
  return { task, tree, treeId }
}

/** Commit a change on top of `base` in a scratch worktree, as an attempt would. */
async function change(artifacts: Artifacts, repository: string, baseCommit: string, files: Record<string, string | null>): Promise<string> {
  const work = mkdtempSync(join(root, 'wt-'))
  rmSync(work, { recursive: true })
  git(repository, 'worktree', 'add', '--detach', '--quiet', work, baseCommit)
  for (const [path, text] of Object.entries(files)) {
    if (text === null) {
      rmSync(join(work, path), { force: true })
      continue
    }
    mkdirSync(join(work, path, '..'), { recursive: true })
    writeFileSync(join(work, path), text)
  }
  const captured = await captureTree(repository, work, baseCommit, 'change')
  git(repository, 'worktree', 'remove', '--force', work)
  return (await artifacts.put({ ...GIT_TREE_KIND, content: captured, classification: 'local-private', producer })).id
}

const CHECKS = 'checks:\n  - name: value-is-good\n    run: grep -qx good value.txt\n  - name: prints\n    run: echo checked\n'

test('criteria are pinned from .system/checks.yaml at the base commit, refused when absent or invalid', async () => {
  const artifacts = store()
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  const pinned = await verifier.criteria({
    capability: 'code.required-checks',
    name: 'repo-checks-v1',
    input: (await taskOn(artifacts, repo(CHECKS))).task,
    operatorId: 't',
  })
  const read = artifacts.get(pinned)
  assert.equal(read.state === 'stored' && read.envelope.kind, 'checks')
  assert.deepEqual(read.state === 'stored' && (read.envelope.content as { checks: { name: string }[] }).checks.map((c) => c.name), ['value-is-good', 'prints'])
  await assert.rejects(
    () => verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: undefined, operatorId: 't' }),
    /no input task/,
  )
  await assert.rejects(
    async () =>
      verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: (await taskOn(artifacts, repo())).task, operatorId: 't' }),
    /no \.system\/checks\.yaml at commit/,
  )
  await assert.rejects(
    async () =>
      verifier.criteria({
        capability: 'code.required-checks',
        name: 'repo-checks-v1',
        input: (await taskOn(artifacts, repo('checks: []\n'))).task,
        operatorId: 't',
      }),
    /is invalid/,
  )
})

test('an unknown criteria name refuses admission, naming the known ones: a typo never means "every check passes"', async () => {
  const artifacts = store()
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  const { task } = await taskOn(artifacts, repo(CHECKS))
  for (const name of ['v1', 'red-vl', 'repo-checks-v3', 'red-v1', 'tests-frozen-v1']) {
    await assert.rejects(
      verifier.criteria({ capability: 'code.required-checks', name, input: task, operatorId: 't' }),
      /unknown criteria .*known: repo-checks-v1, repo-checks-v2, repo-checks-release-v1, satisfied-tests-v1$/,
      name,
    )
  }
  await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: task, operatorId: 't' })
})

test('a change given as the input pins the checks from its parent commit, not from its own tree; a tree with no parent is refused', async () => {
  const artifacts = store()
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  const repository = repo(CHECKS)
  const { tree, treeId } = await taskOn(artifacts, repository)
  await assert.rejects(verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: treeId, operatorId: 't' }), /no parent commit/)
  // The change rewrites the checks file to nothing; the criteria still come from the base it was made on.
  const subject = await change(artifacts, repository, tree.commit, { '.system/checks.yaml': 'checks:\n  - name: weak\n    run: "true"\n' })
  const pinned = artifacts.get(await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: subject, operatorId: 't' }))
  assert.deepEqual(pinned.state === 'stored' && (pinned.envelope.content as { checks: { name: string }[] }).checks.map((c) => c.name), [
    'value-is-good',
    'prints',
  ])
})

test('checks run on the exact subject commit: a good change passes with one evidence Artifact per check', async () => {
  const artifacts = store()
  const repository = repo(CHECKS)
  const { task, tree } = await taskOn(artifacts, repository)
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: task, operatorId: 't' })
  const subject = await change(artifacts, repository, tree.commit, { 'NOTES.md': 'added\n' })
  const result = await verifier.verify({ workId: 'w', attemptId: `${RUN}-a`, stepId: 'checks', capability: 'code.required-checks', subject, criteria })
  assert.equal(result.verdict, 'pass', result.reason)
  assert.deepEqual([result.subject, result.criteria, result.evidence.length], [subject, criteria, 2])
  const run = artifacts.get(result.evidence[1]!)
  assert.equal(run.state === 'stored' && (run.envelope.content as { stdoutTail: string }).stdoutTail, 'checked\n')
  assert.equal(git(repository, 'worktree', 'list').trim().split('\n').length, 1, 'the check worktree is removed')
})

test('a change that breaks a check fails; a Worker editing checks.yaml cannot weaken the pinned criteria', async () => {
  const artifacts = store()
  const repository = repo(CHECKS)
  const { task, tree } = await taskOn(artifacts, repository)
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: task, operatorId: 't' })
  const subject = await change(artifacts, repository, tree.commit, {
    'value.txt': 'bad\n',
    '.system/checks.yaml': 'checks:\n  - name: nothing\n    run: "true"\n',
  })
  const result = await verifier.verify({ workId: 'w', attemptId: `${RUN}-a`, stepId: 'checks', capability: 'code.required-checks', subject, criteria })
  assert.equal(result.verdict, 'fail')
  assert.match(result.reason, /value-is-good \(exit 1\)/)
})

async function verifyChange(yaml: string, files: Record<string, string>, subjectIsBase = false) {
  const artifacts = store()
  const repository = repo(yaml)
  const { task, tree, treeId } = await taskOn(artifacts, repository)
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: task, operatorId: 't' })
  const subject = subjectIsBase ? treeId : await change(artifacts, repository, tree.commit, files)
  const result = await verifier.verify({ workId: 'w', attemptId: `${RUN}-a`, stepId: 'checks', capability: 'code.required-checks', subject, criteria })
  const runs = result.evidence.map((id) => {
    const read = artifacts.get(id)
    assert.equal(read.state, 'stored')
    assert.ok(read.state === 'stored' && read.envelope.kind === CHECK_RUN_KIND.kind)
    return checkRunSchema.parse(read.envelope.content)
  })
  return { result, runs, commits: runs.map((run) => run.commit), base: tree.commit, repository }
}

/** One shared counter outside the verifier's HOMEs (the base has a HOME of its own, vf-1): fail the first N runs, then pass. */
const failFirst = (count: number) => {
  const counter = join(mkdtempSync(join(root, 'counter-')), 'n')
  return `n=$(cat "${counter}" 2>/dev/null || echo 0); echo $((n+1)) > "${counter}"; [ "$n" -ge ${count} ]`
}
const flakyChecks = (count: number) => `checks:
  - name: transient
    run: '${failFirst(count)}'
`

test('an inconclusive verdict follows the change when it passes on re-run', async () => {
  const { result, runs, commits, base, repository } = await verifyChange(flakyChecks(2), { 'NOTES.md': 'x\n' })
  assert.equal(result.verdict, 'pass', result.reason)
  assert.match(result.reason, /re-run/)
  assert.deepEqual(result.flaky, { checks: ['transient'] })
  assert.equal(result.evidence.length, 3, 'a recovered change does not run the base twice')
  assert.notEqual(commits[0], base)
  assert.deepEqual(commits, [commits[0], base, commits[0]])
  assert.deepEqual(
    runs.map((run) => run.exitCode),
    [1, 1, 0],
  )
  assert.equal(git(repository, 'worktree', 'list').trim().split('\n').length, 1, 'all worktrees are removed')
})

test("a base that passes on re-run makes the change's failure count", async () => {
  const { result, runs, commits, base } = await verifyChange(flakyChecks(3), { 'NOTES.md': 'x\n' })
  assert.equal(result.verdict, 'fail', result.reason)
  assert.match(result.reason, /failed:/)
  assert.match(result.reason, /re-run/)
  assert.notEqual(commits[0], base)
  assert.deepEqual(commits, [commits[0], base, commits[0], base])
  assert.deepEqual(
    runs.map((run) => run.exitCode),
    [1, 1, 1, 0],
  )
})

test('still inconclusive after the re-run is held with all four runs as evidence', async () => {
  const { result, runs, commits, base } = await verifyChange('checks:\n  - name: ok\n    run: "true"\n  - name: broken\n    run: "false"\n', {
    'NOTES.md': 'x\n',
  })
  assert.equal(result.verdict, 'inconclusive', result.reason)
  assert.match(result.reason, /also on a re-run/)
  assert.equal(result.evidence.length, 7)
  assert.notEqual(commits[0], base)
  assert.deepEqual(commits, [commits[0], commits[0], base, base, commits[0], base, base])
  assert.deepEqual(
    runs.map((run) => run.name),
    ['ok', 'broken', 'ok', 'broken', 'broken', 'ok', 'broken'],
  )
  assert.deepEqual(
    runs.map((run) => run.exitCode),
    [0, 1, 0, 1, 1, 0, 1],
  )
})

test('the re-run is bounded to one', async () => {
  const { result, runs, commits, base } = await verifyChange('checks:\n  - name: broken\n    run: "false"\n', { 'NOTES.md': 'x\n' })
  assert.equal(result.verdict, 'inconclusive', result.reason)
  assert.equal(runs.filter((run) => run.name === 'broken').length, 4, 'exactly two runs on the change and two on the base')
  assert.deepEqual(commits, [commits[0], base, commits[0], base])
})

test("a red: key of DNA's checks.yaml still parses and changes nothing, in a pass or a fail", async () => {
  const { result } = await verifyChange('checks:\n  - name: ok\n    run: "true"\n    red: pass\n', { 'NOTES.md': 'x\n' })
  assert.equal(result.verdict, 'pass', result.reason)
  assert.doesNotMatch(result.reason, /red/)
  const failing = await verifyChange('checks:\n  - name: bad\n    run: "false"\n    red: fail\n', { 'NOTES.md': 'x\n' }, true)
  assert.equal(failing.result.verdict, 'fail', failing.result.reason)
  assert.equal(failing.result.cause, undefined, 'a plain failure is not Outside')
  assert.doesNotMatch(failing.result.reason, /red:/)
})

test('a check the base fails too is inconclusive, with the evidence of both runs', async () => {
  const { result, commits, base, repository } = await verifyChange('checks:\n  - name: ok\n    run: "true"\n  - name: broken\n    run: "false"\n', {
    'NOTES.md': 'x\n',
  })
  assert.equal(result.verdict, 'inconclusive')
  assert.match(result.reason, /broken/)
  assert.match(result.reason, /the base fails it too/)
  // i-38: `false` fails the same way in all four runs, so it is base-broken (a `check` failure with that cause), not `load`.
  assert.equal(result.cause, undefined)
  assert.deepEqual(result.failure, { kind: 'check', check: 'broken', cause: 'base-broken' })
  assert.match(result.reason, /also on a re-run/)
  assert.equal(result.evidence.length, 7)
  assert.notEqual(commits[0], base)
  assert.deepEqual(commits, [commits[0], commits[0], base, base, commits[0], base, base])
  assert.equal(git(repository, 'worktree', 'list').trim().split('\n').length, 1, 'both worktrees are removed')
})

test('a check that passes on the base keeps the fail verdict, and the base was run', async () => {
  const { result } = await verifyChange('checks:\n  - name: value-is-good\n    run: grep -qx good value.txt\n', { 'value.txt': 'bad\n' })
  assert.equal(result.verdict, 'fail')
  assert.match(result.reason, /value-is-good \(exit 1\)/)
  assert.equal(result.evidence.length, 2)
})

test('a failing check that is not a test run puts the last lines of its stderr (else stdout) into the reason', async () => {
  const doc = 'DOC-IMP-001 docs/operations/runbook.md: covered path changed; update it or waive it'
  const { result } = await verifyChange(
    `checks:\n  - name: docs\n    run: 'grep -qx good value.txt && exit 0; echo noise >&2; echo "${doc}" >&2; exit 1'\n  - name: lint\n    run: 'grep -qx good value.txt && exit 0; echo "only stdout says it"; exit 2'\n`,
    { 'value.txt': 'bad\n' },
  )
  assert.equal(result.verdict, 'fail')
  assert.ok(result.reason.includes(`docs: noise | ${doc}`), result.reason)
  assert.ok(result.reason.includes('lint: only stdout says it'), result.reason)
  assert.deepEqual(result.failure, { kind: 'check', check: 'docs' }, 'a check names itself and no test')
})

test("a failed check's reason is the tail of its output, unfiltered, bounded and masked; no test is read from reporter glyphs", () => {
  const spec = '✖ failing tests:\n\ntest at file:///a/b.test.ts:3:1\n✖ does x (1.2ms)\n  AssertionError: boom\n'
  assert.equal(failureLine('unit', 1, null, spec).reason, 'unit: test at file:///a/b.test.ts:3:1 | ✖ does x (1.2ms) | AssertionError: boom')
  assert.equal(failureLine('unit', 1, null, 'plain stderr').reason, 'unit: plain stderr')
  const long = failureLine('docs', 1, null, `${'x'.repeat(1000)}\n`).reason
  assert.ok(long.length <= 'docs: '.length + 300 + 1, String(long.length))
  assert.equal(failureLine('docs', 1, null, '').reason, 'docs (exit 1)')
  assert.equal(failureLine('docs', 1, null, 'token=abc123\n', ['abc123']).reason, 'docs: token=[redacted]')
})

test('a failing check that prints to both stdout and stderr quotes both in the reason', async () => {
  const { result } = await verifyChange(
    `checks:\n  - name: repository-policy\n    run: 'grep -qx good value.txt && exit 0; echo "F401 unused import"; echo "Audited 8 packages in 0.20ms" >&2; exit 1'\n`,
    { 'value.txt': 'bad\n' },
  )
  assert.equal(result.verdict, 'fail')
  assert.ok(result.reason.includes('repository-policy: stdout: F401 unused import | stderr: Audited 8 packages in 0.20ms'), result.reason)
})

test('failureLine labels both streams within OWN_ERROR_MAX when both have text, and keeps one stream unlabelled', () => {
  assert.equal(
    failureLine('lint', 1, null, { stdout: 'err on stdout\n', stderr: 'progress on stderr\n' }).reason,
    'lint: stdout: err on stdout | stderr: progress on stderr',
  )
  // Whitespace-only other stream counts as one stream (unlabelled).
  assert.equal(failureLine('lint', 1, null, { stdout: 'only stdout\n', stderr: '   \n' }).reason, 'lint: only stdout')
  assert.equal(failureLine('lint', 1, null, { stdout: ' \t\n', stderr: 'only stderr\n' }).reason, 'lint: only stderr')
  // Both long: shared 300-char bound after "lint: ".
  const bothLong = failureLine('lint', 1, null, { stdout: 'a'.repeat(500), stderr: 'b'.repeat(500) }).reason
  assert.ok(bothLong.length <= 'lint: '.length + 300, String(bothLong.length))
  assert.ok(bothLong.includes('stdout: '), bothLong)
  assert.ok(bothLong.includes('stderr: '), bothLong)
  // One short, one long: the long stream uses the leftover budget.
  const oneLong = failureLine('lint', 1, null, { stdout: 'b'.repeat(250), stderr: 'ok' }).reason
  assert.ok(oneLong.includes(`stdout: ${'b'.repeat(250)}`), oneLong)
  assert.ok(oneLong.includes('stderr: ok'), oneLong)
  // Secrets masked in both streams.
  assert.equal(
    failureLine('lint', 1, null, { stdout: 'key=sec1', stderr: 'tok=sec2' }, ['sec1', 'sec2']).reason,
    'lint: stdout: key=[redacted] | stderr: tok=[redacted]',
  )
})

test('when only some failed checks fail on the base too, the verdict is fail', async () => {
  const { result } = await verifyChange('checks:\n  - name: broken\n    run: "false"\n  - name: value-is-good\n    run: grep -qx good value.txt\n', {
    'value.txt': 'bad\n',
  })
  assert.equal(result.verdict, 'fail')
})

test('nothing runs on the base when the subject is the base itself', async () => {
  const { result } = await verifyChange('checks:\n  - name: broken\n    run: "false"\n', {}, true)
  assert.equal(result.verdict, 'fail')
  assert.equal(result.evidence.length, 1)
})

test('the base run runs the checks before the failed one first', async () => {
  const { result } = await verifyChange(
    'checks:\n  - name: setup\n    run: touch ready\n  - name: needs-ready\n    run: test -f ready && exit 1\n  - name: after\n    run: "true"\n',
    { 'NOTES.md': 'x\n' },
  )
  assert.equal(result.verdict, 'inconclusive')
  assert.equal(
    result.evidence.length,
    8,
    'three on the change, two on the base, then one on the change and two on the base: nothing after the last failed check',
  )
})

test('a check over its timeout fails', async () => {
  const artifacts = store()
  const repository = repo('checks:\n  - name: slow\n    run: sleep 30\n    timeoutSeconds: 1\n')
  const { task, treeId } = await taskOn(artifacts, repository)
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: task, operatorId: 't' })
  const result = await verifier.verify({ workId: 'w', attemptId: `${RUN}-a`, stepId: 'checks', capability: 'code.required-checks', subject: treeId, criteria })
  assert.equal(result.verdict, 'fail')
  assert.match(result.reason, /slow \(timed out after 1 s\)/)
})

async function sources(artifacts: Artifacts, json: unknown): Promise<string> {
  return (
    await artifacts.putBytes({
      kind: 'file',
      schemaVersion: 1,
      data: Buffer.from(JSON.stringify(json)),
      mediaType: 'application/json',
      classification: 'public',
      producer,
    })
  ).id
}

/** `criteria` pins other criteria content instead of the verifier's own defaults. */
async function cite(json: unknown, pinned?: Record<string, unknown>) {
  const artifacts = store()
  const verifier = citationCheck(artifacts, LOCAL)
  const criteria = pinned
    ? (await artifacts.put({ ...CITATION_CRITERIA_KIND, content: pinned, classification: 'public', producer })).id
    : await verifier.criteria({ capability: 'research.citation-check', name: 'citations-v2', operatorId: 't' })
  const subject = await sources(artifacts, json)
  const result = await verifier.verify({ workId: 'w', attemptId: `${RUN}-a`, stepId: 'citations', capability: 'research.citation-check', subject, criteria })
  const evidence = artifacts.get(result.evidence[0]!)
  return {
    result,
    evidence:
      evidence.state === 'stored'
        ? (evidence.envelope.content as {
            problems: string[]
            minConfirmedRatio?: number
            confirmedRatio?: number
            results: { found: boolean; status: number | null; contentHash?: string }[]
          })
        : undefined,
  }
}

/** A listener counting the requests that reach it, and a page on `base` redirecting to it. */
async function withListener(run: (hits: string[], port: number) => Promise<void>) {
  const hits: string[] = []
  const listener = createServer((req, res) => {
    hits.push(req.url ?? '')
    res.writeHead(200)
    res.end('System verifies citations')
  })
  await new Promise<void>((r) => listener.listen(0, '127.0.0.1', r))
  try {
    await run(hits, (listener.address() as { port: number }).port)
  } finally {
    listener.close()
  }
}

async function citeWith(options: CitationOptions | undefined, url: string) {
  const artifacts = store()
  const verifier = citationCheck(artifacts, options)
  const criteria = await verifier.criteria({ capability: 'research.citation-check', name: 'citations-v2', operatorId: 't' })
  const subject = await sources(artifacts, { sources: [{ id: 's1', url, quote: 'system verifies citations', claims: ['c'] }] })
  const result = await verifier.verify({ workId: 'w', attemptId: `${RUN}-a`, stepId: 'citations', capability: 'research.citation-check', subject, criteria })
  const evidence = artifacts.get(result.evidence[0]!)
  return {
    result,
    results: (evidence.state === 'stored' ? evidence.envelope.content : { results: [] }) as { results: { status: number | null; error?: string }[] },
  }
}

test('a URL on an internal address is not fetched: unreachable, internal address, no request reaches the listener', async () => {
  await withListener(async (hits, port) => {
    const { result, results } = await citeWith(undefined, `http://127.0.0.1:${port}/x`)
    assert.equal(result.verdict, 'inconclusive')
    assert.match(results.results[0]!.error ?? '', /internal address/)
    assert.equal(results.results[0]!.status, null)
    assert.deepEqual(hits, [])
  })
})

test('a redirect to a local listener is not followed: no request reaches the listener', async () => {
  await withListener(async (hits, port) => {
    const redirector = createServer((_req, res) => {
      res.writeHead(302, { location: `http://localhost:${port}/secret` })
      res.end()
    })
    await new Promise<void>((r) => redirector.listen(0, '127.0.0.1', r))
    try {
      // A resolver in code: the redirector's address reads as public, `localhost` as what it is.
      const resolve = async (host: string) => (host === 'localhost' ? ['127.0.0.1'] : ['93.184.216.34'])
      const { results } = await citeWith({ resolve }, `http://127.0.0.1:${(redirector.address() as { port: number }).port}/go`)
      assert.match(results.results[0]!.error ?? '', /internal address/)
      assert.deepEqual(hits, [])
    } finally {
      redirector.close()
    }
  })
})

test('internal addresses of every kind are refused, a relative redirect to a public page is followed, a redirect loop ends', async () => {
  const addresses = [
    '127.0.0.1',
    '127.1.2.3',
    '10.0.0.1',
    '172.16.0.1',
    '172.31.255.1',
    '192.168.1.1',
    '169.254.169.254',
    '0.0.0.0',
    '::1',
    '::',
    'fe80::1',
    'fc00::1',
    'fd12:3456::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    '::ffff:7f00:1',
  ]
  for (const address of addresses) {
    const { results } = await citeWith({ resolve: async () => [address] }, 'http://example.test/x')
    assert.match(results.results[0]!.error ?? '', /internal address/, address)
  }
  // One internal address among several is enough.
  assert.match(
    (await citeWith({ resolve: async () => ['93.184.216.34', '10.0.0.1'] }, 'http://example.test/x')).results.results[0]!.error ?? '',
    /internal address/,
  )
  // The allow list lets a named internal host through.
  assert.equal((await citeWith({ resolve: async () => ['10.0.0.1'], internalHosts: ['127.0.0.1'] }, `${base}/article`)).result.verdict, 'pass')
  // A relative redirect to a public page is followed; a loop ends.
  const site = createServer((req, res) => {
    if (req.url === '/a') {
      res.writeHead(301, { location: '/article' })
      res.end()
    } else if (req.url === '/article') {
      res.writeHead(200)
      res.end('System verifies citations')
    } else {
      res.writeHead(302, { location: req.url })
      res.end()
    }
  })
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r))
  const port = (site.address() as { port: number }).port
  try {
    const pub = { resolve: async () => ['93.184.216.34'] }
    assert.equal((await citeWith(pub, `http://127.0.0.1:${port}/a`)).result.verdict, 'pass')
    assert.match((await citeWith(pub, `http://127.0.0.1:${port}/loop`)).results.results[0]!.error ?? '', /redirect/)
  } finally {
    site.close()
  }
})

test('a quote found at its URL passes, ignoring markup, entities, case and whitespace; evidence keeps the page hash', async () => {
  const { result, evidence } = await cite({
    sources: [{ id: 's1', url: `${base}/article`, quote: 'system verifies CITATIONS exactly & carefully', claims: ['c'] }],
  })
  assert.equal(result.verdict, 'pass', result.reason)
  assert.equal(evidence?.results[0]?.status, 200)
  assert.match(evidence?.results[0]?.contentHash ?? '', /^sha256:/)
})

// Why not a pass any more: 0 of 1 confirmed is below the default ratio of 0.5, so a lone unconfirmed source still holds the Work.
test('a quote not on the page, or only inside a script, is not confirmed: inconclusive when it is the only source', async () => {
  assert.equal(
    (await cite({ sources: [{ id: 's1', url: `${base}/article`, quote: 'a sentence the page never says', claims: ['c'] }] })).result.verdict,
    'inconclusive',
  )
  assert.equal((await cite({ sources: [{ id: 's1', url: `${base}/article`, quote: 'secret quote here', claims: ['c'] }] })).result.verdict, 'inconclusive')
})

test('an unreachable or missing page is inconclusive', async () => {
  assert.equal((await cite({ sources: [{ id: 's1', url: `${base}/gone`, quote: 'system verifies citations', claims: ['c'] }] })).result.verdict, 'inconclusive')
  const closed = await cite({ sources: [{ id: 's1', url: 'http://127.0.0.1:1/x', quote: 'system verifies citations', claims: ['c'] }] })
  assert.equal(closed.result.verdict, 'inconclusive')
  assert.equal(closed.evidence?.results[0]?.status, null)
})

test('an unknown criteria version, citations-v1 among them, is refused at admission and gives an error verdict, never a pass', async () => {
  const artifacts = store()
  const verifier = citationCheck(artifacts, LOCAL)
  const subject = await sources(artifacts, { sources: [{ id: 's1', url: `${base}/article`, quote: 'system verifies citations', claims: ['c'] }] })
  for (const name of ['citations-v1', 'citations-v6', 'v1']) {
    await assert.rejects(
      verifier.criteria({ capability: 'research.citation-check', name, operatorId: 't' }),
      /unknown criteria .* known: citations-v2, citations-v3, citations-v4, citations-v5$/,
      name,
    )
    // Criteria already pinned under that name (a Work admitted before its removal), with or without the loose-match setting.
    for (const extra of [{}, { minWordMatch: 0.8 }]) {
      const criteria = (
        await artifacts.put({
          ...CITATION_CRITERIA_KIND,
          content: { name, minSources: 1, minQuoteChars: 8, fetchTimeoutMs: 20_000, maxBytes: 1 << 20, ...extra },
          classification: 'public',
          producer,
        })
      ).id
      const result = await verifier.verify({
        workId: 'w',
        attemptId: `${RUN}-a`,
        stepId: 'citations',
        capability: 'research.citation-check',
        subject,
        criteria,
      })
      assert.equal(result.verdict, 'error', name)
      assert.match(result.reason, /unknown criteria/)
    }
  }
})

test('a malformed sources file, no sources, or an empty quote fails', async () => {
  assert.equal((await cite({ sources: [] })).result.verdict, 'fail')
  assert.equal((await cite({ sources: [{ id: 's1', url: 'ftp://x/y', quote: 'long enough quote', claims: ['c'] }] })).result.verdict, 'fail')
  assert.equal((await cite({ sources: [{ id: 's1', url: `${base}/article`, quote: 'short', claims: ['c'] }] })).result.verdict, 'fail')
  assert.equal((await cite({ sources: [{ id: 's1', url: `${base}/article`, quote: 'system verifies citations', claims: [] }] })).result.verdict, 'fail')
  assert.equal((await cite('not an object')).result.verdict, 'fail')
})

/** Like `cite`, with the `citations-v2` criteria the verifier pins itself, and the report as a second input when given. */
async function citeV2(json: unknown, report?: string, name = 'citations-v2') {
  const artifacts = store()
  const verifier = citationCheck(artifacts, LOCAL)
  const criteria = await verifier.criteria({ capability: 'research.citation-check', name, operatorId: 't' })
  const subject = await sources(artifacts, json)
  const reportId =
    report === undefined
      ? undefined
      : (
          await artifacts.putBytes({
            kind: 'file',
            schemaVersion: 1,
            data: Buffer.from(report),
            mediaType: 'text/markdown',
            classification: 'public',
            producer,
          })
        ).id
  const result = await verifier.verify({
    workId: 'w',
    attemptId: `${RUN}-a`,
    stepId: 'citations',
    capability: 'research.citation-check',
    subject,
    criteria,
    ...(reportId ? { inputs: { report: reportId } } : {}),
  })
  const evidence = artifacts.get(result.evidence[0]!)
  return {
    result,
    evidence:
      evidence.state === 'stored'
        ? (evidence.envelope.content as {
            problems: string[]
            confirmedRatio?: number
            results: { id: string; found: boolean; readable?: boolean; wordRatio?: number; passage?: string }[]
          })
        : undefined,
  }
}

const parisQuote = 'Its capital, largest city and main cultural and economic centre is Paris.'
const franceQuote = 'Paris is the capital and largest city of France.'

test('v2: the shortened and the reworded canary quotes pass', async () => {
  for (const [path, quote] of [
    ['paris', parisQuote],
    ['france', franceQuote],
  ] as const) {
    const json = { sources: [{ id: 's1', url: `${base}/${path}`, quote, claims: ['c'] }] }
    const v2 = await citeV2(json)
    assert.equal(v2.result.verdict, 'pass', v2.result.reason)
    assert.ok((v2.evidence?.results[0]?.wordRatio ?? 0) >= 0.8)
    assert.match(v2.evidence?.results[0]?.passage ?? '', /paris/)
    assert.ok((v2.evidence?.results[0]?.passage ?? '').length <= 300)
  }
})

test('v2: a quote of other words is not confirmed; the reason names the source with its ratio', async () => {
  const { result, evidence } = await citeV2({
    sources: [{ id: 's1', url: `${base}/france`, quote: 'Berlin is the largest metropolis on the river Spree', claims: ['c'] }],
  })
  assert.equal(result.verdict, 'inconclusive')
  assert.match(result.reason, /s1 \(HTTP 200, 22% of the quote/)
  assert.equal(evidence?.results[0]?.found, false)
})

test('v2: the words must come in order', async () => {
  const { evidence } = await citeV2({
    sources: [{ id: 's1', url: `${base}/france`, quote: 'France of city populous most and capital the is Paris', claims: ['c'] }],
  })
  assert.equal(evidence?.results[0]?.found, false)
})

test('v2: a report citing [s2] with only s1 in sources fails, naming s2', async () => {
  const { result } = await citeV2(
    { sources: [{ id: 's1', url: `${base}/france`, quote: franceQuote, claims: ['c'] }] },
    'Paris is the capital [s1]. It is big [s2].',
  )
  assert.equal(result.verdict, 'fail')
  assert.match(result.reason, /s2/)
  assert.doesNotMatch(result.reason, /s1/)
})

test('v2: a source the report never cites fails, naming it; Markdown links are not citations', async () => {
  const two = {
    sources: [
      { id: 's1', url: `${base}/france`, quote: franceQuote, claims: ['c'] },
      { id: 's2', url: `${base}/paris`, quote: parisQuote, claims: ['c'] },
    ],
  }
  const unused = await citeV2(two, 'Paris is the capital [s1]. See [the guide](https://example.com).')
  assert.equal(unused.result.verdict, 'fail')
  assert.match(unused.result.reason, /s2/)
  assert.equal((await citeV2(two, 'Paris [s1] [s2], [s1].')).result.verdict, 'pass')
})

test('v2: a 403 source is unreadable, not wrong: with one confirmed readable source it passes', async () => {
  const { result, evidence } = await citeV2({
    sources: [
      { id: 's1', url: `${base}/france`, quote: franceQuote, claims: ['c'] },
      { id: 's2', url: `${base}/forbidden`, quote: parisQuote, claims: ['c'] },
    ],
  })
  assert.equal(result.verdict, 'pass', result.reason)
  assert.equal(evidence?.confirmedRatio, 1)
  assert.equal(evidence?.results[1]?.readable, false)
  assert.match(result.reason, /s2 \(HTTP 403/)
})

test('v2: when no source is readable the verdict is inconclusive', async () => {
  const { result, evidence } = await citeV2({
    sources: [
      { id: 's1', url: `${base}/forbidden`, quote: franceQuote, claims: ['c'] },
      { id: 's2', url: 'http://127.0.0.1:1/x', quote: parisQuote, claims: ['c'] },
    ],
  })
  assert.equal(result.verdict, 'inconclusive')
  assert.equal(evidence?.confirmedRatio, undefined)
})

test('normalize folds markup, entities, typographic quotes and whitespace', () => {
  assert.equal(normalize('<p>It’s  &quot;A&quot;\n<b>B</b></p>'), 'it\'s "a" b')
})

test('normalize drops Markdown code and emphasis marks and keeps link text (real cases from held research Works)', () => {
  // The Worker read pages as Markdown; the page text is rendered, so the marks must not matter.
  assert.equal(normalize('the `"input"` field'), normalize('the "input" field'))
  assert.equal(normalize('**bold** and *italic* and __strong__ and _em_'), 'bold and italic and strong and em')
  assert.equal(normalize('see [the guide](https://example.com/a_b?x=1) now'), 'see the guide now')
  assert.equal(normalize('[`fetch`](https://example.com) returns **`ok`**'), 'fetch returns ok')
})

test('normalize finds a quote whose punctuation follows a link (France, Wikipedia)', () => {
  const page =
    '<p>Its capital, largest city and main cultural and economic centre is <a href="/wiki/Paris">Paris</a>, with a metropolitan population of over 13 million.</p>'
  const quote = 'Its capital, largest city and main cultural and economic centre is Paris, with a metropolitan population of over 13 million.'
  assert.ok(normalize(page).includes(normalize(quote)))
})

test('normalize finds a quote that ends a link before a full stop (Paris, Wikipedia)', () => {
  const page =
    '<p>As the capital of France, Paris is the seat of France\'s national government<a href="#cite">.</a> As the capital of France, Paris is the seat of France\'s <a href="/wiki/Government">national government</a>.</p>'
  const quote = "As the capital of France, Paris is the seat of France's national government."
  assert.ok(normalize(page).includes(normalize(quote)))
  assert.ok(normalize('see (<a href="/x">this</a> ) one').includes(normalize('see (this) one')))
})

test('normalize treats inline elements as no word boundary (RFC 9113, RFC 9001)', () => {
  const tcp = '<p>HTTP/2 runs over a TCP connection\n (<span>[<a href="#RFC0793" class="xref">TCP</a>]</span>).</p>'
  assert.ok(normalize(tcp).includes(normalize('runs over a TCP connection ([TCP]).')))
  const alpn = '<p>negotiated <span>in TLS</a></span> [<a href="#TLS-ALPN" class="xref">TLS-ALPN</a>].</p>'
  assert.ok(normalize(alpn).includes(normalize('in TLS [TLS-ALPN].')))
  const quic = '<p>TLS 1.3 <span>[<a href="#TLS13" class="xref">TLS13</a>]</span> is used with QUIC.</p>'
  assert.ok(normalize(quic).includes(normalize('TLS 1.3 [TLS13] is used with QUIC.')))
})

test('normalize keeps block elements as word boundaries', () => {
  assert.ok(!normalize('<p>alpha</p><p>beta</p>').includes(normalize('alphabeta')))
  assert.ok(normalize('<p>alpha</p><p>beta</p>').includes(normalize('alpha beta')))
})

test('normalize reads a Markdown table cell separator as whitespace (France infobox)', () => {
  const page = '<tr><th>Capital and largest city</th><td><a href="/wiki/Paris">Paris</a> (de facto)</td></tr>'
  const quote = 'Capital and largest city | Paris (de facto)'
  assert.ok(normalize(page).includes(normalize(quote)))
})

test('normalize does not find a quote with different words', () => {
  const page = '<p>The capital is <a href="/wiki/Paris">Paris</a>, with many people.</p>'
  assert.ok(!normalize(page).includes(normalize('The capital is Lyon, with many people.')))
})

test('a quote that differs from the page only in Markdown formatting is found', async () => {
  const { result } = await cite({
    sources: [{ id: 's1', url: `${base}/article`, quote: '**System** verifies [`citations`](https://example.com/x) _exactly_', claims: ['c'] }],
  })
  assert.equal(result.verdict, 'pass', result.reason)
})

const twoOfThree = () => ({
  sources: [
    { id: 's1', url: `${base}/article`, quote: 'system verifies citations', claims: ['c'] },
    { id: 's2', url: `${base}/article`, quote: 'exactly & carefully', claims: ['c'] },
    { id: 's3', url: `${base}/gone`, quote: 'a quote on a missing page', claims: ['c'] },
  ],
})
const threeReadable = () => ({
  sources: [...twoOfThree().sources.slice(0, 2), { id: 's3', url: `${base}/article`, quote: 'a sentence the page never says', claims: ['c'] }],
})
const criteriaWith = (extra: Record<string, unknown>) => ({
  name: 'citations-v2',
  minWordMatch: 0.8,
  minSources: 1,
  minQuoteChars: 8,
  fetchTimeoutMs: 20_000,
  maxBytes: 1 << 20,
  ...extra,
})

test('2 of 3 readable confirmed passes at the default 0.5, naming the unconfirmed source; evidence has ratio and threshold', async () => {
  const { result, evidence } = await cite(threeReadable())
  assert.equal(result.verdict, 'pass', result.reason)
  assert.match(result.reason, /2 of 3/)
  assert.match(result.reason, /s3 \(HTTP 200, 0% of the quote's words/)
  assert.doesNotMatch(result.reason, /s1 |s2 /)
  assert.equal(evidence?.minConfirmedRatio, 0.5)
  assert.equal(evidence?.confirmedRatio, 2 / 3)
})

test('2 of 3 readable confirmed is inconclusive at 1.0, and the reason still lists the unconfirmed source', async () => {
  const { result, evidence } = await cite(threeReadable(), criteriaWith({ minConfirmedRatio: 1 }))
  assert.equal(result.verdict, 'inconclusive')
  assert.match(result.reason, /s3/)
  assert.equal(evidence?.minConfirmedRatio, 1)
})

test('an unreadable page is not counted: 2 readable confirmed and one 404 pass', async () => {
  const { result, evidence } = await cite(twoOfThree(), criteriaWith({ minConfirmedRatio: 1 }))
  assert.equal(result.verdict, 'pass', result.reason)
  assert.match(result.reason, /unreadable, not counted: s3/)
  assert.equal(evidence?.confirmedRatio, 1)
})

test('the reason names every unconfirmed source with why: quote not found, or unreadable', async () => {
  const { result } = await cite(
    {
      sources: [
        { id: 'ok', url: `${base}/article`, quote: 'system verifies citations', claims: ['c'] },
        { id: 'nf', url: `${base}/article`, quote: 'a sentence the page never says', claims: ['c'] },
        { id: 'ff', url: 'http://127.0.0.1:1/x', quote: 'system verifies citations', claims: ['c'] },
      ],
    },
    criteriaWith({ minConfirmedRatio: 0.3 }),
  )
  assert.equal(result.verdict, 'pass', result.reason)
  assert.match(result.reason, /nf \(HTTP 200, 0% of the quote's words/)
  assert.match(result.reason, /unreadable, not counted: ff \(fetch failed: /)
})

test('a ratio outside 0 to 1 is not valid criteria', () => {
  assert.equal(citationCriteriaSchema.safeParse(criteriaWith({ minConfirmedRatio: 1.5 })).success, false)
  assert.equal(citationCriteriaSchema.safeParse(criteriaWith({ minConfirmedRatio: 0 })).success, true)
})

// 2026-11-07: Xvfb processes leaked by a Worker's own tests held a finished attempt "running" for 33 min.
test('a check that leaves an Xvfb or Chrome behind fails, naming it; the leftover is stopped', async () => {
  const artifacts = store()
  const repository = repo(
    'checks:\n  - name: leaky\n    run: ln -s "$(command -v sleep)" Xvfb && setsid ./Xvfb 120 >/dev/null 2>&1 & until [ "$(cat /proc/$!/comm 2>/dev/null)" = Xvfb ]; do sleep 0.05; done\n  - name: clean\n    run: echo fine\n',
  )
  const { task, treeId } = await taskOn(artifacts, repository)
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: task, operatorId: 't' })
  // The leftover is known by the pid the verifier names, never by its name: this machine is shared.
  let leftover = 0
  try {
    const result = await verifier.verify({
      workId: 'w',
      attemptId: `${RUN}-a`,
      stepId: 'checks',
      capability: 'code.required-checks',
      subject: treeId,
      criteria,
    })
    assert.equal(result.verdict, 'fail')
    assert.match(result.reason, /leaky \(left running: Xvfb pid \d+\)/)
    leftover = Number(/Xvfb pid (\d+)/.exec(result.reason)![1])
    assert.doesNotMatch(result.reason, /clean/)
    const run = artifacts.get(result.evidence[0]!)
    assert.match(JSON.stringify(run.state === 'stored' && (run.envelope.content as { leftovers: string[] }).leftovers), /Xvfb pid \d+/)
    // SIGKILL is sent; the process is gone once init has reaped it, which a loaded machine takes a while to do.
    for (const end = Date.now() + 30_000; Date.now() < end; ) {
      try {
        process.kill(leftover, 0)
      } catch {
        break
      }
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    assert.throws(() => process.kill(leftover, 0), 'the leftover is stopped')
  } finally {
    if (leftover)
      try {
        process.kill(leftover, 'SIGKILL')
      } catch {
        /* stopped */
      }
  }
})

/** A repository whose checks are `checks`, with `files` beside them (package.json, test files), and a change on it; returns the verdict. */
/** `added` goes into the change itself, not the base: a check on it that fails the change passes the base. */
async function verdictOf(checks: string, files: Record<string, string>, added: Record<string, string> = {}, spawner: Spawner = processSpawner) {
  const artifacts = store()
  const repository = repo(checks)
  for (const [path, text] of Object.entries(files)) writeFileSync(join(repository, path), text)
  git(repository, 'add', '.')
  if (Object.keys(files).length) git(repository, 'commit', '--quiet', '-m', 'files')
  const { task, tree } = await taskOn(artifacts, repository)
  const verifier = requiredChecks({ artifacts, spawner })
  const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: task, operatorId: 't' })
  const subject = await change(artifacts, repository, tree.commit, { 'NOTES.md': 'added\n', ...added })
  return verifier.verify({ workId: 'w', attemptId: `${RUN}-a`, stepId: 'checks', capability: 'code.required-checks', subject, criteria })
}

test("the checks run on the Node the repository asks for, whatever Node is first on the Host's PATH", async () => {
  // A Node 22 first on PATH, as the Host had twice.
  const old = mkdtempSync(join(root, 'node22-'))
  writeFileSync(join(old, 'node'), '#!/bin/sh\necho v22.0.0\nexit 0\n', { mode: 0o755 })
  const path = process.env.PATH
  process.env.PATH = `${old}:${path}`
  try {
    const result = await verdictOf('checks:\n  - name: node\n    run: test "$(node -p process.versions.node | cut -d. -f1)" = 24\n', {
      'package.json': '{ "engines": { "node": ">=24.9.0" } }\n',
    })
    assert.equal(result.verdict, 'pass', result.reason)
  } finally {
    process.env.PATH = path
  }
})

test('a failed check says in one line which check and the tail of its output', async () => {
  const failing =
    "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\ntest('adds', () => { assert.equal(1 + 1, 3) })\ntest('fine', () => {})\n"
  const result = await verdictOf('checks:\n  - name: unit\n    run: test ! -f adds.test.mjs || node --test adds.test.mjs\n', {}, { 'adds.test.mjs': failing })
  assert.equal(result.verdict, 'fail')
  assert.match(result.reason, /^failed: unit: .*diff: 'simple'/, 'the reason is the tail of the output, unparsed')
  assert.deepEqual(result.failure, { kind: 'check', check: 'unit' }, 'the Verdict carries the failed check as fields')
})

test('a failing verdict says per check whether the base fails it too or the change broke it (reopen-1)', async () => {
  const { result } = await verifyChange('checks:\n  - name: broken\n    run: "false"\n  - name: value\n    run: test ! -f bad.txt\n', { 'bad.txt': 'x\n' })
  assert.equal(result.verdict, 'fail', result.reason)
  assert.match(result.reason, /\(broken: the base fails it too; value: the change broke it, the base passes\)$/)
  assert.deepEqual(result.failure, { kind: 'check', check: 'broken' })
})

test('a change whose own helper breaks a check is failed, not held, though the base passes it (vf-1)', async () => {
  // The change adds helper.flag, which makes the check leave state in HOME and fail; the base passes unless that state is there, so a base run sharing the change's HOME would look broken too.
  const run = `if [ -f helper.flag ]; then touch "$HOME/left-behind"; exit 1; fi; test ! -e "$HOME/left-behind"`
  const { result } = await verifyChange(`checks:\n  - name: smoke\n    run: '${run}'\n`, { 'helper.flag': 'x\n' })
  assert.equal(result.verdict, 'fail', result.reason)
  assert.match(result.reason, /smoke: the change broke it, the base passes/)
})

test('a check that is not a test run quotes the tail of its output, unfiltered (no package-manager noise list)', () => {
  const noisy = 'Progress: resolved 120, reused 120, downloaded 0, added 0\nsrc/a.ts:3 lint: no-unused-vars\nDone in 2.1s\n'
  assert.equal(
    failureLine('lint', 1, null, noisy).reason,
    'lint: Progress: resolved 120, reused 120, downloaded 0, added 0 | src/a.ts:3 lint: no-unused-vars | Done in 2.1s',
  )
})

test('a timed-out check is a check failure with the timeout as its cause', { timeout: 180_000 }, async () => {
  const hanging =
    "import { writeFileSync } from 'node:fs'\nimport { test } from 'node:test'\ntest('first', () => {})\ntest('waits forever', () => {\n  writeFileSync('started', '')\n  return new Promise(() => { setInterval(() => {}, 1000) })\n})\n"
  // Interrupt only after the hanging test writes `started`, so a slow runner never times out before `node --test` enters it.
  const runner = [
    "const { spawn } = require('node:child_process');",
    "const { existsSync } = require('node:fs');",
    "const child = spawn('/bin/sh', ['-c', process.argv[1]], { detached: true, stdio: 'inherit' });",
    'let timedOut = false;',
    'const poll = setInterval(() => {',
    "  if (!timedOut && existsSync('started')) {",
    '    timedOut = true;',
    '    clearInterval(poll);',
    "    try { process.kill(-child.pid, 'SIGINT') } catch {}",
    '  }',
    '}, 20);',
    "process.on('SIGTERM', () => { try { process.kill(-child.pid, 'SIGTERM') } catch {} });",
    "child.on('exit', (code) => { clearInterval(poll); process.exit(timedOut ? 124 : (code ?? 1)) });",
  ].join(' ')
  const waitForStart: Spawner = {
    spawn(spec) {
      if (spec.argv[0] !== 'timeout' || spec.argv[6] !== '/bin/sh' || spec.argv[7] !== '-c') return processSpawner.spawn(spec)
      return processSpawner.spawn({ ...spec, argv: ['node', '-e', runner, spec.argv[8]!] })
    },
  }
  const result = await verdictOf(
    'checks:\n  - name: unit\n    run: test ! -f hangs.test.mjs || node --test hangs.test.mjs\n    timeoutSeconds: 3\n',
    {},
    { 'hangs.test.mjs': hanging },
    waitForStart,
  )
  assert.equal(result.verdict, 'fail')
  assert.match(result.reason, /^failed: unit \(timed out after 3 s\)/)
  assert.deepEqual(result.failure, { kind: 'check', check: 'unit', cause: 'timeout' })
})

test('engines.node ranges: the comparators package.json uses', async () => {
  const { satisfies } = await import('../src/reasons.ts')
  assert.deepEqual(
    ['>=24.9.0', '^24.1.0', '24', '>=22 <24', '24.21.0'].map((range) => satisfies('v24.21.0', range)),
    [true, true, true, false, true],
  )
  assert.equal(satisfies('22.12.0', '>=24.9.0'), false)
})

test('repo-checks-v2: no check ran because every one is limited by paths the change does not touch is inconclusive; v1 still passes; a touched path still runs its check', async () => {
  const artifacts = store()
  const repository = repo('checks:\n  - name: packages\n    run: "true"\n    paths: ["packages/**"]\n  - name: docs\n    run: "true"\n    paths: ["docs/**"]\n')
  const { task, tree } = await taskOn(artifacts, repository)
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  const pin = (name: string) => verifier.criteria({ capability: 'code.required-checks', name, input: task, operatorId: 't' })
  const verify = (subject: string, criteria: string) =>
    verifier.verify({ workId: 'w', attemptId: `${RUN}-a`, stepId: 'checks', capability: 'code.required-checks', subject, criteria })
  const untouched = await change(artifacts, repository, tree.commit, { 'README.md': 'x\n' })
  const v2 = await verify(untouched, await pin('repo-checks-v2'))
  assert.equal(v2.verdict, 'inconclusive', v2.reason)
  assert.equal(v2.reason, 'no check ran: every check in .system/checks.yaml is limited by paths the change does not touch')
  assert.equal(v2.evidence.length, 0)
  const v1 = await verify(untouched, await pin('repo-checks-v1'))
  assert.equal(v1.verdict, 'pass', v1.reason)
  const touched = await verify(await change(artifacts, repository, tree.commit, { 'docs/a.md': 'x\n' }), await pin('repo-checks-v2'))
  assert.equal(touched.verdict, 'pass', touched.reason)
  assert.match(touched.reason, /run: docs [\d.]+ s; skipped: packages$/)
})

test('a check with paths runs only when the change touches one of them, and the verdict lists what ran and what was skipped', async () => {
  const artifacts = store()
  const repository = repo('checks:\n  - name: always\n    run: "true"\n  - name: packages\n    run: "true"\n    paths: ["packages/**"]\n')
  const { task, tree } = await taskOn(artifacts, repository)
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: task, operatorId: 't' })
  const verify = (subject: string) =>
    verifier.verify({ workId: 'w', attemptId: `${RUN}-a`, stepId: 'checks', capability: 'code.required-checks', subject, criteria })

  const docs = await verify(await change(artifacts, repository, tree.commit, { 'docs/note.md': 'a note\n' }))
  assert.equal(docs.verdict, 'pass', docs.reason)
  assert.match(docs.reason, /run: always [\d.]+ s; skipped: packages$/)
  assert.equal(docs.evidence.length, 1, 'a skipped check has no run')
  assert.deepEqual(docs.skipped, ['packages'], 'the verdict carries the skipped checks as data')
  const code = await verify(await change(artifacts, repository, tree.commit, { 'packages/a/index.ts': 'export {}\n' }))
  assert.match(code.reason, /run: always [\d.]+ s, packages [\d.]+ s$/)
  assert.deepEqual(code.skipped, [])
  assert.equal(code.evidence.length, 2)
  await assert.rejects(
    verifier.criteria({
      capability: 'code.required-checks',
      name: 'repo-checks-v1',
      input: (await taskOn(artifacts, repo('checks:\n  - name: a\n    run: "true"\n    paths: []\n'))).task,
      operatorId: 't',
    }),
    /is invalid/,
  )
})

test("a reopened step's change is checked by the files that differ from the Task's base, not from the previous attempt's change", async () => {
  const artifacts = store()
  const repository = repo('checks:\n  - name: always\n    run: "true"\n  - name: packages\n    run: "true"\n    paths: ["packages/**"]\n')
  const { task, tree } = await taskOn(artifacts, repository)
  const first = await change(artifacts, repository, tree.commit, { 'packages/a/index.ts': 'export {}\n' })
  const firstRead = artifacts.get(first)
  assert.ok(firstRead.state === 'stored')
  const firstCommit = (firstRead.envelope.content as GitTreeContent).commit
  const second = await change(artifacts, repository, firstCommit, { 'docs/note.md': 'n\n' })
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: task, operatorId: 't' })
  const result = await verifier.verify({ workId: 'w', attemptId: `${RUN}-a`, stepId: 'checks', capability: 'code.required-checks', subject: second, criteria })
  assert.equal(result.verdict, 'pass', result.reason)
  assert.match(result.reason, /run: always [\d.]+ s, packages [\d.]+ s$/)
})

test('a check that failed earlier in the Work runs again whatever the diff selects', async () => {
  const artifacts = store()
  const repository = repo('checks:\n  - name: always\n    run: "true"\n  - name: gate\n    run: test -f ok.txt\n    paths: ["src/**"]\n')
  writeFileSync(join(repository, 'ok.txt'), 'ok\n')
  git(repository, 'add', 'ok.txt')
  git(repository, 'commit', '--quiet', '-m', 'add gate fixture')
  const { task, tree } = await taskOn(artifacts, repository)
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: task, operatorId: 't' })
  const bad = await verifier.verify({
    workId: 'w',
    attemptId: `${RUN}-a`,
    stepId: 'checks',
    capability: 'code.required-checks',
    subject: await change(artifacts, repository, tree.commit, { 'src/a.ts': 'x\n', 'ok.txt': null }),
    criteria,
  })
  assert.equal(bad.verdict, 'fail')
  assert.match(bad.reason, /gate/)
  const docsOnly = await change(artifacts, repository, tree.commit, { 'docs/n.md': 'n\n', 'ok.txt': 'ok\n' })
  const withoutEarlier = await verifier.verify({
    workId: 'w',
    attemptId: `${RUN}-b`,
    stepId: 'checks',
    capability: 'code.required-checks',
    subject: docsOnly,
    criteria,
  })
  assert.equal(withoutEarlier.verdict, 'pass', withoutEarlier.reason)
  assert.match(withoutEarlier.reason, /run: always [\d.]+ s; skipped: gate$/)

  const retryRequest = {
    workId: 'w',
    attemptId: `${RUN}-c`,
    stepId: 'checks',
    capability: 'code.required-checks',
    subject: docsOnly,
    criteria,
    earlier: bad.evidence,
  }
  const withEarlier = await verifier.verify(retryRequest)
  assert.equal(withEarlier.verdict, 'pass', withEarlier.reason)
  assert.match(withEarlier.reason, /run: always [\d.]+ s, gate [\d.]+ s \(failed earlier\)$/)
  assert.equal(withEarlier.evidence.length, 2)

  const passingEvidence = await verifier.verify({
    workId: 'w',
    attemptId: `${RUN}-d`,
    stepId: 'checks',
    capability: 'code.required-checks',
    subject: docsOnly,
    criteria,
  })
  const passEarlierRequest = {
    workId: 'w',
    attemptId: `${RUN}-e`,
    stepId: 'checks',
    capability: 'code.required-checks',
    subject: docsOnly,
    criteria,
    earlier: passingEvidence.evidence,
  }
  const passEarlier = await verifier.verify(passEarlierRequest)
  assert.match(passEarlier.reason, /run: always [\d.]+ s; skipped: gate$/)
})

test('`paths` with `!` exclusions follow GitHub Actions: the last matching pattern decides, a check runs when a touched file is included', async () => {
  const { checkSelected: selected } = await import('@system/work/contract')
  const code = { paths: ['packages/**', '!**/*.md'] }
  assert.equal(selected(code, ['packages/x/README.md']), false)
  assert.equal(selected(code, ['packages/x/src/a.ts']), true)
  assert.equal(selected(code, ['packages/x/README.md', 'packages/x/src/a.ts']), true)
  assert.equal(selected(code, ['docs/a.md']), false)
  // Order matters: a later positive pattern includes the file again.
  assert.equal(selected({ paths: ['!**/*.md', 'packages/**'] }, ['packages/x/README.md']), true)
  assert.equal(selected({ paths: ['packages/**', '!**/*.md', 'docs/requirements/purpose.md'] }, ['docs/requirements/purpose.md']), true)
  // Without `!` as before; without `paths` always.
  assert.equal(selected({ paths: ['packages/**'] }, ['packages/x/README.md']), true)
  assert.equal(selected({ paths: ['packages/**'] }, ['docs/a.md']), false)
  assert.equal(selected({}, []), true)
  // A list of only `!` patterns includes nothing.
  assert.equal(selected({ paths: ['!**/*.md'] }, ['a.ts']), false)
})

test("release boundary: the previous release's verifier (a glob match, no `!` meaning) does not exclude: a `!` entry is a glob that matches no file", async () => {
  const { matchesGlob } = await import('node:path')
  // The old selection: any touched file matches any glob.
  const old = (paths: string[], touched: string[]) => touched.some((file) => paths.some((glob) => matchesGlob(file, glob)))
  assert.equal(old(['packages/**', '!**/*.md'], ['packages/x/README.md']), true, 'no exclusion, and the check still runs as before')
  assert.equal(old(['packages/**', '!**/*.md'], ['docs/a.md']), false)
  assert.equal(old(['!**/*.md'], ['README.md']), false)
})

test("System's own checks: a change to docs alone runs only docs; code, tests or the Charter run the main checks; the web Runtime adds web", async () => {
  const { readFileSync } = await import('node:fs')
  const { parse } = await import('yaml')
  const { checksFileSchema } = await import('../../work/src/checks-file.ts')
  const { checkSelected: selected } = await import('@system/work/contract')
  const own = checksFileSchema.parse(parse(readFileSync(new URL('../../../.system/checks.yaml', import.meta.url), 'utf8')))
  // The secrets check (Item rb-5) has no `paths`: a secret can be added anywhere, so it runs for every change and is left out of the lists below.
  const secrets = own.checks.find((c) => c.name === 'secrets')!
  for (const touched of [['docs/architecture/host.md'], ['packages/work/src/controller.ts'], ['.system/items/a-1.yaml']])
    assert.ok(selected(secrets, touched, 'release'), touched.join())
  // `paths` are checked on the `release` event here, which `on:` leaves every check (ADR-0014; the per-event selection is tests/repo-checks.test.ts).
  const run = (touched: string[]) => own.checks.filter((c) => c.name !== 'secrets' && selected(c, touched, 'release')).map((c) => c.name)
  // The tools check (Item i-36) has no `paths`: its tests list every tracked file or walk every package, so a docs-only change runs it beside `docs` (the setup checks `install` and `build` are added when a selected check needs them, not by `paths`).
  assert.deepEqual(run(['docs/architecture/host.md', 'PLAN.md']), ['docs', 'tools'])
  // Markdown among code paths runs no code check (2026-11-17), unless the check names it (the runbook, the Charter).
  assert.deepEqual(run(['packages/runtime-web/README.md', 'packages/runtime-web/ui/README.md']), ['docs', 'tools'])
  const all = own.checks.map((c) => c.name).filter((name) => name !== 'secrets')
  // The upgrade rehearsal (Item rb-1) has its own `paths`: the release surface only, so it is not in `main` below.
  // The install guide check (Item install-1) has its own `paths` too: bin, the bundle, the runbook, the script.
  const main = all.filter((name) => name !== 'web' && name !== 'items' && name !== 'upgrade' && name !== 'install-guide' && name !== 'references')
  // The references check (Item refchk-1) has its own `paths`: a package's src, tsconfig.build.json or package.json (what build-references.test.ts reads).
  const ordered = (names: string[]) => all.filter((name) => names.includes(name))
  const withUpgrade = (names: string[]) => all.filter((name) => names.includes(name) || name === 'upgrade')
  assert.deepEqual(
    run(['.system/checks.yaml']),
    all.filter((name) => name !== 'web' && name !== 'references'),
  )
  assert.deepEqual(
    run(['packages/install/bin/service.mjs']),
    all.filter((name) => name !== 'web' && name !== 'items' && name !== 'references'),
  )
  assert.deepEqual(run(['packages/bundle/src/index.ts']), ordered([...main, 'references', 'install-guide']))
  for (const file of ['docs/operations/install-and-update.md', 'scripts/install.sh'])
    assert.deepEqual(run([file]), file === 'scripts/install.sh' ? ['docs', 'tools', 'install-guide'] : ['docs', 'tools', 'install-guide'], file)
  // The format and typecheck checks (Biome, tsconfig.json) also cover the scripts' TypeScript, so a scripts test runs them beside `tools` (Item i-35); a change to biome.json runs it.
  assert.deepEqual(run(['scripts/tests/docs.test.ts', 'docs/research/review-evalset/st-1.json']), ['docs', 'typecheck', 'format', 'tools'])
  assert.ok(run(['biome.json']).includes('format') && run(['scripts/lint-affected.ts']).includes('format') && !run(['scripts/install.sh']).includes('format'))
  // Item speed-3: `upgrade` selects the install, Host and update-path files only (the Host and its protocol, the install, the bundle's profile), no longer all of work, verifiers, cli and workflows.
  assert.deepEqual(run(['packages/host-protocol/src/host.ts']), withUpgrade([...main, 'references', 'install-guide']))
  assert.deepEqual(run(['packages/work/src/controller.ts']), ordered([...main, 'references']))
  // Item i-35: a file that defines a stored schema selects `upgrade` (packages/testing/tests/checks-paths-guard.test.ts).
  assert.deepEqual(run(['packages/verifiers/src/checks.ts']), withUpgrade([...main, 'references']))
  assert.deepEqual(run(['packages/workflows/checks.yaml']), main)
  // Item refchk-1: a change to an import or a build reference runs the test that reads them (att-1's import of @system/git without its reference broke `build` on dev).
  for (const file of ['packages/runtime-cli/src/reopen.ts', 'packages/runtime-cli/tsconfig.build.json', 'packages/runtime-cli/package.json'])
    assert.ok(run([file]).includes('references'), file)
  assert.ok(!run(['packages/runtime-cli/README.md']).includes('references') && !run(['packages/runtime-cli/tests/reopen.test.ts']).includes('references'))
  for (const file of ['packages/testing/smoke/work.test.ts', 'docs/requirements/purpose.md']) assert.deepEqual(run([file]), main, file)
  // The Website Worker's headed-browser tests run only when the web Runtime, its driver, its test or the headed helper change (PLAN WW).
  for (const file of ['packages/runtime-web/src/driver/procedures.ts', 'packages/runtime-web/src/ask.ts'])
    assert.deepEqual(run([file]), ordered([...main, 'references', 'web']), file)
  for (const file of ['packages/testing/smoke/chatgpt-web.test.ts', 'packages/testing/support/headed.ts']) assert.deepEqual(run([file]), [...main, 'web'], file)
  // The lint check (Item fl-10) runs for a change to the ESLint config as for any code.
  for (const file of ['packages/testing/support/fixture.ts', 'pnpm-lock.yaml', 'eslint.config.js']) assert.deepEqual(run([file]), main, file)
  assert.deepEqual(run(['package.json']), main)
})

test('a commit checked as it is (checks.yaml on its own) runs every check, paths or not', async () => {
  const artifacts = store()
  const repository = repo('checks:\n  - name: always\n    run: "true"\n  - name: packages\n    run: "true"\n    paths: ["packages/**"]\n')
  const { task } = await taskOn(artifacts, repository)
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: task, operatorId: 't' })
  const result = await verifier.verify({ workId: 'w', attemptId: `${RUN}-a`, stepId: 'checks', capability: 'code.required-checks', subject: task, criteria })
  assert.equal(result.verdict, 'pass', result.reason)
  assert.match(result.reason, /run: always [\d.]+ s, packages [\d.]+ s$/)
})

test('a release is checked as a change from the running one: the web check runs only when the diff touches its paths; the first install runs every check', async () => {
  const checks = 'checks:\n  - name: always\n    run: "true"\n  - name: web\n    run: "true"\n    paths: ["packages/runtime-web/**"]\n'
  const artifacts = store()
  const repository = repo(checks)
  const sh = (...args: string[]) => git(repository, ...args)
  const running = sh('rev-parse', 'HEAD')
  const commit = (path: string) => {
    mkdirSync(join(repository, path, '..'), { recursive: true })
    writeFileSync(join(repository, path), `${path}\n`)
    sh('add', '.')
    sh('commit', '--quiet', '-m', path)
    return sh('rev-parse', 'HEAD')
  }
  const docs = commit('docs/note.md')
  const worker = commit('packages/runtime-web/a.ts')
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  const reason = async (commitId: string, parent?: string) => {
    const tree = { ...(await snapshot(repository, commitId)), ...(parent ? { parent } : {}) }
    const treeId = (await artifacts.put({ ...GIT_TREE_KIND, content: tree, classification: 'local-private', producer })).id
    const task = (
      await artifacts.put({ ...TASK_KIND, content: { instructions: 'x', base: treeId }, inputs: [treeId], classification: 'local-private', producer })
    ).id
    const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: task, operatorId: 't' })
    const result = await verifier.verify({ workId: 'w', attemptId: `${RUN}-a`, stepId: 'checks', capability: 'code.required-checks', subject: task, criteria })
    assert.equal(result.verdict, 'pass', result.reason)
    return result.reason
  }
  assert.match(await reason(docs, running), /run: always [\d.]+ s; skipped: web$/)
  assert.match(await reason(worker, running), /run: always [\d.]+ s, web [\d.]+ s$/)
  assert.match(await reason(worker, docs), /run: always [\d.]+ s, web [\d.]+ s$/)
  assert.match(await reason(docs), /run: always [\d.]+ s, web [\d.]+ s$/, 'no parent: the whole commit')
})

test('a release is checked against the running one: SYSTEM_CHECK_BASE is the parent, so unit-affected sees the release diff (2026-11-30: it saw none)', async () => {
  const artifacts = store()
  const repository = repo('checks:\n  - name: base\n    run: echo "base=$SYSTEM_CHECK_BASE"\n')
  const sh = (...args: string[]) => git(repository, ...args)
  const running = sh('rev-parse', 'HEAD')
  writeFileSync(join(repository, 'a.ts'), 'a\n')
  sh('add', '.')
  sh('commit', '--quiet', '-m', 'a')
  const release = sh('rev-parse', 'HEAD')
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  const baseSeen = async (parent?: string) => {
    const tree = { ...(await snapshot(repository, release)), ...(parent ? { parent } : {}) }
    const treeId = (await artifacts.put({ ...GIT_TREE_KIND, content: tree, classification: 'local-private', producer })).id
    const task = (
      await artifacts.put({ ...TASK_KIND, content: { instructions: 'x', base: treeId }, inputs: [treeId], classification: 'local-private', producer })
    ).id
    const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: task, operatorId: 't' })
    const result = await verifier.verify({ workId: 'w', attemptId: `${RUN}-a`, stepId: 'checks', capability: 'code.required-checks', subject: task, criteria })
    assert.equal(result.verdict, 'pass', result.reason)
    const read = artifacts.get(result.evidence[0]!)
    return /base=(\S*)/.exec(read.state === 'stored' ? (read.envelope.content as { stdoutTail: string }).stdoutTail : '')?.[1]
  }
  assert.equal(await baseSeen(running), running, 'a release: the running one')
  assert.equal(await baseSeen(), release, 'no parent: the commit the checks were pinned from, as before')
})

/** Runs a one-check repository with `checkEnv`; returns the verdict and the check-run content. */
async function withCheckEnv(run: string, checkEnv: Record<string, string>) {
  const artifacts = store()
  const repository = repo(`checks:\n  - name: env\n    run: ${run}\n`)
  const { task, treeId } = await taskOn(artifacts, repository)
  const verifier = requiredChecks({ artifacts, spawner: processSpawner, checkEnv })
  const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: task, operatorId: 't' })
  const result = await verifier.verify({ workId: 'w', attemptId: `${RUN}-a`, stepId: 'checks', capability: 'code.required-checks', subject: treeId, criteria })
  const read = result.evidence[0] ? artifacts.get(result.evidence[0]) : undefined
  return {
    result,
    run: (read?.state === 'stored' ? read.envelope.content : {}) as {
      stdoutTail: string
      checkEnv?: string[]
      nodeVersion?: string
      nodePath?: string
      pnpmVersion?: string
    },
  }
}

test('checkEnv: a check sees a configured variable; HOME is still a fresh directory', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rustup-test-'))
  const { result, run } = await withCheckEnv('echo "$RUSTUP_HOME $HOME"', { RUSTUP_HOME: dir })
  assert.equal(result.verdict, 'pass', result.reason)
  const [rustup, home] = run.stdoutTail.trim().split(' ')
  assert.equal(rustup, dir)
  assert.match(home!, /system-checks-/)
  assert.notEqual(home, process.env.HOME)
})

test('checkEnv: the evidence lists the names and never the values', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'secret-value-'))
  const { run } = await withCheckEnv('echo ok', { CARGO_HOME: dir, CARGO_TARGET_DIR: tmpdir(), OTHER: '/secret/value/three' })
  assert.deepEqual(run.checkEnv, ['CARGO_HOME', 'CARGO_TARGET_DIR', 'OTHER'])
  assert.doesNotMatch(JSON.stringify(run), /secret-value|secret\/value/)
})

test('nodever-1: a check run records the Node version, the Node path and the pnpm version it used', async () => {
  const { result, run } = await withCheckEnv('echo ok', {})
  assert.equal(result.verdict, 'pass', result.reason)
  assert.equal(run.nodeVersion, process.version)
  assert.equal(run.nodePath, process.execPath)
  assert.ok(run.pnpmVersion === undefined || /^\d+\.\d+/.test(run.pnpmVersion), String(run.pnpmVersion))
  assert.ok(
    checkRunSchema.safeParse({ name: 'x', run: 'x', commit: 'c', exitCode: 0, signal: null, timedOut: false, durationMs: 0, stdoutTail: '', stderrTail: '' })
      .success,
    'older records still parse',
  )
})

test('nodever-1: a *_HOME or *_DIR checkEnv path that does not exist fails at once naming it, running nothing', async () => {
  const missing = join(tmpdir(), 'no-such-dir-nodever-1')
  for (const name of ['RUSTUP_HOME', 'CARGO_TARGET_DIR']) {
    const { result } = await withCheckEnv('echo ran', { [name]: missing })
    assert.notEqual(result.verdict, 'pass')
    assert.match(result.reason, new RegExp(`${name}.*${missing}`))
    assert.deepEqual(result.evidence, [], 'no check ran')
  }
  const { result } = await withCheckEnv('echo ran', { MODE: 'x', SOME_PATH: missing, HOME_X: missing })
  assert.equal(result.verdict, 'pass', 'other names are not checked')
})

test('checkEnv: HOME, PATH, CI and malformed names are refused', () => {
  for (const bad of ['HOME', 'PATH', 'CI', 'lower', '1X', 'A-B']) {
    assert.equal(checkEnvSchema.safeParse({ [bad]: 'x' }).success, false, bad)
    assert.throws(() => requiredChecks({ artifacts: store(), spawner: processSpawner, checkEnv: { [bad]: 'x' } }), /checkEnv/, bad)
  }
  assert.equal(checkEnvSchema.safeParse({ RUSTUP_HOME: '/x', _A1: 'y' }).success, true)
})

test("a check run is gone when no process has its throwaway HOME; the limit is the verifier's maxConcurrentChecks", async () => {
  const limited = requiredChecks({ artifacts: store(), spawner: processSpawner, maxConcurrentChecks: 2 })
  assert.equal(limited.maxConcurrentChecks, 2)
  assert.equal(requiredChecks({ artifacts: store(), spawner: processSpawner }).maxConcurrentChecks, undefined)
  assert.equal(await limited.gone!('attempt:never-ran'), true)
})

const TESTED = {
  'tests/a.test.mjs':
    "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\ntest('good thing (works)', () => assert.equal(1, 1))\ntest('bad thing', () => assert.equal(1, 2))\n",
}
const SATISFIED_CHECKS = 'checks:\n  - name: install\n    run: echo setup > "$HOME/installed"\n  - name: unit\n    run: "false"\n'

/** The `satisfied-tests-v1` mode: exactly the named tests run on the Task's base, after the setup checks, and a test that did not run is not a pass. */
async function verifySatisfied(lines: string) {
  const artifacts = store()
  const repository = repo(SATISFIED_CHECKS, TESTED)
  const { task } = await taskOn(artifacts, repository)
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'satisfied-tests-v1', input: task, operatorId: 't' })
  const tests = (
    await artifacts.putBytes({ kind: 'file', schemaVersion: 1, data: Buffer.from(lines), mediaType: 'text/plain', classification: 'local-private', producer })
  ).id
  const result = await verifier.verify({
    workId: 'w',
    attemptId: `${RUN}-s${Math.random().toString(36).slice(2)}`,
    stepId: 'satisfied-check',
    capability: 'code.required-checks',
    subject: task,
    criteria,
    inputs: { tests },
  })
  return { result, task, criteria, artifacts }
}

test("satisfied-tests-v1: the named tests pass on the base; the repository's own checks (here a failing unit) do not run", async () => {
  const { result, task, criteria, artifacts } = await verifySatisfied('tests/a.test.mjs "good thing (works)"\n')
  assert.equal(result.verdict, 'pass', result.reason)
  assert.deepEqual([result.subject, result.criteria], [task, criteria])
  assert.equal(result.evidence.length, 2, 'the setup check and the one test')
  const run = artifacts.get(result.evidence[1]!)
  assert.match(run.state === 'stored' ? (run.envelope.content as { stdoutTail: string }).stdoutTail : '', /good thing/)
})

test('satisfied-tests-v1: a failing test, a test that matches nothing, and a bad line or path are not a pass', async () => {
  assert.equal((await verifySatisfied('tests/a.test.mjs "bad thing"\n')).result.verdict, 'fail')
  const none = (await verifySatisfied('tests/a.test.mjs "no such test"\n')).result
  assert.equal(none.verdict, 'fail')
  assert.match(none.reason, /no such test/)
  for (const lines of ['', 'tests/a.test.mjs good thing\n', '../a.test.mjs "x"\n', '/etc/passwd "x"\n', 'tests/missing.test.mjs "x"\n']) {
    const bad = (await verifySatisfied(lines)).result
    assert.equal(bad.verdict, 'error', lines)
  }
})

const codeReport = 'Paris is the capital [s1]. Optional chaining `a?.[1]` is unrelated.\n\n```js\nconst x = a?.[1]\n```\n'
const oneSource = () => ({ sources: [{ id: 's1', url: `${base}/france`, quote: franceQuote, claims: ['c'] }] })

test('v3: brackets inside inline code and fenced blocks are not source ids; v2 still fails on them', async () => {
  const v3 = await citeV2(oneSource(), codeReport, 'citations-v3')
  assert.equal(v3.result.verdict, 'pass', v3.result.reason)
  const v2 = await citeV2(oneSource(), codeReport)
  assert.equal(v2.result.verdict, 'fail')
  assert.match(v2.result.reason, /\[1\], not in sources/)
})

test('v3: a prose [s9] not in sources still fails, and a citation only inside code does not count', async () => {
  const bad = await citeV2(oneSource(), `${codeReport}\nAlso [s9].`, 'citations-v3')
  assert.equal(bad.result.verdict, 'fail')
  assert.match(bad.result.reason, /\[s9\], not in sources/)
  const hidden = await citeV2(oneSource(), 'See `[s1]` only.', 'citations-v3')
  assert.equal(hidden.result.verdict, 'fail')
  assert.match(hidden.result.reason, /sources not cited in the report: s1/)
})

test('v4: requires answered to be full, keeps v3 code-bracket rule, and leaves v2 and v3 unchanged', async () => {
  const pass = await citeV2({ answered: 'full', ...oneSource() }, codeReport, 'citations-v4')
  assert.equal(pass.result.verdict, 'pass', pass.result.reason)
  const partial = await citeV2({ answered: 'partial', ...oneSource() }, codeReport, 'citations-v4')
  assert.equal(partial.result.verdict, 'fail')
  assert.match(partial.result.reason, /"answered" is "partial", not "full"/)
  const none = await citeV2({ answered: 'none', ...oneSource() }, codeReport, 'citations-v4')
  assert.equal(none.result.verdict, 'fail')
  assert.match(none.result.reason, /"answered" is "none", not "full"/)
  const missing = await citeV2(oneSource(), codeReport, 'citations-v4')
  assert.equal(missing.result.verdict, 'fail')
  assert.match(missing.result.reason, /missing "answered"/)
  const v3StillPasses = await citeV2(oneSource(), codeReport, 'citations-v3')
  assert.equal(v3StillPasses.result.verdict, 'pass', v3StillPasses.result.reason)
})

test("citev5-1: citations-v5 fails on a readable source with none of its quote's words, passes as v4 otherwise, and citations-v4 keeps its verdict on the same sources", async () => {
  const two = (quote2: string, url2 = `${base}/paris`) => ({
    answered: 'full',
    sources: [
      { id: 's1', url: `${base}/france`, quote: franceQuote, claims: ['c'] },
      { id: 's2', url: url2, quote: quote2, claims: ['c'] },
    ],
  })
  const report = 'A [s1] and B [s2].'
  const nonsense = 'zebra quartz mango violin'
  const v5 = await citeV2(two(nonsense), report, 'citations-v5')
  assert.equal(v5.result.verdict, 'fail')
  assert.match(v5.result.reason, /s2/)
  assert.match(v5.result.reason, /0%/)
  const v4 = await citeV2(two(nonsense), report, 'citations-v4')
  assert.equal(v4.result.verdict, 'pass', v4.result.reason)
  // As v4 otherwise: a partial match stays unconfirmed, an unreadable source counts neither way, v4's own rules hold.
  const partialQuote = 'Paris is the capital of a place with zebra quartz mango violin tuba'
  const partial = await citeV2(two(partialQuote), report, 'citations-v5')
  assert.equal(partial.result.verdict, 'pass', partial.result.reason)
  const unreadable = await citeV2(two(nonsense, `${base}/forbidden`), report, 'citations-v5')
  assert.equal(unreadable.result.verdict, 'pass', unreadable.result.reason)
  const partialAnswer = await citeV2({ ...two(franceQuote, `${base}/france`), answered: 'partial' }, report, 'citations-v5')
  assert.equal(partialAnswer.result.verdict, 'fail')
  assert.match(partialAnswer.result.reason, /"answered" is "partial"/)
})

test('citetext-1: a quote that stands between a < and a later > is found on a text/plain page and on a page with no Content-Type it is matched as before; the same bytes as text/html lose their tags as before', async () => {
  const one = (path: string, name: string) => ({
    ...(name === 'citations-v5' ? { answered: 'full' } : {}),
    sources: [{ id: 's1', url: `${base}${path}`, quote: franceQuote, claims: ['c'] }],
  })
  for (const name of ['citations-v2', 'citations-v5']) {
    const plain = await citeV2(one('/code-plain', name), 'A [s1].', name)
    assert.equal(plain.result.verdict, 'pass', `${name}: ${plain.result.reason}`)
    // As HTML, or with no Content-Type, the tags are removed as before and the quote is not found.
    for (const path of ['/code-html', '/code-bare']) {
      const html = await citeV2(one(path, name), 'A [s1].', name)
      assert.notEqual(html.result.verdict, 'pass', `${name} ${path}`)
    }
  }
})

/** ct-1: `on:` names the events a check runs on (GitHub Actions' `on:`); the event comes from the request or the criteria name, never from a check's name. */
const EVENT_CHECKS =
  'checks:\n  - name: always\n    run: "true"\n  - name: pr\n    run: "true"\n    on: [pull_request]\n  - name: merge\n    run: "true"\n    on: [merge_group]\n  - name: rel\n    run: "true"\n    on: [release]\n  - name: pr-and-merge\n    run: "true"\n    on: [pull_request, merge_group]\n'

async function eventWorld(yaml: string) {
  const artifacts = store()
  const repository = repo(yaml)
  const { task, tree } = await taskOn(artifacts, repository)
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  const pin = (name: string) => verifier.criteria({ capability: 'code.required-checks', name, input: task, operatorId: 't' })
  let n = 0
  const verify = async (subject: string, criteria: string, extra: { event?: 'pull_request' | 'merge_group' | 'release'; earlier?: string[] } = {}) =>
    verifier.verify({ workId: 'w', attemptId: `${RUN}-ev${n++}`, stepId: 'checks', capability: 'code.required-checks', subject, criteria, ...extra })
  return { artifacts, repository, tree, pin, verify }
}
const ranOf = (reason: string) =>
  /run: (.*?)(?:; skipped|$)/
    .exec(reason)![1]!
    .split(', ')
    .map((x) => x.split(' ')[0])

test('on: a file with and without it; a check without on runs on every event, and the default event is pull_request', async () => {
  const w = await eventWorld(EVENT_CHECKS)
  const subject = await change(w.artifacts, w.repository, w.tree.commit, { 'docs/a.md': 'x\n' })
  const v2 = await w.pin('repo-checks-v2')
  assert.deepEqual(ranOf((await w.verify(subject, v2)).reason), ['always', 'pr', 'pr-and-merge'])
  const plain = await eventWorld(CHECKS)
  const plainSubject = await change(plain.artifacts, plain.repository, plain.tree.commit, { 'docs/a.md': 'x\n' })
  const plainCriteria = await plain.pin('repo-checks-v2')
  const names = ['value-is-good', 'prints']
  for (const event of [undefined, 'pull_request', 'merge_group', 'release'] as const) {
    assert.deepEqual(ranOf((await plain.verify(plainSubject, plainCriteria, event ? { event } : {})).reason), names, String(event))
  }
})

test('on: each of the three events selects exactly its checks (request event, or the release criteria)', async () => {
  const w = await eventWorld(EVENT_CHECKS)
  const subject = await change(w.artifacts, w.repository, w.tree.commit, { 'docs/a.md': 'x\n' })
  const v2 = await w.pin('repo-checks-v2')
  assert.deepEqual(ranOf((await w.verify(subject, v2, { event: 'pull_request' })).reason), ['always', 'pr', 'pr-and-merge'])
  assert.deepEqual(ranOf((await w.verify(subject, v2, { event: 'merge_group' })).reason), ['always', 'merge', 'pr-and-merge'])
  assert.deepEqual(ranOf((await w.verify(subject, v2, { event: 'release' })).reason), ['always', 'rel'])
  const release = await w.pin('repo-checks-release-v1')
  assert.deepEqual(ranOf((await w.verify(subject, release)).reason), ['always', 'rel'])
  assert.deepEqual(
    ranOf((await w.verify(subject, release, { event: 'merge_group' })).reason),
    ['always', 'merge', 'pr-and-merge'],
    'a request event wins over the criteria',
  )
  const skipped = await w.verify(subject, release)
  assert.match(skipped.reason, /skipped: pr, merge, pr-and-merge$/)
})

test('on: combines with paths, and a check that failed earlier in the Work runs again on its event only', async () => {
  const yaml = 'checks:\n  - name: always\n    run: "true"\n  - name: gate\n    run: test -f ok.txt\n    paths: ["src/**"]\n    on: [release]\n'
  const artifacts = store()
  const repository = repo(yaml, { 'ok.txt': 'ok\n' })
  const { task, tree } = await taskOn(artifacts, repository)
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  let n = 0
  const w = {
    artifacts,
    repository,
    tree,
    pin: (name: string) => verifier.criteria({ capability: 'code.required-checks', name, input: task, operatorId: 't' }),
    verify: (subject: string, criteria: string, extra: { event?: 'pull_request' | 'merge_group' | 'release'; earlier?: string[] } = {}) =>
      verifier.verify({ workId: 'w', attemptId: `${RUN}-pe${n++}`, stepId: 'checks', capability: 'code.required-checks', subject, criteria, ...extra }),
  }
  const v2 = await w.pin('repo-checks-v2')
  const bad = await w.verify(await change(w.artifacts, w.repository, w.tree.commit, { 'src/a.ts': 'x\n', 'ok.txt': null }), v2, { event: 'release' })
  assert.equal(bad.verdict, 'fail', bad.reason)
  assert.match(bad.reason, /gate/)
  const src = await change(w.artifacts, w.repository, w.tree.commit, { 'src/a.ts': 'x\n', 'ok.txt': 'ok\n' })
  const docs = await change(w.artifacts, w.repository, w.tree.commit, { 'docs/n.md': 'n\n', 'ok.txt': 'ok\n' })
  assert.deepEqual(ranOf((await w.verify(src, v2, { event: 'release' })).reason), ['always', 'gate'], 'event and path both match')
  assert.deepEqual(ranOf((await w.verify(src, v2, { event: 'pull_request' })).reason), ['always'], 'path matches, event does not')
  assert.deepEqual(ranOf((await w.verify(docs, v2, { event: 'release' })).reason), ['always'], 'event matches, path does not')
  const again = await w.verify(docs, v2, { event: 'release', earlier: bad.evidence })
  assert.match(again.reason, /run: always [\d.]+ s, gate [\d.]+ s \(failed earlier\)$/)
  const otherEvent = await w.verify(docs, v2, { event: 'pull_request', earlier: bad.evidence })
  assert.match(otherEvent.reason, /run: always [\d.]+ s, gate [\d.]+ s \(failed earlier\)$/, 'a failed check runs again as today, whatever the event')
})

test('on: a run where no check is chosen for the event stays inconclusive', async () => {
  const w = await eventWorld('checks:\n  - name: rel\n    run: "true"\n    on: [release]\n')
  const subject = await change(w.artifacts, w.repository, w.tree.commit, { 'docs/a.md': 'x\n' })
  const result = await w.verify(subject, await w.pin('repo-checks-v2'), { event: 'merge_group' })
  assert.equal(result.verdict, 'inconclusive', result.reason)
  assert.equal(result.evidence.length, 0)
})

test('on: setup checks (install, build) run whenever a later chosen check needs them', async () => {
  const w = await eventWorld('checks:\n  - name: install\n    run: "true"\n    on: [release]\n  - name: unit\n    run: "true"\n    on: [pull_request]\n')
  const subject = await change(w.artifacts, w.repository, w.tree.commit, { 'docs/a.md': 'x\n' })
  assert.deepEqual(ranOf((await w.verify(subject, await w.pin('repo-checks-v2'), { event: 'pull_request' })).reason), ['install', 'unit'])
})

test('on: the schema accepts the three events and refuses an unknown one, an empty list and a string', () => {
  for (const event of ['pull_request', 'merge_group', 'release'])
    assert.ok(!('problem' in parseChecksFile(`checks:\n  - name: a\n    run: x\n    on: [${event}]\n`)), event)
  for (const bad of ['[push]', '[]', 'release', '[pull_request, daily]']) {
    const parsed = parseChecksFile(`checks:\n  - name: a\n    run: x\n    on: ${bad}\n`)
    assert.ok('problem' in parsed, bad)
    assert.match((parsed as { problem: string }).problem, /on/, bad)
  }
})

test('a checks file holds up to 40 checks and refuses 41, naming the limit; afterInstall stays at 20', () => {
  const file = (n: number, key = 'checks') => `${key}:\n${Array.from({ length: n }, (_, i) => `  - name: c${i}\n    run: x\n`).join('')}`
  const ok = parseChecksFile(file(30))
  assert.ok(!('problem' in ok) && ok.checks.length === 30)
  assert.ok(!('problem' in parseChecksFile(file(40))))
  const bad = parseChecksFile(file(41))
  assert.ok('problem' in bad)
  assert.match((bad as { problem: string }).problem, /40/)
  const after = parseChecksFile(`${file(1)}${file(21, 'afterInstall')}`)
  assert.ok('problem' in after)
  assert.match((after as { problem: string }).problem, /20/)
})

// Item chk-reuse-1: a pass is reused when the inputs of the check are byte-identical.
const REUSE =
  'checks:\n  - name: install\n    run: "true"\n  - name: unit\n    run: test -f ok.txt\n    paths: ["**", "!**/*.md"]\n  - name: smoke\n    run: test -f ok.txt\n    paths: ["**", "!**/*.md"]\n'
const reuseRepo = () => repo(REUSE, { 'ok.txt': 'ok\n', 'pnpm-lock.yaml': 'lock: 1\n', 'package.json': '{"packageManager":"pnpm@1.0.0"}\n' })
/** A failed earlier check-run of `name`, so the check runs again whatever `paths` selects (as a reopened step's retry). */
const failedEarlier = async (artifacts: Artifacts, names: string[]): Promise<string[]> =>
  Promise.all(
    names.map(
      async (name) =>
        (
          await artifacts.put({
            ...CHECK_RUN_KIND,
            content: { name, run: 'x', commit: 'a'.repeat(40), exitCode: 1, signal: null, timedOut: false, durationMs: 1, stdoutTail: '', stderrTail: '' },
            classification: 'local-private',
            producer,
          })
        ).id,
    ),
  )
async function verified(
  artifacts: Artifacts,
  verifier: ReturnType<typeof requiredChecks>,
  criteria: string,
  subject: string,
  attempt: string,
  extra: { earlier?: string[]; event?: 'release' } = {},
) {
  const result = await verifier.verify({
    workId: 'w',
    attemptId: `${RUN}-${attempt}`,
    stepId: 'checks',
    capability: 'code.required-checks',
    subject,
    criteria,
    ...extra,
  })
  const verdictId = await putVerdict(artifacts, {
    subject,
    criteria,
    capability: 'code.required-checks',
    verifier: { ref: verifier.ref, version: verifier.version },
    verdict: result.verdict,
    reason: result.reason,
    evidence: result.evidence,
  })
  return { ...result, verdictId }
}

test("a docs-only change reuses unit and smoke from its base's pass, naming the earlier verdict", async () => {
  const artifacts = store()
  const repository = reuseRepo()
  const { task, tree, treeId } = await taskOn(artifacts, repository)
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: task, operatorId: 't' })
  const first = await verified(artifacts, verifier, criteria, treeId, 'r1')
  assert.equal(first.verdict, 'pass', first.reason)
  assert.doesNotMatch(first.reason, /reused/)
  const docsOnly = await change(artifacts, repository, tree.commit, { 'docs/n.md': 'n\n' })
  const second = await verified(artifacts, verifier, criteria, docsOnly, 'r2', { earlier: await failedEarlier(artifacts, ['unit', 'smoke']) })
  assert.equal(second.verdict, 'pass', second.reason)
  assert.match(second.reason, new RegExp(`unit pass \\(reused ${first.verdictId}\\)`))
  assert.match(second.reason, new RegExp(`smoke pass \\(reused ${first.verdictId}\\)`))
  assert.deepEqual(second.evidence.slice().sort(), first.evidence.slice(1).sort(), 'the reused runs are the earlier evidence; install did not run again')
})

test('a changed lockfile or a changed selected file does not reuse', async () => {
  const artifacts = store()
  const repository = reuseRepo()
  const { task, tree, treeId } = await taskOn(artifacts, repository)
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: task, operatorId: 't' })
  await verified(artifacts, verifier, criteria, treeId, 'l1')
  for (const [n, files] of [
    ['l2', { 'pnpm-lock.yaml': 'lock: 2\n' }],
    ['l3', { 'src/a.ts': 'x\n' }],
  ] as const) {
    const changed = await change(artifacts, repository, tree.commit, files)
    const result = await verified(artifacts, verifier, criteria, changed, n, { earlier: await failedEarlier(artifacts, ['unit', 'smoke']) })
    assert.equal(result.verdict, 'pass', result.reason)
    assert.doesNotMatch(result.reason, /reused/, n)
  }
})

test('a failed verdict is not reused; a pass is, on the release event too', async () => {
  const artifacts = store()
  const repository = repo(REUSE, { 'package.json': '{}\n' })
  const { task, tree, treeId } = await taskOn(artifacts, repository)
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: task, operatorId: 't' })
  const failed = await verified(artifacts, verifier, criteria, treeId, 'f1')
  assert.equal(failed.verdict, 'fail')
  const again = await verified(artifacts, verifier, criteria, treeId, 'f2')
  assert.equal(again.verdict, 'fail')
  assert.doesNotMatch(again.reason, /reused/)
  // A pass, then the release event over the same inputs: nothing runs again (Item inst-1; chk-reuse-1 ran every check on release).
  const good = repo(REUSE, { 'ok.txt': 'ok\n', 'package.json': '{}\n' })
  const goodTask = await taskOn(artifacts, good)
  const goodCriteria = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: goodTask.task, operatorId: 't' })
  const pass = await verified(artifacts, verifier, goodCriteria, goodTask.treeId, 'f3')
  assert.equal(pass.verdict, 'pass', pass.reason)
  const release = await verified(artifacts, verifier, goodCriteria, goodTask.treeId, 'f4', { event: 'release' })
  assert.equal(release.verdict, 'pass', release.reason)
  assert.match(release.reason, new RegExp(`run: unit pass \\(reused ${pass.verdictId}\\), smoke pass \\(reused ${pass.verdictId}\\); skipped: install$`))
  void tree
})

// Item inst-1: a check's key is its definition, the toolchain and the tree of what its `paths` select, never the commit ID or the event
// (the release check of c5dac2a5 ran all 14 checks while the integration Work had passed 9 of them on the same content).
/** A repository whose first commit is the running release, then `a` (the candidate merge) and `b`, which adds only Markdown. */
function releaseWorld(yaml: string, extra: Record<string, string> = {}) {
  const repository = repo(yaml, { 'ok.txt': 'ok\n', 'package.json': '{"packageManager":"pnpm@1.0.0"}\n', ...extra })
  const sh = (...args: string[]) => git(repository, ...args)
  const running = sh('rev-parse', 'HEAD')
  const commit = (path: string) => {
    mkdirSync(join(repository, path, '..'), { recursive: true })
    writeFileSync(join(repository, path), `${path}\n`)
    sh('add', '.')
    sh('commit', '--quiet', '-m', path)
    return sh('rev-parse', 'HEAD')
  }
  const a = commit('src/a.ts')
  const b = commit('NOTES.md')
  return { repository, running, a, b }
}
/** Pins the checks from `commit` and verifies it for `event`, as a change from `parent` when given (a release from the running one). */
async function verifiedAt(
  artifacts: Artifacts,
  verifier: ReturnType<typeof requiredChecks>,
  repository: string,
  commit: string,
  attempt: string,
  event: 'merge_group' | 'release',
  parent?: string,
) {
  const tree = { ...(await snapshot(repository, commit)), ...(parent ? { parent } : {}) }
  const treeId = (await artifacts.put({ ...GIT_TREE_KIND, content: tree, classification: 'local-private', producer })).id
  const task = (
    await artifacts.put({ ...TASK_KIND, content: { instructions: 'x', base: treeId }, inputs: [treeId], classification: 'local-private', producer })
  ).id
  const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: task, operatorId: 't' })
  const result = await verifier.verify({
    workId: 'w',
    attemptId: `${RUN}-${attempt}`,
    stepId: 'checks',
    capability: 'code.required-checks',
    subject: task,
    criteria,
    event,
  })
  const verdictId = await putVerdict(artifacts, {
    subject: task,
    criteria,
    capability: 'code.required-checks',
    verifier: { ref: verifier.ref, version: verifier.version },
    verdict: result.verdict,
    reason: result.reason,
    evidence: result.evidence,
  })
  return { ...result, verdictId }
}

test('a pass recorded for merge_group on one commit is reused by a release run on another commit with the same selected tree; a check of the release event alone still runs', async () => {
  const yaml = `${REUSE}  - name: smoke-full\n    run: test -f ok.txt\n    paths: ["**", "!**/*.md"]\n    on: [merge_group, release]\n  - name: upgrade\n    run: test -f ok.txt\n    paths: ["**", "!**/*.md"]\n    on: [release]\n`
  const { repository, running, a, b } = releaseWorld(yaml, { 'pnpm-lock.yaml': 'lock: 1\n' })
  const artifacts = store()
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  const merged = await verifiedAt(artifacts, verifier, repository, a, 'i1', 'merge_group')
  assert.equal(merged.verdict, 'pass', merged.reason)
  assert.deepEqual(ranOf(merged.reason), ['install', 'unit', 'smoke', 'smoke-full'])
  const release = await verifiedAt(artifacts, verifier, repository, b, 'i2', 'release', running)
  assert.equal(release.verdict, 'pass', release.reason)
  for (const name of ['unit', 'smoke', 'smoke-full']) assert.match(release.reason, new RegExp(`${name} pass \\(reused ${merged.verdictId}\\)`), name)
  assert.match(
    release.reason,
    /run: install [\d.]+ s, unit pass \(reused [^)]+\), smoke pass \(reused [^)]+\), smoke-full pass \(reused [^)]+\), upgrade [\d.]+ s$/,
  )
})

test('a check that reads SYSTEM_CHECK_BASE (in its run, or in a file its run names) is reused only for the same base and commit', async () => {
  const yaml =
    'checks:\n  - name: impact\n    run: echo "$SYSTEM_CHECK_BASE"\n  - name: affected\n    run: sh tools/affected.sh\n  - name: plain\n    run: test -f ok.txt\n    paths: ["**", "!**/*.md"]\n'
  const { repository, running, a, b } = releaseWorld(yaml, { 'tools/affected.sh': 'git diff --name-only "${SYSTEM_CHECK_BASE}" HEAD\n' })
  const artifacts = store()
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  const merged = await verifiedAt(artifacts, verifier, repository, a, 'b1', 'merge_group')
  assert.equal(merged.verdict, 'pass', merged.reason)
  // Another base (the running release) and another commit: only `plain` is reused.
  const release = await verifiedAt(artifacts, verifier, repository, b, 'b2', 'release', running)
  assert.equal(release.verdict, 'pass', release.reason)
  assert.match(release.reason, /run: impact [\d.]+ s, affected [\d.]+ s, plain pass \(reused [^)]+\)$/)
  // The same commit against the same base again: all three are reused.
  const again = await verifiedAt(artifacts, verifier, repository, b, 'b3', 'release', running)
  assert.match(again.reason, /run: impact pass \(reused [^)]+\), affected pass \(reused [^)]+\), plain pass \(reused [^)]+\)$/)
})

test('inst-1: a check that reads the last release (origin/main, else main) is not reused once that release moved', async () => {
  const yaml = 'checks:\n  - name: rehearse\n    run: sh tools/rehearse.sh\n    paths: ["**", "!**/*.md"]\n'
  const { repository, running, a, b } = releaseWorld(yaml, { 'tools/rehearse.sh': 'git rev-parse --verify -q origin/main || git rev-parse main\n' })
  git(repository, 'branch', '-f', 'main', running)
  const artifacts = store()
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  assert.equal((await verifiedAt(artifacts, verifier, repository, a, 'r1', 'merge_group')).verdict, 'pass')
  // The same last release: the pass is reused by the release run.
  assert.match((await verifiedAt(artifacts, verifier, repository, b, 'r2', 'release', running)).reason, /rehearse pass \(reused [^)]+\)$/)
  // main moved: the rehearsal runs again.
  git(repository, 'branch', '-f', 'main', a)
  assert.match((await verifiedAt(artifacts, verifier, repository, b, 'r3', 'release', running)).reason, /run: rehearse [\d.]+ s$/)
})

test('w1: a check named deps with `setup: true` runs first and once, and is never reused; a later check is reused', async () => {
  const yaml =
    'checks:\n  - name: deps\n    setup: true\n    run: touch "$HOME/deps.done"\n  - name: later\n    run: test -f "$HOME/deps.done"\n    paths: ["**", "!**/*.md"]\n'
  const { repository, running, a, b } = releaseWorld(yaml)
  const artifacts = store()
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  const merged = await verifiedAt(artifacts, verifier, repository, a, 's1', 'merge_group')
  assert.equal(merged.verdict, 'pass', merged.reason)
  assert.deepEqual(ranOf(merged.reason), ['deps', 'later'])
  // Only Markdown changed: `later` is reused, so the setup check has nothing to set up and is skipped, not run for nothing.
  const release = await verifiedAt(artifacts, verifier, repository, b, 's2', 'release', running)
  assert.equal(release.verdict, 'pass', release.reason)
  assert.deepEqual(ranOf(release.reason), ['later'])
  assert.match(release.reason, /skipped: deps/)
})

test('w1: a file that declares `setup:` on one check does not read the names install and build as setup', async () => {
  const yaml =
    'parallel: 4\nchecks:\n  - name: install\n    run: "true"\n  - name: first\n    run: \'touch "$HOME/first.start"; ' +
    waitFor('second.start') +
    '\'\n  - name: second\n    run: \'touch "$HOME/second.start"; ' +
    waitFor('first.start') +
    '\'\n  - name: deps\n    setup: true\n    run: "true"\n'
  const { result } = await verifyChange(yaml, {}, true)
  // `first` and `second` need each other running: they start together only because `install` (declared nothing) is not a setup check.
  assert.equal(result.verdict, 'pass', result.reason)
})

test('w1: `reads: [release]` keys on the release commit without the text being in the run, and `reads: [base]` on the base; undeclared checks do not read either', async () => {
  const yaml =
    'checks:\n  - name: rehearse\n    run: sh tools/rehearse.sh\n    reads: [release]\n    paths: ["**", "!**/*.md"]\n  - name: impact\n    run: echo "$SYSTEM_CHECK_BASE"\n    reads: [base]\n  - name: unaware\n    run: echo "$SYSTEM_CHECK_BASE" origin/main\n    paths: ["**", "!**/*.md"]\n'
  const { repository, running, a, b } = releaseWorld(yaml, { 'tools/rehearse.sh': 'git rev-parse HEAD\n' })
  git(repository, 'branch', '-f', 'main', running)
  const artifacts = store()
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  assert.equal((await verifiedAt(artifacts, verifier, repository, a, 'x1', 'merge_group')).verdict, 'pass')
  // Another base and commit: `impact` runs again; `rehearse` (same last release) and `unaware` (declares nothing) are reused.
  assert.match(
    (await verifiedAt(artifacts, verifier, repository, b, 'x2', 'release', running)).reason,
    /run: rehearse pass \(reused [^)]+\), impact [\d.]+ s, unaware pass \(reused [^)]+\)$/,
  )
  // The last release moved: only `rehearse` runs again.
  git(repository, 'branch', '-f', 'main', a)
  assert.match(
    (await verifiedAt(artifacts, verifier, repository, b, 'x3', 'release', running)).reason,
    /run: rehearse [\d.]+ s, impact pass \(reused [^)]+\), unaware pass \(reused [^)]+\)$/,
  )
})

test('w1: timeoutSeconds has no ceiling, and the named-test bound is a documented default', () => {
  const parsed = parseChecksFile('checks:\n  - name: slow\n    run: x\n    timeoutSeconds: 7200\n')
  assert.ok('checks' in parsed && parsed.checks[0]!.timeoutSeconds === 7200, JSON.stringify(parsed))
  assert.ok(DEFAULT_NAMED_TEST_TIMEOUT_SECONDS > 300)
})

test('inDependencyOrder: a check declaring `setup: true` is a setup check whatever its name', async () => {
  const list = [{ name: 'a' }, { name: 'deps', setup: true }, { name: 'b' }]
  const order: string[] = []
  const gate = Promise.withResolvers<void>()
  const outcomes = inDependencyOrder(list, 8, async ({ name }) => {
    order.push(`start ${name}`)
    if (name === 'deps') await gate.promise
    order.push(`end ${name}`)
  })
  await new Promise((resolve) => setImmediate(resolve))
  assert.ok(!order.includes('start b'), order.join(', '))
  gate.resolve()
  await Promise.all(outcomes)
  assert.ok(order.indexOf('start b') > order.indexOf('end deps'))
})

// Item chk-par-2: `parallel: <n>` runs independent checks at the same time (make -j n). Each stub check shows the overlap itself:
// it touches its own start marker in the shared HOME and waits (bounded, 20 s) for its siblings' markers, so it passes only when they run at once.
const waitFor = (file: string) => `i=0; until [ -f "$HOME/${file}" ]; do i=$((i+1)); [ $i -gt 400 ] && { echo "no ${file}" >&2; exit 1; }; sleep 0.05; done`
const PARALLEL = `parallel: 3
checks:
  - name: a
    run: 'touch "$HOME/a.start"; ${waitFor('b.start')}'
  - name: b
    run: 'touch "$HOME/b.start"; ${waitFor('a.start')}'
  - name: install
    run: '${waitFor('a.start')}; touch "$HOME/install.done"'
  - name: build
    run: 'test -f "$HOME/install.done" && touch "$HOME/build.done"'
  - name: x
    run: 'test -f "$HOME/build.done" || exit 1; touch "$HOME/x.start"; ${waitFor('y.start')}; ${waitFor('z.start')}'
  - name: y
    run: 'test -f "$HOME/build.done" || exit 1; touch "$HOME/y.start"; ${waitFor('x.start')}; ${waitFor('z.start')}'
  - name: z
    run: 'test -f "$HOME/build.done" || exit 1; touch "$HOME/z.start"; ${waitFor('x.start')}; ${waitFor('y.start')}'
`

test('parallel: checks before the first setup check run alongside each other and install; the checks after build run at once; results come in file order', async () => {
  const { result, runs } = await verifyChange(PARALLEL, { 'NOTES.md': 'x\n' })
  assert.equal(result.verdict, 'pass', result.reason)
  assert.deepEqual(
    runs.map((run) => run.name),
    ['a', 'b', 'install', 'build', 'x', 'y', 'z'],
  )
  assert.deepEqual(ranOf(result.reason), ['a', 'b', 'install', 'build', 'x', 'y', 'z'])
})

test('parallel: the width caps the checks at once', async () => {
  // With width 2, z starts only when x or y has finished; x and y need each other running.
  const yaml = `parallel: 2
checks:
  - name: x
    run: 'touch "$HOME/x.start"; ${waitFor('y.start')}; touch "$HOME/x.done"'
  - name: y
    run: 'touch "$HOME/y.start"; ${waitFor('x.start')}; touch "$HOME/y.done"'
  - name: z
    run: 'test -f "$HOME/x.done" || test -f "$HOME/y.done"'
`
  const { result } = await verifyChange(yaml, {}, true)
  assert.equal(result.verdict, 'pass', result.reason)
})

test('parallel: a failing check cancels nothing, and the base re-run keeps its order: change, base, change, base', async () => {
  const { result, runs, commits, base } = await verifyChange('parallel: 4\nchecks:\n  - name: ok\n    run: "true"\n  - name: broken\n    run: "false"\n', {
    'NOTES.md': 'x\n',
  })
  assert.equal(result.verdict, 'inconclusive', result.reason)
  assert.deepEqual(commits, [commits[0], commits[0], base, base, commits[0], base, base])
  assert.deepEqual(
    runs.map((run) => run.name),
    ['ok', 'broken', 'ok', 'broken', 'broken', 'ok', 'broken'],
  )
  const failing = await verifyChange(
    'parallel: 4\nchecks:\n  - name: first\n    run: "false"\n  - name: second\n    run: "exit 3"\n  - name: third\n    run: "true"\n',
    {},
    true,
  )
  assert.equal(failing.result.verdict, 'fail')
  assert.match(failing.result.reason, /^failed: first \(exit 1\); second \(exit 3\)/)
  assert.deepEqual(
    failing.runs.map((run) => run.name),
    ['first', 'second', 'third'],
  )
})

test('parallel: a leftover already stopped by its check is not named again by the last sweep (it may still be exiting)', async () => {
  const home = mkdtempSync(join(tmpdir(), 'leftover-'))
  const xvfb = join(home, 'Xvfb')
  symlinkSync(execFileSync('sh', ['-c', 'command -v sleep'], { encoding: 'utf8' }).trim(), xvfb)
  const child = spawn(xvfb, ['120'], { env: { ...process.env, HOME: home, SYSTEM_CHECK_NAME: 'leaky' }, stdio: 'ignore' })
  try {
    while (!existsSync(`/proc/${child.pid}/comm`) || readFileSync(`/proc/${child.pid}/comm`, 'utf8').trim() !== 'Xvfb')
      await new Promise((done) => setImmediate(done))
    const stopped = new Set<number>()
    // A kill that has not taken effect yet: the process is still there when the last sweep looks.
    const slowKill = () => {}
    assert.deepEqual(stopLeftovers(home, 'leaky', stopped, slowKill), [`Xvfb pid ${child.pid}`])
    assert.deepEqual(stopLeftovers(home, undefined, stopped, slowKill), [])
  } finally {
    child.kill('SIGKILL')
    rmSync(home, { recursive: true, force: true })
  }
})

test('parallel: a leftover is named for the check that started it, not for one that finished while it ran', async () => {
  const yaml = `parallel: 2
checks:
  - name: leaky
    run: 'ln -s "$(command -v sleep)" Xvfb && setsid ./Xvfb 120 >/dev/null 2>&1 & until [ "$(cat /proc/$!/comm 2>/dev/null)" = Xvfb ]; do sleep 0.05; done; touch "$HOME/leaked"; ${waitFor('clean.done')}'
  - name: clean
    run: '${waitFor('leaked')}; touch "$HOME/clean.done"'
`
  let leftover = 0
  try {
    const { result } = await verifyChange(yaml, {}, true)
    assert.equal(result.verdict, 'fail', result.reason)
    assert.match(result.reason, /^failed: leaky \(left running: Xvfb pid \d+\)$/)
    leftover = Number(/Xvfb pid (\d+)/.exec(result.reason)![1])
  } finally {
    if (leftover)
      try {
        process.kill(leftover, 'SIGKILL')
      } catch {
        /* stopped */
      }
  }
})

test('parallel: an integer from 1 to 16, pinned in checks@1 only when the file sets it', async () => {
  for (const bad of ['0', '17', '1.5', 'two']) assert.ok('problem' in parseChecksFile(`parallel: ${bad}\nchecks:\n  - name: a\n    run: x\n`), bad)
  const parsed = parseChecksFile('parallel: 4\nchecks:\n  - name: a\n    run: x\n')
  assert.ok(!('problem' in parsed) && parsed.parallel === 4)
  const artifacts = store()
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  const pinnedOf = async (yaml: string) => {
    const read = artifacts.get(
      await verifier.criteria({
        capability: 'code.required-checks',
        name: 'repo-checks-v1',
        input: (await taskOn(artifacts, repo(yaml))).task,
        operatorId: 't',
      }),
    )
    return read.state === 'stored' ? (read.envelope.content as { parallel?: number }) : undefined
  }
  assert.equal((await pinnedOf('parallel: 3\nchecks:\n  - name: a\n    run: x\n'))?.parallel, 3)
  assert.ok(!('parallel' in (await pinnedOf(CHECKS))!))
})

test('inDependencyOrder: width 1 starts each check after the one before; a check waits for the setup checks before it; a throw starts nothing more', async () => {
  const list = ['docs', 'install', 'lint', 'build', 'unit', 'smoke'].map((name) => ({ name }))
  const trace = async (width: number, fail?: string) => {
    const events: string[] = []
    const gates = new Map(list.map(({ name }) => [name, Promise.withResolvers<void>()]))
    const outcomes = inDependencyOrder(list, width, async ({ name }) => {
      events.push(`start ${name}`)
      await gates.get(name)!.promise
      events.push(`end ${name}`)
      if (name === fail) throw new Error(`${name} threw`)
      return name
    })
    // Let every check that may start start, then end them one by one in list order.
    for (const { name } of list) {
      await new Promise((resolve) => setImmediate(resolve))
      gates.get(name)!.resolve()
    }
    const settled = await Promise.all(outcomes)
    return { events, settled: settled.map((s) => (s.status === 'fulfilled' ? s.value : (s.reason as Error).message)) }
  }
  const one = await trace(1)
  assert.deepEqual(
    one.events,
    list.flatMap(({ name }) => [`start ${name}`, `end ${name}`]),
  )
  assert.deepEqual(
    one.settled,
    list.map(({ name }) => name),
  )
  const wide = await trace(8)
  // docs and install start at once; lint waits for install, unit and smoke for build.
  assert.deepEqual(wide.events.slice(0, 2), ['start docs', 'start install'])
  assert.ok(wide.events.indexOf('start lint') > wide.events.indexOf('end install'))
  assert.ok(wide.events.indexOf('start build') > wide.events.indexOf('end install'))
  for (const name of ['unit', 'smoke']) assert.ok(wide.events.indexOf(`start ${name}`) > wide.events.indexOf('end build'), name)
  const thrown = await trace(8, 'install')
  assert.ok(!thrown.events.some((event) => /start (lint|build|unit|smoke)/.test(event)), thrown.events.join(', '))
  assert.deepEqual(thrown.settled, ['docs', 'install threw', 'install threw', 'install threw', 'install threw', 'install threw'])
})

test('basetip-1: a merge that fails a check runs "the base fails it too" on the base tip, not the pinned commit', async () => {
  const artifacts = store()
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  const yaml = 'checks:\n  - name: check\n    run: grep -qx good base.txt && grep -qx good mine.txt\n'
  let attempt = 0
  const runMerge = async (pinnedFiles: Record<string, string>, tipFiles: Record<string, string>, changeFiles: Record<string, string>) => {
    const origin = makeRepo({ tmp: root, branch: 'dev', remote: true, files: { '.system/checks.yaml': yaml, ...pinnedFiles } })
    const { task, tree } = await taskOn(artifacts, origin.dir)
    const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v2', input: task, operatorId: 't' })
    const subject = await change(artifacts, origin.dir, tree.commit, changeFiles)
    const other = origin.clone('other')
    other.commit('move tip', tipFiles)
    other.git('push', '-q', 'origin', 'dev')
    const tip = other.git('rev-parse', 'HEAD')
    const result = await verifier.verify({
      workId: 'w',
      attemptId: `${RUN}-basetip-${attempt++}`,
      stepId: 'checks',
      capability: 'code.required-checks',
      subject,
      criteria,
      event: 'pull_request',
      merge: true,
    })
    const runs = result.evidence.flatMap((id) => {
      const run = artifacts.content<CheckRun>(id, CHECK_RUN_KIND.kind)
      return run ? [run] : []
    })
    return { result, tip, pinned: tree.commit, runs }
  }

  // Pinned commit fails, tip passes, merge fails (change broke mine.txt): verdict must be fail, not inconclusive.
  const fixedOnTip = await runMerge({ 'base.txt': 'bad\n', 'mine.txt': 'good\n' }, { 'base.txt': 'good\n' }, { 'mine.txt': 'bad\n' })
  assert.equal(fixedOnTip.result.verdict, 'fail', fixedOnTip.result.reason)
  assert.ok(
    fixedOnTip.runs.some((r) => r.commit === fixedOnTip.tip),
    'base check ran on tip',
  )
  assert.ok(!fixedOnTip.runs.some((r) => r.commit === fixedOnTip.pinned), 'base check did not run on pinned commit')

  // Tip fails too: verdict stays inconclusive, and reason names the tip commit.
  const brokenOnTip = await runMerge({ 'base.txt': 'good\n', 'mine.txt': 'good\n' }, { 'base.txt': 'bad\n' }, { 'notes.txt': 'x\n' })
  assert.equal(brokenOnTip.result.verdict, 'inconclusive', brokenOnTip.result.reason)
  assert.ok(brokenOnTip.result.reason.includes(`(base ${brokenOnTip.tip})`), brokenOnTip.result.reason)
  assert.ok(
    brokenOnTip.runs.some((r) => r.commit === brokenOnTip.tip),
    'base check ran on tip',
  )
  assert.ok(!brokenOnTip.runs.some((r) => r.commit === brokenOnTip.pinned), 'base check did not run on pinned commit')
})

test('reopentip-1: a failing merge verdict names the tip as its base; a failing change checked alone names none', async () => {
  const artifacts = store()
  const verifier = requiredChecks({ artifacts, spawner: processSpawner })
  const yaml = 'checks:\n  - name: check\n    run: grep -qx good mine.txt\n'
  const origin = makeRepo({ tmp: root, branch: 'dev', remote: true, files: { '.system/checks.yaml': yaml, 'mine.txt': 'good\n' } })
  const { task, tree } = await taskOn(artifacts, origin.dir)
  const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v2', input: task, operatorId: 't' })
  const subject = await change(artifacts, origin.dir, tree.commit, { 'mine.txt': 'bad\n' })
  const run = (merge: boolean, n: number) =>
    verifier.verify({
      workId: 'w',
      attemptId: `${RUN}-reopentip-${n}`,
      stepId: 'checks',
      capability: 'code.required-checks',
      subject,
      criteria,
      event: 'pull_request',
      merge,
    })
  const alone = await run(false, 0)
  assert.equal(alone.verdict, 'fail', alone.reason)
  assert.equal(alone.base, undefined)
  const other = origin.clone('other')
  other.commit('move tip', { 'other.txt': 'x\n' })
  other.git('push', '-q', 'origin', 'dev')
  const tip = other.git('rev-parse', 'HEAD')
  const merged = await run(true, 1)
  assert.equal(merged.verdict, 'fail', merged.reason)
  assert.ok(merged.base, 'the failing merge names its base')
  assert.equal(artifacts.requireContent<GitTreeContent>(merged.base!, GIT_TREE_KIND.kind).commit, tip)
})

test('items check is selected by YAML/schema/tool changes and not by STATUS.md', async () => {
  const { readFileSync } = await import('node:fs')
  const { parse } = await import('yaml')
  const { checksFileSchema } = await import('../../work/src/checks-file.ts')
  const { checkSelected: selected } = await import('@system/work/contract')
  const own = checksFileSchema.parse(parse(readFileSync(new URL('../../../.system/checks.yaml', import.meta.url), 'utf8')))
  assert.ok(!own.checks.some((c) => c.name === 'statusmd'))
  const items = own.checks.find((c) => c.name === 'items')!
  assert.equal(items.run, 'node packages/work/bin/check-items.ts')
  assert.deepEqual(items.reads, ['base'])
  assert.equal(items.preflight, true)
  for (const touched of [
    '.system/items/i-1.yaml',
    '.system/item.schema.json',
    'packages/work/bin/check-items.ts',
    'packages/work/src/anchors.ts',
    'packages/work/src/item.ts',
    '.system/checks.yaml',
  ])
    assert.ok(selected(items, [touched], 'release'), touched)
  assert.ok(!selected(items, ['STATUS.md'], 'release'))
  assert.ok(!selected(items, ['packages/work/src/status-parse.ts'], 'release'))
})
