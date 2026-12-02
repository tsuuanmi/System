/** Reader protocols exercised only through private test CLIs and synthetic homes. */
import assert from 'node:assert/strict'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { tempDir } from '../../testing/support/accounts.ts'
import { until } from '../../testing/support/memory.ts'
import { nodeSubprocess } from '../../testing/support/process.ts'
import { claudeUsage, codexRateLimits, fakeQuotaCli, object } from '../../testing/support/quota.ts'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { probeClaudeQuota, readClaudeQuota } from '../src/quota/claude-code.ts'
import { readCodexQuota } from '../src/quota/codex.ts'

const subprocess = nodeSubprocess() as unknown as SubprocessRuntime
const OBS = Date.parse('2026-11-10T12:00:00.000Z')
const RESET = '2026-11-10T14:00:00.000Z'
function unreadable(value: unknown, reason?: RegExp) {
  const report = object(value)
  assert.deepEqual(Object.keys(report), ['unreadable'])
  assert.ok(typeof report.unreadable === 'string' && report.unreadable.length > 0)
  if (reason) assert.match(report.unreadable, reason)
}
function gone(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    return object(error).code === 'ESRCH'
  }
}

test('readClaudeQuota names a missing home', async (t) => {
  const dir = tempDir('quota-read-')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const fake = fakeQuotaCli(join(dir, 'cli'), { kind: 'claude', version: '2.1.322', answer: claudeUsage({ five_hour: { utilization: 42, resets_at: null } }) })
  // An existing home and a genuinely missing executable still blame the CLI.
  unreadable(await readClaudeQuota({ subprocess, command: join(dir, 'no-such-cli'), home: dir, token: 't', now: () => OBS }), /could not run/)
  const home = join(dir, 'nope')
  const report = await readClaudeQuota({ subprocess, command: fake.command, home, token: 't', now: () => OBS })
  unreadable(report, /claudeHome .*nope does not exist/)
  assert.ok(String(object(report).unreadable).includes(home))
  // readLog requires a log file; no launch means the file does not exist.
  assert.deepEqual(existsSync(fake.log) ? fake.readLog() : [], [])
})

