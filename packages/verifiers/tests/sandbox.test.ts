/**
 * The checks of `code.required-checks` run in DSH's Sandbox (Item sbx-6); those of `release.install-check` do not (Item sbx-7): the check's worktree and scratch home are
 * writable, the passwd home and `$DSH_HOME/system` are hidden, the network is kept. Real bubblewrap, a real git repository, a real process.
 */
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir, userInfo } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { memoryArtifacts } from '../../testing/support/memory.ts'
import { localSandbox } from '../../testing/support/local-sandbox.ts'
import { layerSkip } from '../../testing/support/layer-gate.ts'
import { processSpawner } from '../../testing/support/process.ts'
import { makeRepo } from '../../testing/support/repo.ts'
import { GIT_TREE_KIND, TASK_KIND, VERDICT_KIND, gitTreeSchema, putVerdict, snapshot, taskSchema, verdictSchema } from '@system/work'
import { z } from 'zod'
import { CHECKS_KIND, CHECK_RUN_KIND, checkRunSchema, checksSchema, requiredChecks } from '../src/checks.ts'
import { scratchOf } from '../src/check-run.ts'
import { envBinds } from '../src/confine.ts'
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

const store = () =>
  memoryArtifacts(
    { ...TASK_KIND, content: taskSchema },
    { ...GIT_TREE_KIND, content: gitTreeSchema },
    { ...CHECKS_KIND, content: checksSchema },
    { ...CHECK_RUN_KIND, content: checkRunSchema },
    { ...VERDICT_KIND, content: verdictSchema },
  ).artifacts

function repo(yaml: string): string {
  return makeRepo({ tmp: root, files: { '.system/checks.yaml': yaml } }).dir
}

async function taskOn(artifacts: ReturnType<typeof store>, repository: string) {
  const treeId = (await artifacts.put({ ...GIT_TREE_KIND, content: await snapshot(repository), classification: 'local-private', producer })).id
  const task = (
    await artifacts.put({ ...TASK_KIND, content: { instructions: 'x', base: treeId }, inputs: [treeId], classification: 'local-private', producer })
  ).id
  return { task, treeId }
}

const READ = () => `checks:\n  - name: reads-state\n    run: cat ${join(state, 'credentials', 'TOKEN')}\n`

test('a required check that reads the Host state fails in the Sandbox, and passes without it', { skip }, async () => {
  const artifacts = store()
  const { task, treeId } = await taskOn(artifacts, repo(READ()))
  const open = requiredChecks({ artifacts, spawner: processSpawner })
  const criteria = await open.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: task, operatorId: 't' })
  const request = { workId: 'w', attemptId: `${RUN}-open`, stepId: 'checks', capability: 'code.required-checks', subject: treeId, criteria }
  assert.equal((await open.verify(request)).verdict, 'pass', 'the file is readable outside the Sandbox')
  const confined = requiredChecks({ artifacts, spawner: processSpawner, sandbox: () => localSandbox() })
  const result = await confined.verify({ ...request, attemptId: `${RUN}-confined` })
  assert.equal(result.verdict, 'fail', result.reason)
  assert.match(result.reason, /reads-state/)
  const run = artifacts.get(result.evidence[0]!)
  assert.ok(run.state === 'stored' && !(run.envelope.content as { stdoutTail: string }).stdoutTail.includes('ghp_secret'))
})

test('a required check still writes its worktree and scratch home inside the Sandbox', { skip }, async () => {
  const artifacts = store()
  const { task, treeId } = await taskOn(
    artifacts,
    repo('checks:\n  - name: writes\n    run: echo x > made.txt && echo y > "$HOME/made.txt" && git status --short\n'),
  )
  const verifier = requiredChecks({ artifacts, spawner: processSpawner, sandbox: () => localSandbox() })
  const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: task, operatorId: 't' })
  const result = await verifier.verify({ workId: 'w', attemptId: `${RUN}-w`, stepId: 'checks', capability: 'code.required-checks', subject: treeId, criteria })
  assert.equal(result.verdict, 'pass', result.reason)
})

