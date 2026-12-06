/** signout-1: an Attempt that fails `signed-out` takes its Account out of routing until its credential changes or a later read or Attempt succeeds. */
import assert from 'node:assert/strict'
import { rmSync } from 'node:fs'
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

async function mount(dir: string, account: AccountConfig, credential: { value: string }) {
  const { artifacts } = memoryArtifacts({ ...TASK_KIND, content: taskSchema })
  let worker: WorkerPort | undefined
  const capabilities = observed((w) => (worker = w))
  const services: Record<string, unknown> = {
    storageDomain: { open: async () => ({ table: () => ({ get: () => undefined, put: async () => {} }), close: async () => {} }) },
    dshHomePath: (...segments: string[]) => join(dir, ...segments),
    artifacts,
    subprocess: nodeSubprocess(),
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
  return { ...viewOf(capabilities), run }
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
