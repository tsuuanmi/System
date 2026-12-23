/**
 * The quota readings the Host keeps of its Accounts, on real DSH storage in a temporary home, and what `work.report`
 * says each week lost at its reset. The Workers are fakes behind the real port.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import { boot } from '@deepseek-ai/dsh-app-boot'
import { defineDomain, domainTable, type DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import { operations, type Quota } from '@system/api'
import type { Worker, WorkService } from '../src/index.ts'
import { openReadings, weeksOf, type Reading } from '../src/readings.ts'
import { recordSchema } from '../src/record.ts'

const HOUR = 3600_000
const profile = resolve(import.meta.dirname, 'cordis.yml')
const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString()
/** The storage rows alone, without the controller. */
const withoutWork = [{ id: 'work', disabled: true }]

/** A home of its own, and a start of the rows on it that the end of the test stops. */
function home(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'system-readings-'))
  let ctx: Context | undefined
  const stop = async () => {
    const running = ctx
    ctx = undefined
    await running?.fiber.dispose()
  }
  t.after(async () => {
    await stop()
    rmSync(dir, { recursive: true, force: true })
  })
  return {
    dir,
    stop,
    async start(patches: object[] = []): Promise<Context> {
      process.env.DSH_HOME = dir
      return (ctx = await boot('readings-test', profile, patches as never))
    },
  }
}

const week = (percentUsed: number, observedHoursAgo: number, resetHoursAgo: number): Quota => ({ observedAt: ago(observedHoursAgo), windows: { seven_day: { percentUsed, resetsAt: ago(resetHoursAgo) } } })

test('a reading of a Worker result and one of an asked Account are in the report after the Host was stopped and started on the same home', { timeout: 300_000 }, async (t) => {
  const site = home(t)
  const asked = week(70, 12, 10)
  const carried = week(40, 11, 10)
  const account = (ref: string, over: Partial<Worker>): Worker => ({
    ref, runtime: 'fake', login: ref, capabilities: ['brainstorm.idea', 'brainstorm.synthesis'], run: async () => ({ status: 'succeeded', text: 'An idea.' }), ...over,
  })
  const workers = () => [
    account('asked/1', { quota: async () => ({ quota: asked }) }),
    // Out of quota with no reading of it: what routing makes up then is not kept.
    account('silent/1', { run: async () => ({ status: 'failed', reason: 'out of quota', unavailable: 'quota' }) }),
    account('carried/1', { run: async () => ({ status: 'succeeded', text: 'An idea.', quota: carried }) }),
  ]
  const start = async (): Promise<WorkService> => {
    const work = (await site.start()).get('work')!
    for (const worker of workers()) work.registerWorker(worker)
    work.rowsMounted()
    return work
  }

  const first = await start()
  const { work: id } = await first.submit({ workflow: 'brainstorm', task: { title: 'Idea', goal: 'One idea.' } })
  for (let status = first.show(id)!.status; status === 'running'; status = first.show(id)!.status) await first.wait(id, 20)
  assert.equal(first.show(id)!.status, 'succeeded', first.show(id)!.reason)
  await site.stop()

  // Started again with no step to route: nothing is asked, so what the report says was kept.
  const again = await start()
  const report = await again.report({})
  operations['work.report'].result.parse(report)
  assert.deepEqual(report.weeks, [
    { account: 'asked/1', resetsAt: asked.windows.seven_day!.resetsAt, percentUsed: 70, observedAt: asked.observedAt, lost: 30 },
    { account: 'carried/1', resetsAt: carried.windows.seven_day!.resetsAt, percentUsed: 40, observedAt: carried.observedAt, lost: 60 },
    { account: 'silent/1', unknown: 'its provider gives no quota reading' },
  ])
  await site.stop()

  // The way back: the release before declares the two domains below, and opens them on this home.
  const db = new DatabaseSync(join(site.dir, 'state.sqlite'), { readOnly: true })
  assert.deepEqual(db.prepare('SELECT name, version FROM units ORDER BY name').all().map((row) => ({ ...row })), [{ name: 'system_artifacts', version: 1 }, { name: 'system_quota', version: 1 }, { name: 'system_work', version: 1 }])
  db.close()
  const { storageDomain } = await site.start(withoutWork)
  const before = await storageDomain.open(defineDomain({ name: 'system_work', version: 1, tables: { work: domainTable(recordSchema) } }))
  assert.deepEqual([...before.table('work').keys()], [id])
  await before.close()
  const readings = await openReadings(storageDomain)
  const kept = readings.all() as Reading[]
  await readings.close()
  assert.deepEqual([...new Set(kept.map(({ ref, attempt }) => `${ref} ${attempt?.startsWith(`${id}.`) ? 'of an Attempt' : 'asked'}`))].sort(), ['asked/1 asked', 'carried/1 of an Attempt'])
})