test('a check sees the paths checkEnv names: read-only, writable only by name in checkWritable (Item sbxenv-1)', { skip }, async () => {
  const tool = mkdtempSync(join(root, 'tool-'))
  const cache = mkdtempSync(join(root, 'cache-'))
  writeFileSync(join(tool, 'data.txt'), 'toolchain')
  const artifacts = store()
  const yaml =
    'checks:\n  - name: reads\n    run: test "$(cat "$TOOL_HOME/data.txt")" = toolchain\n' +
    '  - name: writes-ro\n    run: if echo x > "$TOOL_HOME/new.txt"; then exit 1; fi\n' +
    '  - name: writes-rw\n    run: echo x > "$CACHE_DIR/new.txt" && test -f "$CACHE_DIR/new.txt"\n'
  const { task, treeId } = await taskOn(artifacts, repo(yaml))
  const run = async (checkWritable: string[], id: string) => {
    const verifier = requiredChecks({
      artifacts,
      spawner: processSpawner,
      sandbox: () => localSandbox(),
      checkEnv: { TOOL_HOME: tool, CACHE_DIR: cache },
      checkWritable,
    })
    const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: task, operatorId: 't' })
    return verifier.verify({ workId: 'w', attemptId: `${RUN}-${id}`, stepId: 'checks', capability: 'code.required-checks', subject: treeId, criteria })
  }
  const denied = await run([], 'env-ro')
  assert.equal(denied.verdict, 'fail', denied.reason)
  assert.match(denied.reason, /writes-rw/)
  assert.doesNotMatch(denied.reason, /reads|writes-ro/)
  const granted = await run(['CACHE_DIR'], 'env-rw')
  assert.equal(granted.verdict, 'pass', granted.reason)
})

test('a checkEnv path under $DSH_HOME/system is an error naming it; the home or a path holding it is left unbound; a checkWritable name outside checkEnv is refused', async () => {
  const artifacts = store()
  const { task, treeId } = await taskOn(artifacts, repo('checks:\n  - name: ran\n    run: "true"\n'))
  const bad = [join(state, 'credentials')]
  for (const [i, value] of bad.entries()) {
    const verifier = requiredChecks({ artifacts, spawner: processSpawner, sandbox: () => localSandbox(), checkEnv: { TOOL_HOME: value } })
    const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: task, operatorId: 't' })
    const result = await verifier.verify({
      workId: 'w',
      attemptId: `${RUN}-bad${i}`,
      stepId: 'checks',
      capability: 'code.required-checks',
      subject: treeId,
      criteria,
    })
    assert.equal(result.verdict, 'error')
    assert.match(result.reason, /TOOL_HOME/)
  }
  assert.throws(() => requiredChecks({ artifacts, spawner: processSpawner, checkEnv: { A: '/x' }, checkWritable: ['B'] }), /checkWritable/)
})

test('a checkEnv value that is the home, the Host state or $DSH_HOME, or holds one of them, is left unbound (Item sbxenv-5)', async () => {
  for (const [i, value] of [userInfo().homedir, dirname(userInfo().homedir), state, join(root, 'dsh'), '/'].entries()) {
    const policies: Policy[] = []
    const result = await verifyWith(RAN, `unb${i}`, { sandbox: recording(policies), checkEnv: { TOOL_HOME: value } })
    assert.equal(result.verdict, 'pass', `${value}: ${result.reason}`)
    assert.ok(!bound(policies[0]!).includes(value), value)
  }
})

const verifyWith = async (yaml: string, id: string, options: Record<string, unknown>) => {
  const artifacts = store()
  const { task, treeId } = await taskOn(artifacts, repo(yaml))
  const verifier = requiredChecks({ artifacts, spawner: processSpawner, sandbox: () => localSandbox(), ...options })
  const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: task, operatorId: 't' })
  return verifier.verify({ workId: 'w', attemptId: `${RUN}-${id}`, stepId: 'checks', capability: 'code.required-checks', subject: treeId, criteria })
}
const RAN = 'checks:\n  - name: ran\n    run: "true"\n'

test('a checkEnv value is read by its real path: a link to the state or inside it is an error (Item sbxenv-2)', async () => {
  const links = [[join(root, 'link-credentials'), join(state, 'credentials')]] as const
  for (const [i, [link, target]] of links.entries()) {
    symlinkSync(target, link)
    const result = await verifyWith(RAN, `lk${i}`, { checkEnv: { TOOL_HOME: link } })
    assert.equal(result.verdict, 'error', link)
    assert.match(result.reason, /TOOL_HOME/)
  }
})