test('Claude quota uses one get_usage control request, the account HOME/token, and a minimal environment', async (t) => {
  const dir = tempDir('quota-read-')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const fake = fakeQuotaCli(join(dir, 'cli'), { kind: 'claude', version: '2.1.322', answer: claudeUsage({ five_hour: { utilization: 42, resets_at: RESET } }) })
  const previous = process.env.GH_TOKEN
  process.env.GH_TOKEN = 'must-not-leak'
  try {
    const report = await readClaudeQuota({ subprocess, command: fake.command, home: dir, token: 'tok-1', now: () => OBS })
    assert.deepEqual(report, { observedAt: new Date(OBS).toISOString(), windows: { five_hour: { percentUsed: 42, resetsAt: RESET } }, cliVersion: '2.1.322' })
    const entries = fake.readLog()
    assert.deepEqual(entries[0]?.argv, ['--version'])
    const launch = entries.find((entry) => entry.home !== undefined)
    assert.ok(launch)
    assert.equal(launch.home, dir)
    assert.equal(launch.token, 'tok-1')
    const argv = launch.argv
    assert.ok(Array.isArray(argv))
    for (const flag of ['-p', '--verbose', '--no-session-persistence', '--strict-mcp-config']) assert.ok(argv.includes(flag), flag)
    for (const flag of ['--input-format', '--output-format']) assert.equal(argv[argv.indexOf(flag) + 1], 'stream-json')
    assert.equal(argv.includes('--model'), false)
    const keys = launch.envKeys
    assert.ok(Array.isArray(keys))
    assert.ok(
      keys.every((key: unknown) => typeof key === 'string' && ['HOME', 'TMPDIR', 'CLAUDE_CODE_OAUTH_TOKEN', 'PATH', 'LANG', 'LC_ALL', 'TZ'].includes(key)),
    )
    const stdin = entries.filter((entry) => entry.stdin !== undefined).map((entry) => object(entry.stdin))
    assert.equal(stdin.length, 1, 'no model/user message')
    const message = stdin[0]!
    assert.equal(message.type, 'control_request')
    assert.equal(typeof message.request_id, 'string')
    assert.deepEqual(message.request, { subtype: 'get_usage', skip_behaviors: true })
  } finally {
    if (previous === undefined) delete process.env.GH_TOKEN
    else process.env.GH_TOKEN = previous
  }
})
test('Codex initializes then reads rateLimits in the account CODEX_HOME', async (t) => {
  const dir = tempDir('quota-read-')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const fake = fakeQuotaCli(join(dir, 'cli'), {
    kind: 'codex',
    version: '0.166.0',
    answer: codexRateLimits({ primary: { usedPercent: 42, windowDurationMins: 300, resetsAt: Date.parse(RESET) / 1000 } }),
  })
  assert.deepEqual(await readCodexQuota({ subprocess, command: fake.command, codexHome: dir, now: () => OBS }), {
    observedAt: new Date(OBS).toISOString(),
    windows: { five_hour: { percentUsed: 42, resetsAt: RESET } },
    cliVersion: '0.166.0',
  })
  const entries = fake.readLog()
  const launch = entries.find((entry) => entry.home !== undefined)
  assert.ok(launch)
  assert.deepEqual(launch.argv, ['app-server'])
  assert.equal(launch.home, dir)
  assert.equal(launch.codexHome, dir)
  const messages = entries.filter((entry) => entry.stdin !== undefined).map((entry) => object(entry.stdin))
  assert.deepEqual(messages, [
    { method: 'initialize', id: 1, params: { clientInfo: { name: 'system', title: 'system agents quota', version: '0' }, capabilities: null } },
    { method: 'initialized' },
    { method: 'account/rateLimits/read', id: 2 },
  ])
})
test('Codex 0.171.0 reads from the real answer through the CLI, with the version kept as evidence', async (t) => {
  const dir = tempDir('quota-171-')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const answer = JSON.parse(readFileSync(new URL('./codex-0.171.0-rate-limits.json', import.meta.url), 'utf8')) as unknown
  const fake = fakeQuotaCli(dir, { kind: 'codex', version: '0.171.0', answer })
  assert.deepEqual(await readCodexQuota({ subprocess, command: fake.command, codexHome: dir, now: () => OBS }), {
    observedAt: new Date(OBS).toISOString(),
    windows: {
      five_hour: { percentUsed: 30, resetsAt: new Date(1795695432_000).toISOString() },
      seven_day: { percentUsed: 5, resetsAt: new Date(1796282232_000).toISOString() },
    },
    cliVersion: '0.171.0',
  })
})
const WORDED: Record<string, string> = { 'v3.0.0-beta.2 build 9': '3.0.0-beta.2', 'Codex CLI 0.5.0 (rev abc)': '0.5.0' }
for (const [kind, version] of [
  ['claude', '2.1.999'],
  ['codex', '0.999.0'],
  ['claude', 'garbage'],
  ['codex', 'garbage'],
  ['claude', 'v3.0.0-beta.2 build 9'],
  ['codex', 'Codex CLI 0.5.0 (rev abc)'],
] as const) {
  test(`${kind} at version ${version} is read when the answer's shape matches`, async (t) => {
    const dir = tempDir('quota-version-')
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const answer =
      kind === 'claude'
        ? claudeUsage({ five_hour: { utilization: 42, resets_at: RESET } })
        : codexRateLimits({ primary: { usedPercent: 42, windowDurationMins: 300, resetsAt: Date.parse(RESET) / 1000 } })
    const fake = fakeQuotaCli(dir, { kind, version, answer })
    const report = object(
      kind === 'claude'
        ? await readClaudeQuota({ subprocess, command: fake.command, home: dir, token: 'tok-1', now: () => OBS })
        : await readCodexQuota({ subprocess, command: fake.command, codexHome: dir, now: () => OBS }),
    )
    assert.deepEqual(report.windows, { five_hour: { percentUsed: 42, resetsAt: RESET } })
    assert.equal(report.cliVersion, version === 'garbage' ? undefined : (WORDED[version] ?? version))
  })
}
test('an answer that does not match the schema is unreadable whatever the version', async (t) => {
  const dir = tempDir('quota-shape-')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const fake = fakeQuotaCli(dir, { kind: 'codex', version: '0.166.0', answer: { rateLimits: { primary: null, secondary: null } } })
  unreadable(await readCodexQuota({ subprocess, command: fake.command, codexHome: dir }), /does not match the checked schema/)
})
for (const [kind, mode, reason] of [
  ['claude', 'error', /get_usage failed/],
  ['claude', 'garbage', /JSON/i],
  ['claude', 'exit', /end|exit|closed/i],
  ['codex', 'error', /initialize|scripted/i],
  ['codex', 'exit', /end|exit|closed/i],
] as const) {
  test(`${kind} ${mode} is unreadable without throwing`, async (t) => {
    const dir = tempDir('quota-failure-')
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const fake = fakeQuotaCli(dir, { kind, mode, version: kind === 'claude' ? '2.1.322' : '0.166.0', answer: {} })
    const report =
      kind === 'claude'
        ? await readClaudeQuota({ subprocess, command: fake.command, home: dir, token: 'tok-1' })
        : await readCodexQuota({ subprocess, command: fake.command, codexHome: dir })
    unreadable(report, reason)
    assert.ok(fake.readLog().some((entry) => entry.stdin !== undefined))
  })
}
test('a read is bounded by silence, not by total time: a CLI that keeps writing is waited for', async (t) => {
  const dir = tempDir('quota-drip-')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const fake = fakeQuotaCli(dir, {
    kind: 'claude',
    version: '2.1.322',
    answer: claudeUsage({ five_hour: { utilization: 42, resets_at: RESET } }),
    mode: 'drip',
  })
  const report = object(await readClaudeQuota({ subprocess, command: fake.command, home: dir, token: 'tok-1', timeoutMs: 1000, now: () => OBS }))
  assert.deepEqual(report.windows, { five_hour: { percentUsed: 42, resetsAt: RESET } })
})
for (const stopped of [false, true]) {
  test(`Claude ${stopped ? 'abort' : 'timeout'} stops the hanging fake process`, async (t) => {
    const dir = tempDir('quota-stop-')
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const fake = fakeQuotaCli(dir, { kind: 'claude', version: '2.1.322', answer: {}, mode: 'hang' })
    const abort = new AbortController()
    // Always release a hanging fake on assertion failure too.
    t.after(() => abort.abort())
    // The timeout leaves the fake time to start and log its PID on a loaded machine (dg-14).
    const pending = readClaudeQuota({
      subprocess,
      command: fake.command,
      home: dir,
      token: 'tok-1',
      timeoutMs: stopped ? 120_000 : 10_000,
      signal: abort.signal,
    })
    if (stopped) {
      await until(() => existsSync(fake.log) && fake.readLog().some((entry) => entry.stdin !== undefined), 'fake received request')
      abort.abort()
    }
    unreadable(await pending, stopped ? /stopped/ : /timed out/)
    await until(() => fake.readLog().some((entry) => typeof entry.pid === 'number'), 'fake to log its PID')
    const pid = fake.readLog().find((entry) => typeof entry.pid === 'number')?.pid
    assert.equal(typeof pid, 'number', 'fake logged its PID before it could be stopped')
    assert.ok(typeof pid === 'number')
    await until(() => gone(pid), 'quota process exit')
  })
}