test('a reading is stored once, and one observed more than 90 days ago is gone after the next is kept', { timeout: 300_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-01T00:00:00.000Z') })
  const site = home(t)
  const open = async () => openReadings((await site.start(withoutWork)).storageDomain)
  const first = await open()
  const old = week(10, 89 * 24, 0)
  first.keep('a/1', old, 'the-attempt')
  first.keep('a/1', old)
  await first.close()
  await site.stop()

  const second = await open()
  assert.deepEqual(second.all(), [{ ref: 'a/1', ...old, attempt: 'the-attempt' }])
  t.mock.timers.tick(2 * 24 * HOUR)
  const next = week(20, 0, -24)
  second.keep('a/1', next)
  second.keep('b/1', old)
  await second.close()
  await site.stop()
  assert.deepEqual((await open()).all(), [{ ref: 'a/1', ...next }])
})

test('readings that cannot be opened or written fail nothing, and the report says why it has none', async (t) => {
  const said = t.mock.method(process.stderr, 'write', () => true)
  const refusing = (open: () => Promise<unknown>) => ({ open }) as unknown as DomainFacility
  const unopened = await openReadings(refusing(async () => { throw new Error('the store is damaged') }))
  unopened.keep('a/1', week(10, 1, 0))
  await unopened.close()
  assert.deepEqual(weeksOf({ readings: unopened.all(), accounts: [{ ref: 'a/1', asks: true }], from: -Infinity, to: Infinity, now: Date.now() }), [{ account: 'a/1', unknown: 'the kept readings cannot be read: the store is damaged' }])

  const unwritten = await openReadings(refusing(async () => ({ table: () => ({ get: () => undefined, put: async () => { throw new Error('the disk is full') } }), close: async () => {} })))
  unwritten.keep('a/1', week(10, 1, 0))
  await unwritten.close()
  assert.match(String(said.mock.calls.at(-1)!.arguments[0]), /a quota reading of a\/1 could not be kept: the disk is full/)
})

test('a week lost what the last reading before its reset left: unknown when that reading is old, and no loss when it was reset early', () => {
  const at = (day: number, time = '00:00:00') => `2026-12-${String(day).padStart(2, '0')}T${time}.000Z`
  const read = (ref: string, observedAt: string, percentUsed: number, resetsAt: string): Reading => ({ ref, observedAt, windows: { seven_day: { percentUsed, resetsAt }, five_hour: { percentUsed: 99, resetsAt: at(30) } } })
  const readings = [
    // The reset time moves by seconds; a service that lags behind still names it after it has passed.
    read('drifting/1', at(9, '23:00:00'), 55, at(10, '00:00:30')),
    read('drifting/1', at(9, '20:00:00'), 50, at(10)),
    read('drifting/1', at(10, '01:00:00'), 100, at(10)),
    read('drifting/1', at(16, '17:59:59'), 80, at(17)),
    // The week that still runs.
    read('drifting/1', at(21), 5, at(24)),
    // A new reset time, read before the old one had passed.
    read('early/1', at(9), 90, at(12)),
    read('early/1', at(10), 2, at(17)),
    read('early/1', at(16, '18:00:00'), 30, at(17)),
    { ref: 'hours/1', observedAt: at(9), windows: { five_hour: { percentUsed: 10, resetsAt: at(9, '01:00:00') } } },
  ]
  const accounts = [{ ref: 'drifting/1', asks: true }, { ref: 'new/1', asks: true }, { ref: 'silent/1', asks: false }]
  const weeks = (from: string, to: string) => weeksOf({ readings, accounts, from: Date.parse(from), to: Date.parse(to), now: Date.parse(at(23)) })
  const none = [
    { account: 'hours/1', unknown: 'no kept reading names the reset of a week' },
    { account: 'new/1', unknown: 'no reading of it is kept' },
    { account: 'silent/1', unknown: 'its provider gives no quota reading' },
  ]
  assert.deepEqual(weeks(at(1), at(30)), [
    { account: 'drifting/1', resetsAt: at(10, '00:00:30'), percentUsed: 55, observedAt: at(9, '23:00:00'), lost: 45 },
    { account: 'drifting/1', resetsAt: at(17), percentUsed: 80, observedAt: at(16, '17:59:59'), unknown: 'the last reading is more than 6 hours older than the reset' },
    { account: 'early/1', resetsAt: at(12), percentUsed: 90, observedAt: at(9), resetEarlyBy: at(10) },
    { account: 'early/1', resetsAt: at(17), percentUsed: 30, observedAt: at(16, '18:00:00'), lost: 70 },
    ...none,
  ])
  // A week is of the period it ended in: an early reset ends it when it is seen.
  assert.deepEqual(weeks(at(11), at(17)), none)
})