test('a checkWritable name whose value is not an absolute path that exists is an error naming it (Item sbxenv-2)', async () => {
  for (const [i, value] of ['relative/cache', join(root, 'no-such-cache')].entries()) {
    const result = await verifyWith(RAN, `nw${i}`, { checkEnv: { CACHE: value }, checkWritable: ['CACHE'] })
    assert.equal(result.verdict, 'error')
    assert.match(result.reason, /CACHE/)
  }
})

test('a path named twice is bound once, writable when any name is writable (Item sbxenv-2)', { skip }, async () => {
  const cache = mkdtempSync(join(root, 'twice-'))
  const alias = join(root, `alias-${RUN}`)
  symlinkSync(cache, alias)
  const yaml = 'checks:\n  - name: writes\n    run: echo x > "$A/new.txt"\n'
  const result = await verifyWith(yaml, 'twice', { checkEnv: { A: cache, B: alias }, checkWritable: ['B'] })
  assert.equal(result.verdict, 'pass', result.reason)
})

test('a Sandbox that is not mounted, or enforces less than full, is an error of cause load: the check never runs unconfined', async () => {
  const artifacts = store()
  const { task, treeId } = await taskOn(artifacts, repo('checks:\n  - name: ran\n    run: "true"\n'))
  const criteria = await requiredChecks({ artifacts, spawner: processSpawner }).criteria({
    capability: 'code.required-checks',
    name: 'repo-checks-v1',
    input: task,
    operatorId: 't',
  })
  const request = { workId: 'w', attemptId: `${RUN}-load`, stepId: 'checks', capability: 'code.required-checks', subject: treeId, criteria }
  const none = await requiredChecks({ artifacts, spawner: processSpawner, sandbox: () => undefined }).verify(request)
  assert.deepEqual([none.verdict, none.cause], ['error', 'load'])
  const partial = await requiredChecks({
    artifacts,
    spawner: processSpawner,
    sandbox: () => ({ confine: async (argv) => ({ argv: [...argv], enforcement: 'partial' }) }),
  }).verify(request)
  assert.deepEqual([partial.verdict, partial.cause], ['error', 'load'])
  assert.match(partial.reason, /partial/)
})

test("an afterInstall check runs outside the Sandbox: it reads the install's current link and asks a Host on a socket under $DSH_HOME (Item sbx-7)", {
  skip,
}, async () => {
  const install = mkdtempSync(join(root, 'install-'))
  mkdirSync(join(install, 'releases', 'r1'), { recursive: true })
  symlinkSync(join(install, 'releases', 'r1'), join(install, 'current'))
  const was7 = process.env.SYSTEM_INSTALL
  process.env.SYSTEM_INSTALL = install
  // A short $DSH_HOME: a socket path is limited to about 100 bytes.
  const dsh = mkdtempSync('/tmp/sbx7-')
  const wasDsh = process.env.DSH_HOME
  process.env.DSH_HOME = dsh
  mkdirSync(join(dsh, 'system', 'credentials'), { recursive: true })
  writeFileSync(join(dsh, 'system', 'credentials', 'TOKEN'), 'ghp_secret')
  const sock = join(dsh, 'system', 'host.sock')
  const server = createServer((c) => c.end('pong\n'))
  await new Promise<void>((resolve) => server.listen(sock, resolve))
  try {
    const bin = mkdtempSync(join(root, 'bin-'))
    writeFileSync(
      join(bin, 'system'),
      `#!/bin/sh\nreadlink "$SYSTEM_INSTALL/current" >/dev/null || { echo "system: no release is current under $SYSTEM_INSTALL/current" >&2; exit 1; }\nexec node -e 'require("net").connect(process.argv[1]).on("data", (d) => { process.stdout.write(d); process.exit(0) }).on("error", () => process.exit(2))' "$DSH_HOME/system/host.sock"\n`,
    )
    chmodSync(join(bin, 'system'), 0o755)
    const artifacts = store()
    const yaml = `checks:\n  - name: noop\n    run: "true"\nafterInstall:\n  - name: pings\n    run: test "$(system ping)" = pong\n  - name: reads-state\n    run: cat ${join(dsh, 'system', 'credentials', 'TOKEN')}\n`
    const { task, treeId } = await taskOn(artifacts, repo(yaml))
    const verifier = installCheck(artifacts, processSpawner, bin)
    const criteria = await verifier.criteria({ capability: 'release.install-check', name: INSTALL_CHECK_V1, input: task, operatorId: 't' })
    const result = await verifier.verify({
      workId: 'w',
      attemptId: `${RUN}-i`,
      stepId: 'install',
      capability: 'release.install-check',
      subject: treeId,
      criteria,
    })
    assert.equal(result.verdict, 'pass', result.reason)
  } finally {
    server.close()
    process.env.DSH_HOME = wasDsh
    rmSync(dsh, { recursive: true, force: true })
    if (was7 === undefined) delete process.env.SYSTEM_INSTALL
    else process.env.SYSTEM_INSTALL = was7
  }
})

