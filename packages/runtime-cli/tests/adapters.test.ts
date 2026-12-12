/** The Runtime adapters (adapters/): one per CLI Runtime, found by name, so no other module branches on a Runtime's name. */
import assert from 'node:assert/strict'
import { linkSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fakeCodexHome, tempDir } from '../../testing/support/accounts.ts'
import { adapterFor } from '../src/adapters/index.ts'
import { agentWorker, type Account } from '../src/agent.ts'
import { RUNTIME_ABILITIES } from '../src/runtimes.ts'

const src = join(import.meta.dirname, '..', 'src')
const account = (runtime: Account['runtime'], extra: Partial<Account> = {}): Account => ({
  ref: `${runtime}/a`,
  runtime,
  capabilities: [],
  command: 'cli',
  version: async () => 'v',
  ...extra,
})

test('no `runtime ===` branch exists outside the adapters and the web seam (web.ts)', () => {
  const branch = /\bruntime\s*[!=]==?\s*['"`]|['"`](?:claude-code|codex|web)['"`]\s*[!=]==?\s*\S*runtime\b|\bcase\s+['"`](?:claude-code|codex)['"`]/
  const offenders = readdirSync(src)
    .filter((f) => f.endsWith('.ts') && f !== 'web.ts')
    .flatMap((f) =>
      readFileSync(join(src, f), 'utf8')
        .split('\n')
        .map((text, i) => ({ at: `${f}:${i + 1}`, text }))
        .filter(({ text }) => branch.test(text.replace(/\/\/.*$/, ''))),
    )
  assert.deepEqual(offenders, [])
})

test('every adapter is registered under its own Runtime name and declares abilities', () => {
  for (const runtime of ['claude-code', 'codex', 'antigravity'] as const) {
    assert.equal(adapterFor(runtime)?.runtime, runtime)
    assert.ok(RUNTIME_ABILITIES[runtime].length > 0)
  }
  assert.equal(adapterFor('unknown'), undefined)
})

test("an Account's Worker names the Provider of its Runtime: Anthropic, OpenAI, Google", () => {
  assert.deepEqual(
    (['claude-code', 'codex', 'antigravity'] as const).map((runtime) => agentWorker(account(runtime), {} as never, {} as never, '/unused').provider),
    ['anthropic', 'openai', 'google'],
  )
})

test('Claude Code preflight refuses without a token; with one it stages the token as the only variable', async () => {
  const adapter = adapterFor('claude-code')!
  assert.deepEqual(await adapter.preflight(account('claude-code', { token: async () => undefined })), {
    failed: 'claude-code/a: its token is not configured (system credentials set)',
  })
  const pre = await adapter.preflight(account('claude-code', { token: async () => 'tok' }))
  assert.ok('stage' in pre)
  assert.deepEqual((await pre.stage(tempDir())).env, { CLAUDE_CODE_OAUTH_TOKEN: 'tok' })
})

test('Codex preflight refuses without auth.json; staging copies it into a fresh home, and a refreshed login is kept', async () => {
  const adapter = adapterFor('codex')!
  const empty = tempDir()
  assert.deepEqual(await adapter.preflight(account('codex', { codexHome: empty })), { failed: `codex/a: no auth.json in ${empty} (codex login --device-auth)` })
  const home = fakeCodexHome(undefined, 'acct')
  const pre = await adapter.preflight(account('codex', { codexHome: home }))
  assert.ok('stage' in pre)
  const dir = tempDir()
  const staged = await pre.stage(dir)
  assert.equal(staged.env.CODEX_HOME, join(dir, 'codex-home'))
  const before = readFileSync(join(home, 'auth.json'), 'utf8')
  assert.equal(readFileSync(join(staged.env.CODEX_HOME!, 'auth.json'), 'utf8'), before)
  writeFileSync(join(staged.env.CODEX_HOME!, 'auth.json'), '{"refreshed":true}')
  await staged.finish()
  assert.equal(readFileSync(join(home, 'auth.json'), 'utf8'), '{"refreshed":true}')
})

test('i-32: refused staged auth leaves Account bytes unchanged and valid refreshed auth still copies back', async () => {
  const adapter = adapterFor('codex')!
  const home = fakeCodexHome(undefined, 'acct')
  const original = readFileSync(join(home, 'auth.json'), 'utf8')
  const outside = join(tempDir(), 'host-file')
  writeFileSync(outside, 'HOST-ONLY')
  const pre = await adapter.preflight(account('codex', { codexHome: home }))
  assert.ok('stage' in pre)
  const unchanged = () => assert.equal(readFileSync(join(home, 'auth.json'), 'utf8'), original)
  const mutations: Record<string, (dir: string) => void> = {
    absent: (dir) => rmSync(join(dir, 'codex-home', 'auth.json')),
    symlink: (dir) => (rmSync(join(dir, 'codex-home', 'auth.json')), symlinkSync(outside, join(dir, 'codex-home', 'auth.json'))),
    'hard link': (dir) => (rmSync(join(dir, 'codex-home', 'auth.json')), linkSync(outside, join(dir, 'codex-home', 'auth.json'))),
    'non-regular': (dir) => (rmSync(join(dir, 'codex-home', 'auth.json')), mkdirSync(join(dir, 'codex-home', 'auth.json'))),
    'linked home': (dir) => {
      const real = tempDir()
      writeFileSync(join(real, 'auth.json'), '{"refreshed":"elsewhere"}')
      renameSync(join(dir, 'codex-home'), join(dir, 'moved'))
      symlinkSync(real, join(dir, 'codex-home'))
    },
  }
  for (const [name, mutate] of Object.entries(mutations)) {
    const dir = tempDir()
    const staged = await pre.stage(dir)
    mutate(dir)
    await staged.finish()
    unchanged()
    assert.equal(readFileSync(outside, 'utf8'), 'HOST-ONLY', name)
  }
  // Unchanged bytes are not rewritten.
  const same = await pre.stage(tempDir())
  utimesSync(join(home, 'auth.json'), 1, 1)
  await same.finish()
  assert.equal(statSync(join(home, 'auth.json')).mtimeMs, 1000)
  // A legitimate refresh still copies back, with mode 0600.
  const good = await pre.stage(tempDir())
  writeFileSync(join(good.env.CODEX_HOME!, 'auth.json'), '{"refreshed":true}')
  await good.finish()
  assert.equal(readFileSync(join(home, 'auth.json'), 'utf8'), '{"refreshed":true}')
  assert.equal(statSync(join(home, 'auth.json')).mode & 0o777, 0o600)
})

test('two Attempts of one Codex Account that end together both keep their refresh (codexhome-1)', async () => {
  const adapter = adapterFor('codex')!
  const home = fakeCodexHome(undefined, 'acct')
  const pre = await adapter.preflight(account('codex', { codexHome: home }))
  assert.ok('stage' in pre)
  const a = await pre.stage(tempDir())
  const b = await pre.stage(tempDir())
  writeFileSync(join(a.env.CODEX_HOME!, 'auth.json'), '{"refresh":"a"}')
  writeFileSync(join(b.env.CODEX_HOME!, 'auth.json'), '{"refresh":"b"}')
  await Promise.all([a.finish(), b.finish()])
  assert.equal(readFileSync(join(home, 'auth.json'), 'utf8'), '{"refresh":"b"}')
  // A third Attempt staged afterwards starts from the kept refresh.
  const c = await pre.stage(tempDir())
  assert.equal(readFileSync(join(c.env.CODEX_HOME!, 'auth.json'), 'utf8'), '{"refresh":"b"}')
})

test('only Claude Code reports quota windows from its stream', () => {
  assert.equal(adapterFor('codex')!.rateLimitEvents, undefined)
  assert.deepEqual(adapterFor('claude-code')!.rateLimitEvents!('not json\n'), [])
})