const RL_EVENT = {
  type: 'rate_limit_event',
  rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour', utilization: 0.9, resetsAt: Date.parse(RESET) / 1000 },
}
test('the Claude probe is one economy-tier one-word turn in an empty directory with the account HOME and token, and tells its rate_limit_event', async (t) => {
  const dir = tempDir('quota-probe-')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const fake = fakeQuotaCli(join(dir, 'cli'), { kind: 'claude', version: '2.1.322', answer: {}, events: [{ type: 'system', subtype: 'init' }, RL_EVENT] })
  const events = await probeClaudeQuota({ subprocess, command: fake.command, home: dir, token: 'tok-9', model: 'haiku-x', now: () => OBS })
  assert.deepEqual(events, [{ window: 'five_hour', percentUsed: 90, resetsAt: RESET }])
  const launch = fake.readLog().find((entry) => entry.home !== undefined)!
  assert.equal(launch.home, dir)
  assert.equal(launch.token, 'tok-9')
  const argv = launch.argv as string[]
  assert.equal(argv[0], '-p')
  assert.match(argv[1]!, /^\S+$/, 'a one-word prompt')
  assert.equal(argv[argv.indexOf('--model') + 1], 'haiku-x')
  assert.equal(argv.includes('--input-format'), false)
  assert.notEqual(launch.cwd, dir)
  assert.equal(existsSync(String(launch.cwd)), false, 'the empty directory is removed afterwards')
  assert.ok((launch.envKeys as string[]).every((key) => ['HOME', 'TMPDIR', 'CLAUDE_CODE_OAUTH_TOKEN', 'PATH', 'LANG', 'LC_ALL', 'TZ'].includes(key)))
})
test('a Claude probe that fails or tells nothing is an empty reading, never a throw', async (t) => {
  const dir = tempDir('quota-probe-')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const quiet = fakeQuotaCli(join(dir, 'quiet'), { kind: 'claude', version: '2.1.322', answer: {}, events: [] })
  assert.deepEqual(await probeClaudeQuota({ subprocess, command: quiet.command, home: dir, token: 't', now: () => OBS }), [])
  const dies = fakeQuotaCli(join(dir, 'dies'), { kind: 'claude', version: '2.1.322', answer: {}, mode: 'exit' })
  assert.deepEqual(await probeClaudeQuota({ subprocess, command: dies.command, home: dir, token: 't', now: () => OBS }), [])
  assert.deepEqual(await probeClaudeQuota({ subprocess, command: join(dir, 'missing'), home: dir, token: 't', now: () => OBS }), [])
})