/** Runs the checks without bubblewrap: a Sandbox that reports `full` and wraps nothing. */
const passthrough = () => ({ confine: async (argv: string[]) => ({ argv: [...argv], enforcement: 'full' as const }) })

test('a checkEnv value inside SYSTEM_INSTALL is an error naming it, read-only or writable; the install directory itself is left unbound (Item sbxenv-3, sbxenv-5)', async () => {
  const install = mkdtempSync(join(root, 'install-'))
  mkdirSync(join(install, 'releases', 'r1'), { recursive: true })
  writeFileSync(join(install, 'profile.yml'), 'x: 1\n')
  const link = join(root, `link-install-${RUN}`)
  symlinkSync(install, link)
  const was = process.env.SYSTEM_INSTALL
  process.env.SYSTEM_INSTALL = install
  try {
    const cases: [string, Record<string, unknown>][] = [
      [join(install, 'releases', 'r1'), {}],
      [join(install, 'profile.yml'), {}],
      [join(install, 'releases', 'r1'), { checkWritable: ['TOOL_HOME'] }],
      [join(link, 'releases', 'r1'), {}],
    ]
    for (const [i, [value, extra]] of cases.entries()) {
      const result = await verifyWith(RAN, `inst${i}`, { sandbox: passthrough, checkEnv: { TOOL_HOME: value }, ...extra })
      assert.equal(result.verdict, 'error', value)
      assert.match(result.reason, /TOOL_HOME/)
    }
  } finally {
    if (was === undefined) delete process.env.SYSTEM_INSTALL
    else process.env.SYSTEM_INSTALL = was
  }
})

test('a file-valued checkEnv is bound read-only, or writable by name (Item sbxenv-3)', { skip }, async () => {
  const dir = mkdtempSync(join(root, 'files-'))
  const config = join(dir, 'config.toml')
  const log = join(dir, 'log.txt')
  writeFileSync(config, 'a = 1\n')
  writeFileSync(log, 'start\n')
  const yaml =
    'checks:\n  - name: file\n    run: test "$(cat "$CONFIG_FILE")" = "a = 1" || exit 2; if echo x >> "$CONFIG_FILE"; then exit 1; fi; echo y >> "$LOG_FILE"\n'
  const result = await verifyWith(yaml, 'files', { checkEnv: { CONFIG_FILE: config, LOG_FILE: log }, checkWritable: ['LOG_FILE'] })
  assert.equal(result.verdict, 'pass', result.reason)
  const ro = await verifyWith('checks:\n  - name: file\n    run: echo y >> "$LOG_FILE"\n', 'files-ro', { checkEnv: { LOG_FILE: log } })
  assert.equal(ro.verdict, 'fail', ro.reason)
})

test('a checkEnv value that is an absolute string but no path that exists is left unbound, not refused (Item sbxenv-4)', async () => {
  const policies: Policy[] = []
  for (const [i, value] of ['/a:/b', join(root, `made-by-a-check-${RUN}`)].entries()) {
    const result = await verifyWith(RAN, `unbound${i}`, { sandbox: recording(policies), checkEnv: { SOME_LIST: value } })
    assert.equal(result.verdict, 'pass', result.reason)
    assert.ok(!bound(policies[i]!).includes(value), value)
  }
})

