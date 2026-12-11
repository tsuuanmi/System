/** signout-1: an Attempt that fails `signed-out` takes its Account out of routing until its credential changes or a later read or Attempt succeeds. */
import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { TASK_KIND, taskSchema, type WorkerPort, type WorkerRequest } from '@system/work'
import { fakeClaudeHome, tempDir } from '../../testing/support/accounts.ts'
import { memoryArtifacts } from '../../testing/support/memory.ts'
import { nodeSubprocess } from '../../testing/support/process.ts'
import { observed, viewOf } from '../../testing/support/accounts-view.ts'
import { apply, type AccountConfig } from '../src/index.ts'

const fake = join(dirname(fileURLToPath(import.meta.url)), 'fake-agent.mjs')

/** A store that outlives a row: what a new row on the same store reads is what the earlier one wrote (the Host's `system_agents` domain). */
type Store = Map<string, Map<string, unknown>>
const storeOf = (store: Store) => ({
  open: async () => ({
    table: (name: string) => {
      const rows = store.get(name) ?? store.set(name, new Map()).get(name)!
      return {
        get: (key: string) => rows.get(key),
        put: async (key: string, value: unknown) => void rows.set(key, value),
        delete: async (key: string) => rows.delete(key),
        entries: () => rows.entries(),
      }
    },
    close: async () => {},
  }),
})

async function mount(
  dir: string,
  account: AccountConfig,
  credential: { value: string },
  extra: { store?: Store; subprocess?: ReturnType<typeof nodeSubprocess> } = {},
) {
  const { artifacts } = memoryArtifacts({ ...TASK_KIND, content: taskSchema })
  let worker: WorkerPort | undefined
  const capabilities = observed((w) => (worker = w))
  const services: Record<string, unknown> = {
    storageDomain: extra.store
      ? storeOf(extra.store)
      : { open: async () => ({ table: () => ({ get: () => undefined, put: async () => {}, delete: async () => false }), close: async () => {} }) },
    dshHomePath: (...segments: string[]) => join(dir, ...segments),
    artifacts,
    subprocess: extra.subprocess ?? nodeSubprocess(),
    credentials: {
      describe: async () => ({ configured: true }),
      resolve: async () => ({ value: credential.value }),
    },
    capabilities,
  }
  const ctx = {
    baseDir: dir,
    get: (key: string): unknown => services[key],
    inject: (_n: string[], cb: (c: { get(key: string): unknown }) => void) => cb({ get: (key) => services[key] }),
    effect: () => {},
    logger: () => ({ info() {}, error() {} }),
  }
  await apply(ctx as never, { accounts: [account] } as never)
  const run = async (instructions: string) => {
    const task = await artifacts.put({
      ...TASK_KIND,
      content: { instructions },
      inputs: [],
      classification: 'local-private',
      producer: { type: 'operator', ref: 'tester' },
    })
    const request: WorkerRequest = {
      workId: 'work:test',
      attemptId: `attempt:${Math.random().toString(16).slice(2)}`,
      stepId: 'implement',
      capabilities: ['research'],
      inputs: { task: task.id },
      outputs: [],
      signal: new AbortController().signal,
    }
    return worker!.run(request)
  }
  return { ...viewOf(capabilities), run, recheck: () => worker!.recheck?.() }
}

const claude = (dir: string, extra: Partial<AccountConfig> = {}): AccountConfig => ({
  ref: 'claude-code/1',
  runtime: 'claude-code',
  capabilities: ['research'],
  command: fake,
  claudeHome: fakeClaudeHome(join(dir, 'home'), { accountUuid: 'claude-account' }),
  ...extra,
})

test('an Attempt failing signed-out makes the Account unavailable; a changed credential makes it available again', async (t) => {
  const dir = tempDir('signout-')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const credential = { value: 'revoked-token' }
  const row = await mount(dir, claude(dir, { tokenRef: 'MY_TOKEN' }), credential)
  assert.equal((await row.accounts())[0]!.available, true)
  const result = await row.run('FAKE:signedout')
  assert.deepEqual(result.failure, { kind: 'signed-out', cause: 'http-401' })
  const [out] = await row.accounts()
  assert.equal(out!.available, false)
  assert.equal(out!.reason, 'signed out')
  assert.equal((await row.accounts())[0]!.available, false, 'the same credential keeps it out')
  credential.value = 'new-token'
  assert.equal((await row.accounts())[0]!.available, true)
})

test('an Attempt of an Account with no tokenRef failing signed-out leaves the set only on a later success', async (t) => {
  const dir = tempDir('signout-')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const row = await mount(dir, claude(dir), { value: 'tok' })
  await row.run('FAKE:signedout')
  assert.equal((await row.accounts())[0]!.available, false)
  assert.equal((await row.accounts())[0]!.reason, 'signed out')
})

