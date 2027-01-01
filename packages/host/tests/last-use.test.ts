/** The day each operation was last used: through real Hosts on a temporary home, and on real DSH storage with a clock of the test. */
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { boot } from '@deepseek-ai/dsh-app-boot'
import type { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import { request, socketPath } from '@system/api/socket'
import { openLastUse } from '../src/last-use.ts'
import { serveHost, temporaryHome } from './support/process.ts'

const today = () => new Date().toISOString().slice(0, 10)

function inStore<T>(home: string, act: (store: DatabaseSync) => T): T {
  const store = new DatabaseSync(join(home, 'state.sqlite'))
  try {
    return act(store)
  } finally {
    store.close()
  }
}
/** Holds each write back for a second, so that a Host told to stop at once still has it queued. */
const LATE = `data:text/javascript,${encodeURIComponent(`
  import timers from 'node:timers/promises'
  import { syncBuiltinESMExports } from 'node:module'
  timers.setImmediate = () => timers.setTimeout(1000)
  syncBuiltinESMExports()
`)}`
const kept = (home: string) =>
  inStore(home, (store) =>
    store
      .prepare('SELECT key, value FROM u_system_operations_last_use ORDER BY key')
      .all()
      .map(({ key, value }) => [key, JSON.parse(String(value))]),
  )

test('a Host keeps the day of an answered operation and of no other, and one whose record cannot be written or opened answers and stops all the same', {
  timeout: 180_000,
}, async (t) => {
  const home = temporaryHome('system-last-use-')
  /** One run of a Host, told to stop as soon as `calls` has its last answer; what it wrote to stderr about the last use. */
  const run = async (calls: (ask: (name: string, params?: object, machine?: string) => Promise<unknown>) => Promise<void>) => {
    const host = await serveHost({ ...process.env, SYSTEM_HOME: home }, ({ child }) => t.after(() => child.kill('SIGKILL')), { node: ['--import', LATE] })
    await calls((name, params = {}, machine) => request(socketPath(home), name, params, undefined, machine))
    host.child.kill('SIGTERM')
    assert.equal(await host.exited, 0, host.output.stderr)
    return host.output.stderr.split('\n').filter((line) => line.includes('last use'))
  }

  const from = today()
  const said = await run(async (ask) => {
    await assert.rejects(ask('host.nothing'), { code: 'unknown_operation' })
    await assert.rejects(ask('work.list', { limit: 'many' }), { code: 'invalid_params' })
    await assert.rejects(ask('work.show', { work: `w-${'0'.repeat(16)}` }), { code: 'not_found' })
    await assert.rejects(ask('schedule.list', {}, 'unknown-machine'), { code: 'refused' })
    await ask('host.status')
  })
  assert.deepEqual(said, [])
  const first = kept(home)
  // The run can pass midnight.
  const day = first[0]?.[1].day === from ? from : today()
  assert.deepEqual(first, [['host.status', { operation: 'host.status', day }]])

  inStore(home, (store) => store.exec(`CREATE TRIGGER full BEFORE INSERT ON u_system_operations_last_use BEGIN SELECT RAISE(ABORT, 'the disk is full'); END`))
  const unwritten = await run(async (ask) => {
    for (let n = 0; n < 2; n++) assert.ok(await ask('work.list'))
  })
  assert.equal(unwritten.length, 1, unwritten.join('\n'))
  assert.match(unwritten[0]!, /^host: the last use of work\.list could not be kept: the disk is full$/)
  assert.deepEqual(kept(home), first)

  inStore(home, (store) => store.exec(`UPDATE units SET version = 2 WHERE name = 'system_operations'`))
  const unopened = await run(async (ask) => {
    for (const name of ['work.list', 'host.status']) assert.ok(await ask(name))
  })
  assert.equal(unopened.length, 1, unopened.join('\n'))
  assert.match(unopened[0]!, /^host: the last use of operations cannot be opened, and none is kept: .*version 2/)
})

test('an operation is written once a UTC day, also after a start in between, and a later day replaces the one before', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-31T00:00:00.000Z') })
  const home = temporaryHome('system-last-use-')
  const writes: unknown[] = []
  /** The storage rows alone on the same home, started, asked and stopped at once. */
  const run = async (...operations: string[]) => {
    process.env.DSH_HOME = home
    const ctx = await boot('last-use-test', resolve(import.meta.dirname, '../../work/tests/cordis.yml'), [{ id: 'work', disabled: true }] as never)
    try {
      ctx.on('domain/changed', ({ domain, key }) => void writes.push([domain, key]))
      const lastUse = await openLastUse(ctx.storageDomain)
      for (const operation of operations) lastUse.keep(operation)
      await lastUse.close()
    } finally {
      await ctx.fiber.dispose()
    }
  }
  const status = ['system_operations', 'host.status']
  await run('host.status', 'host.status')
  assert.deepEqual(writes, [status])
  t.mock.timers.tick(24 * 3600_000 - 1)
  await run('host.status', 'work.list')
  assert.deepEqual(writes, [status, ['system_operations', 'work.list']])
  t.mock.timers.tick(1)
  await run('host.status')
  assert.deepEqual(writes, [status, ['system_operations', 'work.list'], status])
  assert.deepEqual(kept(home), [
    ['host.status', { operation: 'host.status', day: '2027-01-01' }],
    ['work.list', { operation: 'work.list', day: '2026-12-31' }],
  ])
})

test('a write begins only after the answer could go out, and closing waits for the one that is queued', async () => {
  const steps: string[] = []
  const lastUse = await openLastUse({
    open: async () => ({
      table: () => ({
        entries: () => [],
        put: async (key: string) => {
          steps.push(`${key} begins`)
          await new Promise((done) => setTimeout(done, 20))
          steps.push(`${key} is written`)
        },
      }),
      close: async () => void steps.push('closed'),
    }),
  } as unknown as DomainFacility)
  lastUse.keep('host.status')
  // What the socket does with an answer takes some turns of the microtask queue and none of the event loop.
  for (let turn = 0; turn < 50; turn++) await undefined
  steps.push('answered')
  await lastUse.close()
  lastUse.keep('work.list')
  await new Promise((done) => setTimeout(done, 20))
  assert.deepEqual(steps, ['answered', 'host.status begins', 'host.status is written', 'closed'])
})