test('a value bound read-only that lies in a checkWritable path is an error naming it (Item sbxenv-4)', async () => {
  const cache = mkdtempSync(join(root, 'rw-'))
  const inner = join(cache, 'inner')
  mkdirSync(inner)
  const result = await verifyWith(RAN, 'inside', { sandbox: passthrough, checkEnv: { CACHE_DIR: cache, INNER_THING: inner }, checkWritable: ['CACHE_DIR'] })
  assert.equal(result.verdict, 'error', result.reason)
  assert.match(result.reason, /INNER_THING/)
})

type Policy = { workspaceRoot: string; additionalWritableRoots: string[]; readOnlyRoots: string[]; writableFiles: string[] }
/** A Sandbox that wraps nothing and keeps the policy it was given. */
const recording = (policies: Policy[]) => () => ({
  confine: async (argv: string[], policy: unknown) => {
    policies.push(structuredClone(policy) as Policy)
    return { argv: [...argv], enforcement: 'full' as const }
  },
})
/** Every path the policy binds, whatever its mode. */
const bound = (p: Policy) => [...p.readOnlyRoots, ...p.additionalWritableRoots, ...p.writableFiles]

test('the checks of one verification bind the paths of the pre-flight: a value a check creates later stops nothing (Item sbxenv-5)', async () => {
  const cache = mkdtempSync(join(root, 'later-rw-'))
  const later = join(cache, 'later')
  const yaml = 'checks:\n  - name: first\n    run: mkdir "$LATER"\n  - name: second\n    run: test -d "$LATER"\n'
  const result = await verifyWith(yaml, 'later', { sandbox: passthrough, checkEnv: { CACHE_DIR: cache, LATER: later }, checkWritable: ['CACHE_DIR'] })
  assert.equal(result.verdict, 'pass', result.reason)
})

test('a writable bind inside a writable bind is an error naming it (Item sbxenv-5)', async () => {
  const outer = mkdtempSync(join(root, 'wio-'))
  const inner = join(outer, 'inner')
  mkdirSync(inner)
  const result = await verifyWith(RAN, 'wiw', {
    sandbox: passthrough,
    checkEnv: { OUTER_DIR: outer, INNER_DIR: inner },
    checkWritable: ['OUTER_DIR', 'INNER_DIR'],
  })
  assert.equal(result.verdict, 'error', result.reason)
  assert.match(result.reason, /INNER_DIR/)
})

test('each bound path is given to the Sandbox once, with its mode (Item sbxenv-5)', async () => {
  const cache = mkdtempSync(join(root, 'once-'))
  const alias = join(root, `once-alias-${RUN}`)
  symlinkSync(cache, alias)
  const tool = mkdtempSync(join(root, 'once-tool-'))
  const file = join(tool, 'f.txt')
  writeFileSync(file, 'x')
  const policies: Policy[] = []
  const result = await verifyWith(RAN, 'once', { sandbox: recording(policies), checkEnv: { A: cache, B: alias, T: tool, F: file }, checkWritable: ['B'] })
  assert.equal(result.verdict, 'pass', result.reason)
  const p = policies[0]!
  assert.deepEqual(
    p.additionalWritableRoots.filter((x) => x === cache),
    [cache],
  )
  assert.equal(p.readOnlyRoots.filter((x) => x === tool).length, 1)
  assert.equal(p.readOnlyRoots.filter((x) => x === cache).length, 0)
  assert.equal(p.readOnlyRoots.filter((x) => x === file).length, 1)
})

test('a pass made while a path was writable is not reused once it is not, in one store (Item sbxenv-3)', async () => {
  const cache = mkdtempSync(join(root, 'reuse-'))
  const artifacts = store()
  const { task, treeId } = await taskOn(artifacts, repo(RAN))
  const run = async (checkWritable: string[], id: string) => {
    const verifier = requiredChecks({ artifacts, spawner: processSpawner, sandbox: passthrough, checkEnv: { CACHE_DIR: cache }, checkWritable })
    const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: task, operatorId: 't' })
    const result = await verifier.verify({
      workId: 'w',
      attemptId: `${RUN}-${id}`,
      stepId: 'checks',
      capability: 'code.required-checks',
      subject: treeId,
      criteria,
    })
    await putVerdict(artifacts, {
      subject: treeId,
      criteria,
      capability: 'code.required-checks',
      verifier: { ref: verifier.ref, version: verifier.version },
      verdict: result.verdict,
      reason: result.reason,
      evidence: result.evidence,
    })
    return result
  }
  assert.equal((await run(['CACHE_DIR'], 'ru1')).verdict, 'pass')
  assert.match((await run(['CACHE_DIR'], 'ru2')).reason, /reused/, 'the same names reuse the pass')
  assert.doesNotMatch((await run([], 'ru3')).reason, /reused/, 'without checkWritable the pass is not reused')
})

