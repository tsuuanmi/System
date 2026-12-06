/**
 * plug-13 (ADR-0017 decision 4): `runtime-cli`, `runtime-web` and `system-app` export `Config` as a Cordis schema, so the Loader validates
 * a row's config at activation and refuses a wrongly typed field, naming it. The shipped patch's accounts still validate.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { parse } from 'yaml'

/** The row ids are the packages' names (ADR-0018 decision 4, rt-4). */
const DIRS: Record<string, string> = { 'runtime-cli': 'runtime-cli', 'runtime-web': 'runtime-web' }
const SERVICES = ['storageDomain', 'attachments', 'artifacts', 'capabilities', 'credentials', 'subprocess']

/** Activates one row through a real Loader, the services it injects standing as empty objects; resolves with the fiber's startup error. */
async function activate(id: string, config: unknown): Promise<unknown> {
  const root = new Context()
  for (const service of SERVICES) root.provide(service as never, {} as never)
  await root.plugin(Loader, { baseUrl: import.meta.url })
  const loader = (
    root as unknown as {
      loader: { create(options: object): Promise<string>; await(): Promise<void>; resolve(id: string): { fiber: { await(): Promise<unknown> } } }
    }
  ).loader
  await loader.create({ id, name: pathToFileURL(new URL(`../../${DIRS[id] ?? id}/src/index.ts`, import.meta.url).pathname).href, config })
  await loader.await()
  try {
    await loader.resolve(id).fiber.await()
    return undefined
  } catch (error) {
    return error
  } finally {
    await root.fiber.dispose()
  }
}

const account = { ref: 'claude-code/1', runtime: 'claude-code', capabilities: ['research'] }
const wrong: { id: string; config: unknown; message: RegExp }[] = [
  { id: 'runtime-cli', config: 'oops', message: /expected object but got oops/ },
  { id: 'runtime-cli', config: { accounts: [{ ...account, maxConcurrentAttempts: 'two' }] }, message: /maxConcurrentAttempts expected number but got two/ },
  { id: 'runtime-cli', config: { accounts: [{ ...account, capabilities: 'research' }] }, message: /capabilities/ },
  { id: 'runtime-cli', config: { accounts: [{ ref: 'a', runtime: 'codex' }] }, message: /capabilities/ },
  { id: 'runtime-cli', config: { accounts: [{ ...account, models: { economy: 1 } }] }, message: /models/ },
  { id: 'runtime-cli', config: { attemptTimeoutMinutes: 'soon' }, message: /attemptTimeoutMinutes expected number but got soon/ },
  { id: 'runtime-cli', config: { quotaCeilingPercent: '80' }, message: /quotaCeilingPercent expected number but got 80/ },
  { id: 'runtime-web', config: { attemptTimeoutMinutes: 'soon' }, message: /attemptTimeoutMinutes expected number but got soon/ },
  { id: 'runtime-web', config: { accounts: [{ ref: 'web/chatgpt/1', capabilities: 'research' }] }, message: /capabilities/ },
  {
    id: 'runtime-web',
    config: { accounts: [{ ref: 'web/chatgpt/1', capabilities: [], cooldownSeconds: 'soon' }] },
    message: /cooldownSeconds/,
  },
  { id: 'runtime-web', config: { keepChromeSeconds: 'always' }, message: /keepChromeSeconds expected number but got always/ },
  {
    id: 'runtime-web',
    config: { accounts: [{ ref: 'web/chatgpt/1', capabilities: [], keepChromeSeconds: 'always' }] },
    message: /keepChromeSeconds/,
  },
]

for (const { id, config, message } of wrong) {
  test(`the Loader refuses a ${id} row with ${JSON.stringify(config)} at activation, naming the field`, async () => {
    const error = await activate(id, config)
    assert.ok(error instanceof Error, 'activation must fail')
    assert.equal(error.name, 'ValidationError', String(error))
    assert.match(error.message, message)
  })
}

test('the shipped patch accounts and the defaults of today validate', async () => {
  const agents = await import('../../runtime-cli/src/index.ts')
  const web = await import('../../runtime-web/src/index.ts')
  const app = await import('../../cli/src/row.ts')
  const check = (schema: unknown, value: unknown) => (schema as { (value: unknown): any })(value)
  const patch = parse(readFileSync(new URL('../../bundle/cordis.patch.yml', import.meta.url), 'utf8')) as { insert: { id: string; config?: unknown }[] }[]
  const row = patch.flatMap((entry) => entry.insert ?? []).find((entry) => entry.id === 'runtime-cli')!
  const config = check(agents.Config, row.config)
  assert.equal(config.accounts.length, 2)
  assert.equal(config.accounts[0].models.frontier, 'opus')
  assert.equal(config.attemptStallMinutes, 60)
  assert.deepEqual(check(agents.Config, undefined).accounts, [])
  assert.deepEqual(check(web.Config, undefined).accounts, [])
  assert.deepEqual(check(app.Config, undefined), {})
})

test('an unset list, map or budget stays unset: the schema adds no [] or {} that apply would read as a value', async () => {
  const agents = await import('../../runtime-cli/src/index.ts')
  const web = await import('../../runtime-web/src/index.ts')
  const config = (agents.Config as unknown as { (value: unknown): any })({
    accounts: [{ ref: 'claude-code/1', runtime: 'claude-code', capabilities: ['research'] }],
  })
  const account = config.accounts[0]
  for (const field of ['models', 'attemptBudget']) assert.equal(account[field], undefined, field)
  const webAccount = (web.Config as unknown as { (value: unknown): any })({ accounts: [{ ref: 'web/chatgpt/1', capabilities: ['research'] }] }).accounts[0]
  for (const field of ['cooldownSeconds', 'timeouts']) assert.equal(webAccount[field], undefined, field)
  assert.equal(config.attemptBudget, undefined)
  assert.equal(config.quota, undefined)
})
