/** authgate-1: a quota read that fails with an authentication error makes the Account `signed out` until a later read succeeds. */
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fakeClaudeHome, fakeCodexHome, tempDir } from '../../testing/support/accounts.ts'
import { claudeUsage, codexRateLimits, fakeQuotaCli, object } from '../../testing/support/quota.ts'
import { memoryArtifacts } from '../../testing/support/memory.ts'
import { nodeSubprocess } from '../../testing/support/process.ts'
import { apply, type AccountConfig } from '../src/index.ts'
import { readAntigravityQuota } from '../src/quota/antigravity.ts'
import { observed, viewOf } from '../../testing/support/accounts-view.ts'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'

const subprocess = nodeSubprocess() as unknown as SubprocessRuntime

/** The fake context's `ctx.inject`: the declared services are the ones in `services`, mounted at once. */
const injecting =
  (services: Record<string, unknown>) =>
  (_names: string[], callback: (ctx: { get(key: string): unknown }) => void): void => {
    callback({ get: (key) => services[key] })
  }

async function mount(dir: string, accounts: AccountConfig[], now: () => number) {
  const stand = nodeSubprocess()
  const capabilities = observed()
  const services: Record<string, unknown> = {
    storageDomain: { open: async () => ({ table: () => ({ get: () => undefined, put: async () => {} }), close: async () => {} }) },
    dshHomePath: (...segments: string[]) => join(dir, ...segments),
    artifacts: memoryArtifacts(),
    subprocess: stand,
    credentials: {
      describe: async (): Promise<{ configured: boolean }> => ({ configured: true }),
      resolve: async (): Promise<{ value: string }> => ({ value: 'tok' }),
    },
    capabilities,
  }
  const ctx = {
    baseDir: dir,
    get: (key: string): unknown => services[key],
    inject: injecting(services),
    effect: (_fn: () => () => void): void => {},
    logger: () => ({ info() {}, error() {} }),
  }
  await apply(ctx as never, { accounts, quota: { now } } as never)
  assert.deepEqual(stand.spawned, [], 'registration must not spawn')
  return viewOf(capabilities)
}

const SIGNED_OUT = {
  'claude-code': ['Invalid API key · Please run /login', 'OAuth token has expired. Please run /login'],
  codex: ['Not logged in', 'Your access token could not be refreshed because your refresh token was already used. Please log out and sign in again.'],
} as const

for (const runtime of ['claude-code', 'codex'] as const) {
  for (const text of SIGNED_OUT[runtime]) {
    test(`${runtime}: "${text.slice(0, 30)}" makes the Account unavailable (signed out) until a later read succeeds`, async (t) => {
      const dir = tempDir('signed-out-')
      t.after(() => rmSync(dir, { recursive: true, force: true }))
      const errorFile = join(dir, 'error.txt')
      writeFileSync(errorFile, text)
      const spec: AccountConfig =
        runtime === 'codex'
          ? {
              ref: 'codex/x1',
              runtime,
              capabilities: ['research'],
              command: fakeQuotaCli(join(dir, 'cli'), {
                kind: 'codex',
                version: '0.166.0',
                errorFile,
                answer: codexRateLimits({ primary: { usedPercent: 17, windowDurationMins: 300, resetsAt: 1794319200 } }),
              }).command,
              codexHome: fakeCodexHome(join(dir, 'home'), 'codex-account'),
            }
          : {
              ref: 'claude-code/c1',
              runtime,
              capabilities: ['research'],
              command: fakeQuotaCli(join(dir, 'cli'), {
                kind: 'claude',
                version: '2.1.322',
                errorFile,
                answer: claudeUsage({ five_hour: { utilization: 42, resets_at: '2026-11-10T14:00:00.000Z' } }),
              }).command,
              claudeHome: fakeClaudeHome(join(dir, 'home'), { accountUuid: 'claude-account' }),
            }
      let now = Date.parse('2026-11-10T12:00:00.000Z')
      const row = await mount(dir, [spec], () => now)
      assert.equal((await row.accounts())[0]!.available, true, 'nothing is read at registration')
      const report = await row.quota(spec.ref)
      assert.equal((report as { signedOut?: boolean }).signedOut, true, JSON.stringify(report))
      const [signedOut] = await row.accounts()
      assert.equal(signedOut!.available, false)
      assert.equal(signedOut!.reason, 'signed out')
      rmSync(errorFile)
      now += 600_001
      assert.ok('windows' in (await row.quota(spec.ref)))
      assert.equal((await row.accounts())[0]!.available, true)
    })
  }
}

test('an unreadable quota that is not an authentication error leaves the Account available', async (t) => {
  const dir = tempDir('signed-out-')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const errorFile = join(dir, 'error.txt')
  writeFileSync(errorFile, 'scripted failure')
  const spec: AccountConfig = {
    ref: 'claude-code/c1',
    runtime: 'claude-code',
    capabilities: ['research'],
    command: fakeQuotaCli(join(dir, 'cli'), { kind: 'claude', version: '2.1.322', errorFile, answer: {} }).command,
    claudeHome: fakeClaudeHome(join(dir, 'home'), { accountUuid: 'claude-account' }),
  }
  const row = await mount(dir, [spec], () => Date.parse('2026-11-10T12:00:00.000Z'))
  const report = await row.quota(spec.ref)
  assert.ok('unreadable' in report && !report.signedOut)
  assert.equal((await row.accounts())[0]!.available, true)
})

for (const text of [
  'authentication failed or timed out',
  'Authentication required',
  'Verification Required',
  'Eligibility check failed: Your current account is not eligible for Antigravity. Verify your account to continue.',
]) {
  test(`antigravity: an ERROR result "${text}" is a signed-out read`, async (t) => {
    const dir = tempDir('signed-out-agy-')
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const home = join(dir, 'home')
    mkdirSync(home, { recursive: true })
    const bin = join(dir, 'agy')
    writeFileSync(bin, `#!/bin/sh\necho '{"status":"ERROR","error":"${text}"}'\n`)
    chmodSync(bin, 0o700)
    const report = await readAntigravityQuota({ subprocess, command: bin, home, group: 'gemini' })
    assert.deepEqual(report, { unreadable: `usage failed: ${text}`, signedOut: true })
  })
}

test('antigravity: another ERROR result or a missing group is not signed out', async (t) => {
  const dir = tempDir('signed-out-agy-')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = join(dir, 'home')
  mkdirSync(home, { recursive: true })
  const bin = join(dir, 'agy')
  writeFileSync(bin, `#!/bin/sh\necho '{"status":"ERROR","error":"Eligibility check failed: quota service unavailable"}'\n`)
  chmodSync(bin, 0o700)
  const report = await readAntigravityQuota({ subprocess, command: bin, home, group: 'gemini' })
  assert.ok('unreadable' in report && report.signedOut === undefined)
})