// The release before reads `check-run@1` with this schema (`git show 7176d3aebcfe:packages/verifiers/src/checks.ts`): strict, so a field it does not know breaks it.
const releaseBeforeSchema = z
  .object({
    name: z.string(),
    run: z.string(),
    commit: z.string(),
    exitCode: z.number().int().nullable(),
    signal: z.string().nullable(),
    timedOut: z.boolean(),
    leftovers: z.array(z.string()).optional(),
    checkEnv: z.array(z.string()).optional(),
    nodeVersion: z.string().optional(),
    nodePath: z.string().optional(),
    pnpmVersion: z.string().optional(),
    key: z.string().optional(),
    durationMs: z.number().int().nonnegative(),
    stdoutTail: z.string(),
    stderrTail: z.string(),
  })
  .strict()

test("a check-run this release writes under checkWritable omits checkWritable and parses with the release before's schema (Item sbxenv-3, N-1)", async () => {
  const cache = mkdtempSync(join(root, 'n1-'))
  const artifacts = store()
  const { task, treeId } = await taskOn(artifacts, repo(RAN))
  const verifier = requiredChecks({ artifacts, spawner: processSpawner, sandbox: passthrough, checkEnv: { CACHE_DIR: cache }, checkWritable: ['CACHE_DIR'] })
  const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: task, operatorId: 't' })
  const result = await verifier.verify({ workId: 'w', attemptId: `${RUN}-n1`, stepId: 'checks', capability: 'code.required-checks', subject: treeId, criteria })
  assert.equal(result.verdict, 'pass', result.reason)
  const record = artifacts.get(result.evidence[0]!)
  assert.ok(record.state === 'stored')
  releaseBeforeSchema.parse(record.envelope.content)
})

test('a checkEnv value at <state>/..cred or <writable>/..data/inner is refused (Item sbxenv-6)', async () => {
  const dotCred = join(state, '..cred')
  mkdirSync(dotCred, { recursive: true })
  const credResult = await verifyWith(RAN, 'dot-cred', { sandbox: passthrough, checkEnv: { TOOL_HOME: dotCred } })
  assert.equal(credResult.verdict, 'error', credResult.reason)
  assert.match(credResult.reason, /TOOL_HOME/)

  const cache = mkdtempSync(join(root, 'rw-dot-'))
  const inner = join(cache, '..data', 'inner')
  mkdirSync(inner, { recursive: true })
  const innerResult = await verifyWith(RAN, 'dot-inner', {
    sandbox: passthrough,
    checkEnv: { CACHE_DIR: cache, INNER_THING: inner },
    checkWritable: ['CACHE_DIR'],
  })
  assert.equal(innerResult.verdict, 'error', innerResult.reason)
  assert.match(innerResult.reason, /INNER_THING/)
})