test('a later successful Attempt brings the Account back', async (t) => {
  const dir = tempDir('signout-')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const row = await mount(dir, claude(dir, { tokenRef: 'MY_TOKEN' }), { value: 'tok' })
  await row.run('FAKE:signedout')
  assert.equal((await row.accounts())[0]!.available, false)
  const ok = await row.run('hello')
  assert.equal(ok.status, 'succeeded', ok.reason)
  assert.equal((await row.accounts())[0]!.available, true)
})

test('lockkind-3: an attempt failing locked stores the lock; a new row on the same store shows the Account locked and spawns no quota reader for it', async (t) => {
  const dir = tempDir('lock-')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = join(dir, 'agy-home')
  mkdirSync(join(home, '.gemini', 'antigravity-cli'), { recursive: true })
  writeFileSync(join(home, '.gemini', 'antigravity-cli', 'antigravity-oauth-token'), '{}')
  const agy = (): AccountConfig => ({ ref: 'antigravity/1', runtime: 'antigravity', capabilities: ['research'], command: fake, agyHome: home })
  const store: Store = new Map()
  const first = await mount(dir, agy(), { value: 'tok' }, { store })
  assert.equal((await first.accounts())[0]!.available, true)
  const result = await first.run('FAKE:locked')
  assert.equal(result.failure?.kind, 'locked')
  const stored = [...(store.get('lock') ?? [])]
  assert.deepEqual(
    stored.map(([ref]) => ref),
    ['antigravity/1'],
  )
  assert.equal(typeof (stored[0]![1] as { at: unknown }).at, 'number')
  assert.match((stored[0]![1] as { attempt: string }).attempt, /^attempt:/)
  const locked = { unreadable: 'locked by its provider', locked: true }
  assert.deepEqual(await first.quota('antigravity/1'), locked)
  // A new row on the same store: the Host restarted.
  const stand = nodeSubprocess()
  const second = await mount(dir, agy(), { value: 'tok' }, { store, subprocess: stand })
  const [status] = await second.accounts()
  assert.equal(status!.available, false)
  assert.equal(status!.reason, 'locked by its provider')
  // Listing asks the CLI's version; asking for the quota spawns nothing more.
  const spawned = stand.spawned.length
  assert.deepEqual(await second.quota('antigravity/1'), locked)
  assert.deepEqual(await second.quota('antigravity/1', true), locked)
  assert.equal(stand.spawned.length, spawned)
  // A successful attempt of the row does not clear it.
  await second.run('hello')
  assert.equal((await second.accounts())[0]!.available, false)
  assert.equal((await (await mount(dir, agy(), { value: 'tok' }, { store })).accounts())[0]!.available, false, 'a third row still reads it')
})

test('lockkind-4: recheck removes a stored lock and says when it was recorded; on an Account that is not locked it changes nothing; neither spawns a process', async (t) => {
  const dir = tempDir('lock-')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = join(dir, 'agy-home')
  mkdirSync(join(home, '.gemini', 'antigravity-cli'), { recursive: true })
  writeFileSync(join(home, '.gemini', 'antigravity-cli', 'antigravity-oauth-token'), '{}')
  const agy = (): AccountConfig => ({ ref: 'antigravity/1', runtime: 'antigravity', capabilities: ['research'], command: fake, agyHome: home })
  const store: Store = new Map()
  const stand = nodeSubprocess()
  const row = await mount(dir, agy(), { value: 'tok' }, { store, subprocess: stand })
  const spawned = stand.spawned.length
  assert.deepEqual(await row.recheck(), { ready: true, state: 'ready', detail: 'not locked' })
  assert.equal((await row.accounts())[0]!.available, true)
  await row.run('FAKE:locked')
  const at = new Date((store.get('lock')!.get('antigravity/1') as { at: number }).at).toISOString()
  assert.equal((await row.accounts())[0]!.available, false)
  const after = stand.spawned.length
  const report = await row.recheck()
  assert.equal(report!.ready, true)
  assert.equal(report!.state, 'ready')
  assert.ok(report!.detail.includes(at), report!.detail)
  assert.equal(stand.spawned.length, after, 'recheck spawns nothing')
  assert.equal(store.get('lock')!.size, 0)
  assert.equal((await row.accounts())[0]!.available, true)
  assert.equal((await (await mount(dir, agy(), { value: 'tok' }, { store })).accounts())[0]!.available, true, 'a new row reads no lock')
  assert.equal(spawned <= after, true)
})
