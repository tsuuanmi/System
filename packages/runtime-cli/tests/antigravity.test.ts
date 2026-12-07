/** The Antigravity Runtime (ag-2), from real outputs of `agy` 1.5.18 kept in fixtures/antigravity/: invocation, parse, limits, staging, quota. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { memoryArtifacts } from '../../testing/support/memory.ts'
import { adapterFor } from '../src/adapters/index.ts'
import { nodeSubprocess, processSpawner } from '../../testing/support/process.ts'
import { gitRaw, makeRepo } from '../../testing/support/repo.ts'
import { agentWorker, type Account } from '../src/agent.ts'
import { readAntigravityQuota } from '../src/quota/antigravity.ts'
import { GIT_TREE_KIND, TASK_KIND, gitTreeSchema, snapshot, taskSchema, type WorkerRequest } from '@system/work'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'

const subprocess = nodeSubprocess() as unknown as SubprocessRuntime

const dir = dirname(fileURLToPath(import.meta.url))
const fixture = (name: string) => readFileSync(join(dir, 'fixtures', 'antigravity', name), 'utf8')
const fake = join(dir, 'fake-agent.mjs')
const root = mkdtempSync(join(tmpdir(), 'system-agy-'))
after(() => rmSync(root, { recursive: true, force: true }))
const adapter = adapterFor('antigravity')!
const SETTINGS = { permissions: { allow: ['command(*)'], deny: ['command(git push)', 'command(git stash)', 'command(gh)'] } }
const ws = { root: '/ws', home: '/ws/home', inputs: '/ws/in', outputs: '/ws/out', work: '/ws/work' } as never
const account = (extra: Partial<Account> = {}): Account => ({
  ref: 'antigravity/a1',
  runtime: 'antigravity',
  capabilities: ['repo.write'],
  command: fake,
  version: async () => 'fake',
  ...extra,
})

const EXPECTED_SCHEMA = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['done', 'blocked'] },
    reason: { type: 'string' },
  },
  required: ['status', 'reason'],
  additionalProperties: false,
}

test('parse: a structured done result is ok with its reason and the token counts of its turn', () => {
  const parsed = adapter.parse(fixture('stream-done.jsonl'))
  assert.equal(parsed.ok, true)
  assert.equal(parsed.message, 'implemented the change')
  assert.deepEqual(parsed.finalResult, { status: 'done', reason: 'implemented the change' })
  assert.equal(parsed.usage?.inputTokens, 1400)
  assert.equal(parsed.usage?.outputTokens, 18)
  assert.equal(parsed.usage?.cacheReadTokens, 200)
  assert.match(parsed.usage!.source, /antigravity/)
})

test('parse: a structured blocked result fails with the Worker own reason and keeps finalResult', () => {
  const parsed = adapter.parse(fixture('stream-blocked.jsonl'))
  assert.equal(parsed.ok, false)
  assert.equal(parsed.message, 'missing required context artifact')
  assert.deepEqual(parsed.finalResult, { status: 'blocked', reason: 'missing required context artifact' })
  assert.equal(parsed.usage?.inputTokens, 900)
})

test('parse: a SUCCESS result without the structured final result fails naming it, while keeping usage', () => {
  for (const name of ['stream-ok.jsonl', 'stream-tools-sandbox-deny.jsonl']) {
    const parsed = adapter.parse(fixture(name))
    assert.equal(parsed.ok, false)
    assert.match(parsed.message, /structured final result/i)
    assert.ok(parsed.usage && parsed.usage.inputTokens > 0)
  }
})

test('parse: agy 1.5.18 puts the structured result in the last agent_response step, the result response is prose (work:85c3d99f)', () => {
  const parsed = adapter.parse(fixture('stream-structured-in-step.jsonl'))
  assert.equal(parsed.ok, true)
  assert.equal(parsed.finalResult?.status, 'done')
  assert.match(parsed.finalResult!.reason, /^Applied the exact diff from context-1/)
  assert.equal(parsed.message, parsed.finalResult!.reason)
})

test('parse: structured text streamed in several deltas of the last agent_response step is joined; a blocked one fails with its reason', () => {
  const step = (state: string, text: string) => JSON.stringify({ step_update: { step_index: 3, state, step_type: 'agent_response', text_delta: text } })
  const stream = [
    JSON.stringify({ step_update: { step_index: 1, state: 'DONE', step_type: 'agent_response', text_delta: 'prose first' } }),
    step('ACTIVE', '{"reason":"no ac'),
    step('DONE', 'cess","status":"blocked"}'),
    JSON.stringify({ step_update: { step_index: 4, state: 'DONE', step_type: 'finish' } }),
    JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: 'a prose summary' } }),
  ].join('\n')
  const parsed = adapter.parse(stream)
  assert.equal(parsed.ok, false)
  assert.deepEqual(parsed.finalResult, { status: 'blocked', reason: 'no access' })
  assert.equal(parsed.message, 'no access')
})

test('parse: prose in the last agent_response step and in the result response fails naming the structured result', () => {
  const stream = [
    JSON.stringify({ step_update: { step_index: 1, state: 'DONE', step_type: 'agent_response', text_delta: 'just prose' } }),
    JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: 'also prose' } }),
  ].join('\n')
  const parsed = adapter.parse(stream)
  assert.equal(parsed.ok, false)
  assert.match(parsed.message, /structured final result/)
})

test('parse: a run that ended with denied actions and no response fails naming them, not as an empty success', () => {
  const parsed = adapter.parse(fixture('stream-denied-read.jsonl'))
  assert.equal(parsed.ok, false)
  assert.match(parsed.message, /read_file/)
  assert.match(parsed.message, /headless/)
})

test('parse: denied actions with a structured done response are only noted, the run stays ok', () => {
  const line = JSON.stringify({
    event: 'result',
    result: { status: 'SUCCESS', response: JSON.stringify({ status: 'done', reason: 'done' }), denied_actions: [{ action: 'read_file' }] },
  })
  const parsed = adapter.parse(line)
  assert.equal(parsed.ok, true)
  assert.equal(parsed.message, 'done')
  assert.deepEqual(parsed.finalResult, { status: 'done', reason: 'done' })
})

test('parse: an ERROR result fails with its text and fields: a quota status or error is quota without a reset, other errors have none', () => {
  const result = (error: string, status = 'ERROR') => JSON.stringify({ event: 'result', result: { status, error } })
  assert.deepEqual([adapter.parse(result('boom')).ok, adapter.parse(result('boom')).message, adapter.parse(result('boom')).failure], [false, 'boom', undefined])
  // The result's own status code is a field; no vendor text is read for it.
  assert.deepEqual(adapter.parse(result('anything', 'RESOURCE_EXHAUSTED')).failure, { kind: 'quota', cause: 'RESOURCE_EXHAUSTED' })
  assert.deepEqual(adapter.parse(result('anything', 'UNAUTHENTICATED')).failure, { kind: 'signed-out', cause: 'UNAUTHENTICATED' })
  // Only where the status says nothing is the message read, at the vendor-text boundary.
  const reset = new Date(Date.now() + 3 * 3_600_000).toISOString()
  for (const error of [
    `RESOURCE_EXHAUSTED: quota will reset after ${reset}`,
    'HTTP 429 Too Many Requests',
    'You have exhausted your capacity on this model.',
  ]) {
    const parsed = adapter.parse(result(error))
    assert.equal(parsed.ok, false)
    assert.equal(parsed.failure?.kind, 'quota', parsed.message)
  }
  assert.equal(adapter.parse(result(`RESOURCE_EXHAUSTED: resets ${reset}`)).failure?.resetsAt, undefined, 'a reset in the text is not read')
  assert.equal(adapter.parse(result('Eligibility check failed')).failure, undefined)
  assert.equal(
    adapter.parse(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', denied_actions: [{ action: 'read_file' }], response: '' } })).failure?.kind,
    'adapter',
  )
  assert.equal(adapter.parse('not json').ok, false)
})

test('the argv is accept-edits in the sandbox, adds the inputs and outputs directories, passes --json-schema, and never skips permissions', () => {
  const { argv, env } = adapter.invocation({ command: 'agy', ws, prompt: 'do it', model: 'gemini-3.8-flash-low', codeWrite: true, env: {} })
  const schemaIndex = argv.indexOf('--json-schema')
  assert.ok(schemaIndex >= 0, 'passes --json-schema')
  assert.deepEqual(JSON.parse(argv[schemaIndex + 1]!), EXPECTED_SCHEMA)
  assert.deepEqual(argv.slice(0, schemaIndex), [
    'agy',
    '-p',
    'do it',
    '--output-format',
    'stream-json',
    '--model',
    'gemini-3.8-flash-low',
    '--mode',
    'accept-edits',
    '--sandbox',
    '--add-dir',
    '/ws/in',
    '--add-dir',
    '/ws/out',
  ])
  assert.equal(argv.includes('--dangerously-skip-permissions'), false)
  assert.equal(argv.includes('auto'), false)
  assert.equal(env.HOME, '/ws/home')
  assert.equal('DBUS_SESSION_BUS_ADDRESS' in env, false)
})

test('under the bubblewrap layer agy own --sandbox is left out (it hides the toolchain); every other flag stays and the recorded scope names the layer', () => {
  const off = adapter.invocation({ command: 'agy', ws, prompt: 'do it', model: 'gemini-3.8-flash-low', codeWrite: true, env: {} })
  const on = adapter.invocation({ command: 'agy', ws, prompt: 'do it', model: 'gemini-3.8-flash-low', codeWrite: true, env: {}, sandbox: true })
  assert.equal(on.argv.includes('--sandbox'), false)
  assert.deepEqual(
    on.argv,
    off.argv.filter((a) => a !== '--sandbox'),
  )
  for (const flag of ['--mode', '--json-schema']) assert.ok(on.argv.includes(flag))
  assert.deepEqual(
    on.argv.filter((a, i) => on.argv[i - 1] === '--add-dir'),
    ['/ws/in', '/ws/out'],
  )
  assert.equal(on.argv[on.argv.indexOf('--mode') + 1], 'accept-edits')
  assert.equal(on.argv.includes('--dangerously-skip-permissions'), false)
  assert.deepEqual(on.env, off.env)
  assert.equal(on.scope?.settingsSha256, off.scope?.settingsSha256, 'the staged permission rules are the same bytes')
  assert.equal(off.scope?.sandbox, true, 'without the option the scope is as before: agy own sandbox')
  assert.equal(on.scope?.sandbox, 'bubblewrap')
})

test('the staged settings allow read_file and write_file under the Attempt root and nowhere wider (agyf-2: agy denies what no rule allows, with no prompt)', async () => {
  const home = join(root, 'files-home')
  const attemptDir = join(root, 'files-attempt')
  const pre = await adapter.preflight(account({ agyHome: home }))
  assert.ok('stage' in pre)
  await pre.stage(attemptDir)
  const { permissions } = JSON.parse(readFileSync(join(attemptDir, 'home', '.gemini', 'antigravity-cli', 'settings.json'), 'utf8'))
  for (const tool of ['read_file', 'write_file']) {
    assert.ok(permissions.allow.includes(`${tool}(${attemptDir})`), `${tool} is allowed under the attempt root`)
    const rules = permissions.allow.filter((rule: string) => rule.startsWith(`${tool}(`))
    assert.deepEqual(rules, [`${tool}(${attemptDir})`], `no ${tool} rule outside the attempt root, no wildcard`)
  }
  assert.ok(permissions.allow.includes('command(*)'))
  assert.deepEqual(permissions.deny, ['command(git push)', 'command(git stash)', 'command(gh)'])
})

test('the recorded scope is the mode and sandbox of the argv and the sha256 of the staged settings bytes', async () => {
  const attemptDir = join(root, 'attempt')
  const { argv, scope } = adapter.invocation({ command: 'agy', ws: { ...(ws as object), root: attemptDir } as never, prompt: 'p', codeWrite: false, env: {} })
  const home = join(root, 'scope-home')
  const pre = await adapter.preflight(account({ agyHome: home }))
  assert.ok('stage' in pre)
  await pre.stage(attemptDir)
  const bytes = readFileSync(join(attemptDir, 'home', '.gemini', 'antigravity-cli', 'settings.json'))
  assert.deepEqual(scope, {
    permissionMode: argv[argv.indexOf('--mode') + 1],
    sandbox: argv.includes('--sandbox'),
    settingsSha256: createHash('sha256').update(bytes).digest('hex'),
  })
})

test('preflight needs an agyHome; staging writes the settings file and links it and the token into a real .gemini/antigravity-cli of the attempt home, idempotently', async () => {
  assert.deepEqual(await adapter.preflight(account()), { failed: 'antigravity/a1: no agyHome (the Account home holding .gemini/antigravity-cli)' })
  const home = join(root, 'new-home', 'a1')
  const pre = await adapter.preflight(account({ agyHome: home }))
  assert.ok('stage' in pre)
  const file = join(home, '.gemini', 'antigravity-cli', 'settings.json')
  const attemptDir = join(root, 'attempt')
  const linked = join(attemptDir, 'home', '.gemini')
  for (const _ of [1, 2]) {
    const staged = await pre.stage(attemptDir)
    assert.deepEqual(staged.env, {})
    assert.ok(lstatSync(linked).isDirectory() && lstatSync(join(linked, 'antigravity-cli')).isDirectory())
    assert.ok(lstatSync(join(linked, 'antigravity-cli', 'settings.json')).isFile(), 'the attempt rules name its root, so they are its own file')
    assert.ok(lstatSync(join(linked, 'antigravity-cli', 'antigravity-oauth-token')).isSymbolicLink())
    assert.equal(readFileSync(file, 'utf8'), fixture('settings.json'))
    assert.deepEqual(JSON.parse(readFileSync(join(linked, 'antigravity-cli', 'settings.json'), 'utf8')).permissions.allow, [
      ...SETTINGS.permissions.allow,
      `read_file(${attemptDir})`,
      `write_file(${attemptDir})`,
    ])
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), SETTINGS)
  }
  assert.deepEqual(JSON.parse(fixture('settings.json')), SETTINGS)
})

test('the usage reading: Gemini and Claude-and-GPT groups from one answer; a reset of 1970 is unknown, not past', async () => {
  const run = async (answerFile: string, quotaGroup: 'gemini' | '3p') => {
    const bin = join(root, `agy-usage-${Math.random().toString(16).slice(2)}`)
    writeFileSync(
      bin,
      `#!/bin/sh\nprintf '%s\\n' "$*" > "$0.argv"\nprintf 'HOME=%s DBUS=%s\\n' "$HOME" "\${DBUS_SESSION_BUS_ADDRESS-unset}" > "$0.env"\ncat ${JSON.stringify(join(dir, 'fixtures', 'antigravity', answerFile))} | tr -d '\\n'; echo\n`,
    )
    chmodSync(bin, 0o700)
    const home = join(root, 'usage-home')
    mkdirSync(home, { recursive: true })
    const report = await readAntigravityQuota({ subprocess, command: bin, home, group: quotaGroup, now: () => Date.parse('2026-11-26T10:00:00Z') })
    return { report, argv: readFileSync(`${bin}.argv`, 'utf8').trim(), env: readFileSync(`${bin}.env`, 'utf8').trim(), home }
  }
  const a1 = await run('usage-a1.json', 'gemini')
  assert.equal(a1.argv, '-p /usage --output-format json --print-timeout 30s')
  assert.equal(a1.env, `HOME=${a1.home} DBUS=unset`)
  assert.deepEqual(a1.report, {
    observedAt: '2026-11-26T10:00:00.000Z',
    windows: { five_hour: { percentUsed: 0, resetsAt: '2026-11-26T14:53:18.000Z' }, seven_day: { percentUsed: 0, resetsAt: '2026-12-03T09:53:18.000Z' } },
  })
  assert.deepEqual((await run('usage-a1.json', '3p')).report, a1.report)
  const a2 = await run('usage-a2-3p-1970.json', '3p')
  assert.deepEqual(a2.report, { observedAt: '2026-11-26T10:00:00.000Z', windows: { five_hour: { percentUsed: 0 }, seven_day: { percentUsed: 0 } } })
  const gemini = await run('usage-a2-3p-1970.json', 'gemini')
  assert.equal((gemini.report as { windows: { five_hour: { resetsAt: string } } }).windows.five_hour.resetsAt, '2026-11-26T14:53:24.000Z')
})

test('the usage reading shows used share, refuses a malformed answer and a missing group, and names an ERROR result', async () => {
  const answer = JSON.parse(fixture('usage-a1.json')) as { command: { data: { groups: Array<{ buckets: Array<Record<string, unknown>> }> } } }
  const cli = (body: unknown) => {
    const bin = join(root, `agy-q-${Math.random().toString(16).slice(2)}`)
    writeFileSync(`${bin}.json`, `${JSON.stringify(body)}\n`)
    writeFileSync(bin, `#!/bin/sh\ncat ${JSON.stringify(`${bin}.json`)}\n`)
    chmodSync(bin, 0o700)
    return bin
  }
  const home = join(root, 'usage-home')
  mkdirSync(home, { recursive: true })
  const read = (body: unknown, group: 'gemini' | '3p' = 'gemini') =>
    readAntigravityQuota({ subprocess, command: cli(body), home, group, now: () => Date.parse('2026-11-26T10:00:00Z') })
  answer.command.data.groups[0]!.buckets[0]!.remaining_fraction = 0.25
  const used = await read(answer)
  assert.ok('windows' in used, JSON.stringify(used))
  assert.equal(used.windows.seven_day?.percentUsed, 75)
  answer.command.data.groups[0]!.buckets[0]!.remaining_fraction = 1.5
  assert.match(String(((await read(answer)) as { unreadable: string }).unreadable), /does not match the checked schema/)
  assert.match(
    String(((await read({ status: 'SUCCESS', command: { name: 'usage', data: { groups: [] } } })) as { unreadable: string }).unreadable),
    /Gemini Models/,
  )
  const failed = await read({ status: 'ERROR', error: 'Eligibility check failed: not eligible' })
  assert.match(String((failed as { unreadable: string }).unreadable), /Eligibility check failed/)
})

test('the argv of a real attempt: env has throwaway HOME with only .gemini linked and no DBUS_SESSION_BUS_ADDRESS, and two attempts do not see each other HOME files', async () => {
  const repository = makeRepo({ tmp: root, files: { 'README.md': 'base\n' } }).dir
  const { artifacts } = memoryArtifacts({ ...TASK_KIND, content: taskSchema }, { ...GIT_TREE_KIND, content: gitTreeSchema })
  const producer = { type: 'operator' as const, ref: 'tester' }
  const tree = (await artifacts.put({ ...GIT_TREE_KIND, content: await snapshot(repository), classification: 'local-private', producer })).id
  const makeTask = async (marker: string) =>
    (
      await artifacts.put({
        ...TASK_KIND,
        content: { instructions: `FAKE:edit FAKE:env FAKE:brain FAKE:home=${marker} FAKE:delay=300`, base: tree },
        inputs: [tree],
        classification: 'local-private',
        producer,
      })
    ).id
  const request = (task: string): WorkerRequest => ({
    workId: 'work:test',
    attemptId: `attempt:${Math.random().toString(16).slice(2)}`,
    stepId: 'implement',
    capabilities: ['repo.write'],
    inputs: { task },
    outputs: ['change'],
    signal: new AbortController().signal,
  })
  const home = join(root, 'shared-agy-home')
  mkdirSync(join(home, '.gemini', 'antigravity-cli'), { recursive: true, mode: 0o700 })
  writeFileSync(join(home, '.gemini', 'antigravity-cli', 'antigravity-oauth-token'), 'tok\n')
  writeFileSync(join(home, 'outside-gemini.txt'), 'not-reachable\n')
  process.env.DBUS_SESSION_BUS_ADDRESS = 'unix:path=/run/user/1000/bus'
  try {
    const names = ['a1', 'a2'] as const
    const workers = names.map((n) =>
      agentWorker(
        account({ ref: `antigravity/${n}`, agyHome: home, models: { standard: 'gemini-3.8-flash-low' } }),
        artifacts,
        processSpawner,
        join(root, `attempts-${n}`),
      ),
    )
    const tasks = await Promise.all(names.map((n) => makeTask(`from-${n}.txt`)))
    const results = await Promise.all(workers.map((w, i) => w.run(request(tasks[i]!))))
    const seenHomes: string[] = []
    for (const result of results) {
      assert.equal(result.status, 'succeeded', result.reason)
      assert.deepEqual(result.finalResult, { status: 'done', reason: 'done' })
      assert.deepEqual(result.usage, { inputTokens: 140, cacheReadTokens: 40, outputTokens: 7, source: result.usage!.source })
      const commit = (artifacts.get(result.outputs.change!) as { envelope: { content: { commit: string } } }).envelope.content.commit
      const seen = JSON.parse(gitRaw(repository, 'show', `${commit}:ENV.json`)) as {
        home: string
        dbus?: string
        keys: string[]
        model: string
        homeFilesBefore: string[]
        brain: { before: string[]; realHome: string; real: string; content: string; token: string }
      }
      assert.notEqual(seen.home, home)
      assert.deepEqual(seen.homeFilesBefore, ['.gemini'])
      assert.equal(seen.dbus, undefined)
      assert.equal(seen.model, 'gemini-3.8-flash-low')
      seenHomes.push(seen.home)
      // agy's working files (brain) land in the attempt's own home, not through the link into the Account's; the login is still the Account's.
      assert.equal(seen.brain.content, 'scratch\n')
      assert.equal(seen.brain.token, 'tok\n')
      assert.deepEqual(seen.brain.before, [])
      assert.ok(seen.brain.real.startsWith(`${seen.brain.realHome}/`), seen.brain.real)
    }
    assert.notEqual(seenHomes[0], seenHomes[1])
    // A subsequent attempt on the same agyHome also starts with only .gemini in HOME.
    const seqResult = await workers[0]!.run(request(await makeTask('from-a3.txt')))
    assert.equal(seqResult.status, 'succeeded', seqResult.reason)
    const seqCommit = (artifacts.get(seqResult.outputs.change!) as { envelope: { content: { commit: string } } }).envelope.content.commit
    const seqSeen = JSON.parse(gitRaw(repository, 'show', `${seqCommit}:ENV.json`)) as { home: string; homeFilesBefore: string[]; brain: { before: string[] } }
    assert.deepEqual(seqSeen.homeFilesBefore, ['.gemini'])
    assert.deepEqual(seqSeen.brain.before, [])
    assert.equal(existsSync(join(home, '.gemini', 'antigravity-cli', 'brain')), false)
    // Cleanup of attempts did not delete the Account's .gemini state or write attempt files into agyHome.
    assert.deepEqual(JSON.parse(readFileSync(join(home, '.gemini', 'antigravity-cli', 'settings.json'), 'utf8')), SETTINGS)
    assert.equal(existsSync(join(home, '.gemini', 'antigravity-cli', 'antigravity-oauth-token')), true)
    assert.deepEqual(readdirSync(home).sort(), ['.gemini', 'outside-gemini.txt'])
  } finally {
    delete process.env.DBUS_SESSION_BUS_ADDRESS
  }
})

test('antigravity blocked result fails the attempt with the Worker own reason (never no-change or missing output) and keeps finalResult', async () => {
  const { artifacts } = memoryArtifacts({ ...TASK_KIND, content: taskSchema }, { ...GIT_TREE_KIND, content: gitTreeSchema })
  const producer = { type: 'operator' as const, ref: 'tester' }
  const task = (
    await artifacts.put({ ...TASK_KIND, content: { instructions: 'FAKE:blocked=missing context artifact ID' }, classification: 'local-private', producer })
  ).id
  const request: WorkerRequest = {
    workId: 'work:test',
    attemptId: 'attempt:agy-blocked',
    stepId: 'implement',
    capabilities: [],
    inputs: { task },
    outputs: ['report'],
    signal: new AbortController().signal,
  }
  const home = join(root, 'blocked-agy-home')
  const result = await agentWorker(account({ agyHome: home }), artifacts, processSpawner, join(root, 'attempts-blocked')).run(request)
  assert.equal(result.status, 'failed')
  assert.match(result.reason!, /missing context artifact ID/)
  assert.equal(/no change|wrote no output/i.test(result.reason!), false)
  assert.deepEqual(result.finalResult, { status: 'blocked', reason: 'missing context artifact ID' })
})

test('two Accounts of one agyHome never run attempts at once; two of different homes do (agyconc-1)', async () => {
  const { exclusiveHome } = await import('../src/exclusive-home.ts')
  const active = { now: 0, max: 0 }
  const job = () =>
    exclusiveHome('/h/one', async () => {
      active.max = Math.max(active.max, ++active.now)
      await new Promise((r) => setTimeout(r, 30))
      active.now--
    })
  await Promise.all([job(), job(), job()])
  assert.equal(active.max, 1)
  const other = { now: 0, max: 0 }
  const homes = (h: string) =>
    exclusiveHome(h, async () => {
      other.max = Math.max(other.max, ++other.now)
      await new Promise((r) => setTimeout(r, 30))
      other.now--
    })
  await Promise.all([homes('/h/a'), homes('/h/b')])
  assert.equal(other.max, 2)
  assert.equal(adapter.slotKey!(account({ agyHome: '/h/one' })), '/h/one')
  assert.equal(adapter.slotKey!(account({ ref: 'antigravity/a1-3p', agyHome: '/h/one/' })), '/h/one')
  assert.equal(adapterFor('codex')!.slotKey, undefined)
})

test('a quota read waits while an attempt of the same agyHome runs, not for another home', async () => {
  const { exclusiveHome } = await import('../src/exclusive-home.ts')
  const home = join(root, 'quota-home')
  const other = join(root, 'quota-other')
  mkdirSync(home)
  mkdirSync(other)
  const marker = join(root, 'quota-ran')
  const cli = join(root, 'quota-cli.sh')
  writeFileSync(cli, `#!/bin/sh\necho "$HOME" >> ${marker}\n`, { mode: 0o755 })
  let release!: () => void
  const attempt = exclusiveHome(
    home,
    () =>
      new Promise<void>((r) => {
        release = r
      }),
  )
  const waiting = readAntigravityQuota({ subprocess, command: cli, home, group: 'gemini' })
  await readAntigravityQuota({ subprocess, command: cli, home: other, group: 'gemini' })
  assert.equal(readFileSync(marker, 'utf8').trim(), other, 'the other home read at once')
  await new Promise((r) => setTimeout(r, 50))
  assert.equal(readFileSync(marker, 'utf8').trim(), other, 'the same home waits for the attempt')
  release()
  await attempt
  await waiting
  assert.deepEqual(readFileSync(marker, 'utf8').trim().split('\n'), [other, home])
})