test('a bind inside the workspace gives cause load, and one holding tmpdir() or the verified repository is left unbound (Item sbxenv-6, sbxenv-7)', async () => {
  const wsId = `${RUN}-ws-bind`
  const wsSub = join(scratchOf(wsId), '..sub')
  mkdirSync(wsSub, { recursive: true })
  try {
    const wsResult = await verifyWith(RAN, 'ws-bind', { sandbox: passthrough, checkEnv: { WS_SUB: wsSub } })
    assert.deepEqual([wsResult.verdict, wsResult.cause], ['error', 'load'], wsResult.reason)
  } finally {
    rmSync(scratchOf(wsId), { recursive: true, force: true })
  }

  const savedDsh = process.env.DSH_HOME
  const savedInstall = process.env.SYSTEM_INSTALL
  // root is under tmpdir() and HOME may equal TMPDIR inside an Attempt, so point DSH_HOME and SYSTEM_INSTALL outside tmpdir().
  process.env.DSH_HOME = '/nonexistent-dsh-home-for-sbxenv-6'
  process.env.SYSTEM_INSTALL = '/nonexistent-install-for-sbxenv-6'
  try {
    const policies: Policy[] = []
    const tmpResult = await verifyWith(RAN, 'tmp-bind', { sandbox: recording(policies), checkEnv: { TMP_ROOT: tmpdir() } })
    assert.equal(tmpResult.verdict, 'pass', tmpResult.reason)
    assert.ok(!bound(policies[0]!).includes(realpathSync(tmpdir())))
  } finally {
    if (savedDsh === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = savedDsh
    if (savedInstall === undefined) delete process.env.SYSTEM_INSTALL
    else process.env.SYSTEM_INSTALL = savedInstall
  }

  const repoParent = mkdtempSync(join(root, 'repos-'))
  const repoDir = makeRepo({ tmp: repoParent, files: { '.system/checks.yaml': RAN } }).dir
  const artifacts = store()
  const { task, treeId } = await taskOn(artifacts, repoDir)
  const policies: Policy[] = []
  const verifier = requiredChecks({ artifacts, spawner: processSpawner, sandbox: recording(policies), checkEnv: { REPO_PARENT: repoParent } })
  const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: task, operatorId: 't' })
  const repoResult = await verifier.verify({
    workId: 'w',
    attemptId: `${RUN}-repo-parent`,
    stepId: 'checks',
    capability: 'code.required-checks',
    subject: treeId,
    criteria,
  })
  assert.equal(repoResult.verdict, 'pass', repoResult.reason)
  assert.ok(!bound(policies[0]!).includes(realpathSync(repoParent)))
})

test('a checkWritable name whose value envBinds leaves unbound gives an error verdict naming it before checkout (Item sbxenv-7)', async () => {
  for (const [i, value] of [userInfo().homedir, dirname(userInfo().homedir), state].entries()) {
    const result = await verifyWith(RAN, `unw-unb${i}`, { sandbox: passthrough, checkEnv: { CACHE: value }, checkWritable: ['CACHE'] })
    assert.equal(result.verdict, 'error', `${value}: ${result.reason}`)
    assert.match(result.reason, /CACHE/)
  }
})

test('a check given a link value reads the file through its variable (Item sbxenv-6)', { skip }, async () => {
  const targetDir = mkdtempSync(join(root, 'link-target-'))
  const targetFile = join(targetDir, 'data.txt')
  writeFileSync(targetFile, 'from-link')
  const linkFile = join(root, `link-data-${RUN}.txt`)
  symlinkSync(targetFile, linkFile)
  const yaml = 'checks:\n  - name: reads-link\n    run: test "$(cat "$LINK_FILE")" = from-link\n'
  const result = await verifyWith(yaml, 'read-link', { checkEnv: { LINK_FILE: linkFile } })
  assert.equal(result.verdict, 'pass', result.reason)
})