test('a quota reader that never answers is spawned through ctx.subprocess and terminated after the timeout', async (t) => {
  const dir = tempDir('quota-sub-')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const fake = fakeQuotaCli(dir, { kind: 'claude', version: '2.1.322', answer: {}, mode: 'hang' })
  const stand = nodeSubprocess()
  unreadable(
    await readClaudeQuota({ subprocess: stand as unknown as SubprocessRuntime, command: fake.command, home: dir, token: 't', timeoutMs: 10_000 }),
    /timed out/,
  )
  assert.equal(stand.spawned.length, 2, 'the version probe and the exchange both go through the service')
  assert.deepEqual(stand.spawned[0]!.argv.slice(1), ['--version'])
  assert.equal(stand.terminated, 1)
  await until(() => fake.readLog().some((entry) => typeof entry.pid === 'number'), 'fake to log its PID')
  const pid = fake.readLog().find((entry) => typeof entry.pid === 'number')?.pid
  assert.ok(typeof pid === 'number')
  await until(() => gone(pid), 'quota process exit')
})
test('no quota module imports node:child_process', () => {
  for (const file of ['quota.ts', 'quota/claude-code.ts', 'quota/codex.ts', 'quota/antigravity.ts'])
    assert.doesNotMatch(readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8'), /node:child_process/, file)
})