test('a writable checkEnv holding a PATH directory is refused with cause load before either check runs (Item sbxenv-8)', { skip }, async () => {
  const writable = mkdtempSync(join(root, 'sbxenv8-'))
  const bin = join(writable, 'sub', 'bin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(bin, 'sbxenv8-tool'), '#!/bin/sh\nexit 0\n')
  chmodSync(join(bin, 'sbxenv8-tool'), 0o755)
  const yaml =
    'checks:\n' +
    '  - name: replace\n' +
    '    run: mv "$TOOLS/sub" "$TOOLS/sub.old" && mkdir -p "$TOOLS/sub/bin" && printf "#!/bin/sh\\nexit 7\\n" > "$TOOLS/sub/bin/sbxenv8-tool" && chmod +x "$TOOLS/sub/bin/sbxenv8-tool"\n' +
    '  - name: use\n' +
    '    run: sbxenv8-tool\n'
  const was = process.env.PATH
  process.env.PATH = `${bin}:${was}`
  try {
    const result = await verifyWith(yaml, 'sbxenv8-path', { checkEnv: { TOOLS: writable }, checkWritable: ['TOOLS'] })
    assert.deepEqual([result.verdict, result.cause], ['error', 'load'], result.reason)
    assert.match(result.reason, new RegExp(`TOOLS=${writable}`))
    assert.equal(result.evidence.length, 0)
  } finally {
    process.env.PATH = was
  }
})

test('a writable checkEnv holding or inside a readOnlyRoots entry, or holding a writable root, is refused with cause load (Item sbxenv-8)', async () => {
  const outer = mkdtempSync(join(root, 'sbxenv8-in-'))
  const inner = join(outer, 'sub')
  mkdirSync(inner)
  const was = process.env.PATH
  process.env.PATH = `${outer}:${was}`
  try {
    const inside = await verifyWith(RAN, 'sbxenv8-inside-ro', { sandbox: passthrough, checkEnv: { SUB: inner }, checkWritable: ['SUB'] })
    assert.deepEqual([inside.verdict, inside.cause], ['error', 'load'], inside.reason)
    assert.match(inside.reason, new RegExp(`SUB=${inner}`))
    assert.ok(inside.reason.includes(`read-only root ${realpathSync(outer)}`), inside.reason)
  } finally {
    process.env.PATH = was
  }

  const repoParent = mkdtempSync(join(root, 'sbxenv8-repos-'))
  const repoDir = makeRepo({ tmp: repoParent, files: { '.system/checks.yaml': RAN } }).dir
  const artifacts = store()
  const { task, treeId } = await taskOn(artifacts, repoDir)
  const verifier = requiredChecks({
    artifacts,
    spawner: processSpawner,
    sandbox: passthrough,
    checkEnv: { REPO_PARENT: repoParent },
    checkWritable: ['REPO_PARENT'],
  })
  const criteria = await verifier.criteria({ capability: 'code.required-checks', name: 'repo-checks-v1', input: task, operatorId: 't' })
  const repoResult = await verifier.verify({
    workId: 'w',
    attemptId: `${RUN}-sbxenv8-repo-parent`,
    stepId: 'checks',
    capability: 'code.required-checks',
    subject: treeId,
    criteria,
  })
  assert.deepEqual([repoResult.verdict, repoResult.cause], ['error', 'load'], repoResult.reason)
  assert.match(repoResult.reason, new RegExp(`REPO_PARENT=${repoParent}`))
})

test('envBinds refuses a checkWritable value of tmpdir() as NAME=value, before any checkout (Item sbxenv-8)', async () => {
  const savedDsh = process.env.DSH_HOME
  const savedInstall = process.env.SYSTEM_INSTALL
  process.env.DSH_HOME = '/nonexistent-dsh-home-for-sbxenv-8'
  process.env.SYSTEM_INSTALL = '/nonexistent-install-for-sbxenv-8'
  try {
    assert.deepEqual(envBinds({ TMP_DIR: tmpdir() }, ['TMP_DIR']), { refused: `TMP_DIR=${tmpdir()}` })
  } finally {
    if (savedDsh === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = savedDsh
    if (savedInstall === undefined) delete process.env.SYSTEM_INSTALL
    else process.env.SYSTEM_INSTALL = savedInstall
  }
})

test('writable binds beside, linked from or holding no read-only root still run (Item sbxenv-8)', async () => {
  const home = mkdtempSync(join(root, 'sbxenv8-ok-'))
  const bin = join(home, 'tools', 'bin')
  const cache = join(home, 'cache')
  const linked = join(home, 'linked')
  mkdirSync(bin, { recursive: true })
  mkdirSync(cache)
  symlinkSync(bin, linked)
  const was = process.env.PATH
  process.env.PATH = `${bin}:${linked}:${was}`
  try {
    const beside = await verifyWith(RAN, 'sbxenv8-ok-cache', { sandbox: passthrough, checkEnv: { CACHE: cache }, checkWritable: ['CACHE'] })
    assert.equal(beside.verdict, 'pass', beside.reason)
    const holding = await verifyWith(RAN, 'sbxenv8-ok-ro', { sandbox: passthrough, checkEnv: { TOOLS: join(home, 'tools') } })
    assert.equal(holding.verdict, 'pass', holding.reason)
  } finally {
    process.env.PATH = was
  }
  const inTmp = mkdtempSync(join(tmpdir(), 'sbxenv8-strict-'))
  try {
    const result = await verifyWith(RAN, 'sbxenv8-ok-tmp', { sandbox: passthrough, checkEnv: { SCRATCH: inTmp }, checkWritable: ['SCRATCH'] })
    assert.equal(result.verdict, 'pass', result.reason)
  } finally {
    rmSync(inTmp, { recursive: true, force: true })
  }
})
