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
import { z } from 'zod'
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

const week = (percentUsed: number, observedHoursAgo: number, resetHoursAgo: number): Quota => ({
  observedAt: ago(observedHoursAgo),
  windows: { seven_day: { percentUsed, resetsAt: ago(resetHoursAgo) } },
})

test('a reading of a Worker result and one of an asked Account are in the report after the Host was stopped and started on the same home', {
  timeout: 300_000,
}, async (t) => {
  const site = home(t)
  const asked: Quota = { ...week(70, 12, 10), resets: { available: 2, known: [{ name: 'Full reset', until: ago(-48) }, { name: 'Another' }] } }
  const carried = week(40, 11, 10)
  const account = (ref: string, over: Partial<Worker>): Worker => ({
    ref,
    runtime: 'fake',
    login: ref,
    capabilities: ['brainstorm.idea', 'brainstorm.synthesis'],
    run: async () => ({ status: 'succeeded', text: 'An idea.' }),
    ...over,
  })
  const workers = () => [
    account('asked/1', { quota: async () => ({ quota: asked }) }),
    // Out of quota with no reading of it: what routing makes up then is not kept.
    account('silent/1', { run: async () => ({ status: 'failed', reason: 'out of quota', unavailable: 'quota' }) }),
    account('carried/1', { run: async () => ({ status: 'succeeded', text: 'An idea.', quota: carried }) }),
  ]
  let host: Context
  const start = async (): Promise<WorkService> => {
    host = await site.start()
    const work = host.get('work')!
    for (const worker of workers()) work.registerWorker(worker)
    work.rowsMounted()
    return work
  }

  const first = await start()
  const { work: id } = await first.submit({ workflow: 'brainstorm', task: { title: 'Idea', goal: 'One idea.' } })
  for (let status = first.show(id)!.status; status === 'running'; status = first.show(id)!.status) await first.wait(id, 20)
  assert.equal(first.show(id)!.status, 'succeeded', first.show(id)!.reason)
  const { workers: listed } = operations['worker.list'].result.parse({ workers: first.workers() })
  assert.deepEqual(listed.find(({ ref }) => ref === 'asked/1')!.quota, asked)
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
  // The row that stops alone closes its domain: the Host still runs, and the domain can be opened again.
  await [...host!.loader.entries()].find((entry) => entry.options.id === 'work')!.update({ disabled: true })
  const reopened = await openReadings(host!.storageDomain)
  assert.ok(Array.isArray(reopened.all()), String(reopened.all()))
  await reopened.close()
  await site.stop()

  // The way back: the release before declares the two domains below, and opens them on this home.
  const db = new DatabaseSync(join(site.dir, 'state.sqlite'), { readOnly: true })
  assert.deepEqual(
    db
      .prepare('SELECT name, version FROM units ORDER BY name')
      .all()
      .map((row) => ({ ...row })),
    [
      { name: 'system_artifacts', version: 1 },
      { name: 'system_artifacts_removed', version: 1 },
      { name: 'system_quota', version: 1 },
      { name: 'system_work', version: 1 },
    ],
  )
  db.close()
  const { storageDomain } = await site.start(withoutWork)
  const before = await storageDomain.open(defineDomain({ name: 'system_work', version: 1, tables: { work: domainTable(recordSchema) } }))
  assert.deepEqual([...before.table('work').keys()], [id])
  await before.close()
  const readings = await openReadings(storageDomain)
  const kept = readings.all() as Reading[]
  await readings.close()
  // Stored with the resets of the one that has them; the one without is read all the same.
  assert.deepEqual(Object.fromEntries(kept.map(({ ref, resets }) => [ref, resets])), { 'asked/1': asked.resets, 'carried/1': undefined })
  assert.deepEqual([...new Set(kept.map(({ ref, attempt }) => `${ref} ${attempt?.startsWith(`${id}.`) ? 'of an Attempt' : 'asked'}`))].sort(), [
    'asked/1 asked',
    'carried/1 of an Attempt',
  ])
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

  // A later release stores a field this one does not know, in the reading and in a window of it.
  const later = week(30, 0, -48)
  const { storageDomain } = await site.start(withoutWork)
  const domain = await storageDomain.open(
    defineDomain({ name: 'system_quota', version: 1, tables: { readings: domainTable<string, object>(z.looseObject({})) } }),
  )
  const resets = { available: 1, known: [{ name: 'Full reset' }] }
  await domain.table('readings').put('later', {
    ref: 'c/1',
    observedAt: later.observedAt,
    plan: 'new',
    windows: { seven_day: { ...later.windows.seven_day, model: 'new' } },
    resets: { ...resets, spent: 1, known: [{ ...resets.known[0], kind: 'new' }] },
  })
  await domain.close()
  await site.stop()
  const third = await open()
  assert.deepEqual(third.all(), [
    { ref: 'a/1', ...next },
    { ref: 'c/1', ...later, resets },
  ])
  await third.close()

  // The old ones are looked for once a day, not at each reading kept. In memory, so that closing only waits for the queue.
  const stored = new Map<string, Reading>()
  let scans = 0
  const counted = await openReadings({
    open: async () => ({
      table: () => ({
        get: (key: string) => stored.get(key),
        put: async (key: string, reading: Reading) => void stored.set(key, reading),
        entries: () => (scans++, [...stored]),
        deleteMany: async (keys: string[]) => keys.forEach((key) => stored.delete(key)),
      }),
      close: async () => {},
    }),
  } as unknown as DomainFacility)
  const aging = week(10, 89.5 * 24, 0)
  counted.keep('a/1', aging)
  counted.keep('a/1', week(20, 0, -24))
  await counted.close()
  assert.deepEqual([stored.size, scans], [2, 1])
  t.mock.timers.tick(24 * HOUR)
  counted.keep('a/1', week(30, 0, -24))
  await counted.close()
  assert.ok(![...stored.values()].some((reading) => reading.observedAt === aging.observedAt))
  assert.equal(stored.size, 2)
})

test('readings that cannot be opened or written fail nothing, and the report says why it has none', async (t) => {
  const said = t.mock.method(process.stderr, 'write', () => true)
  const refusing = (open: () => Promise<unknown>) => ({ open }) as unknown as DomainFacility
  const unopened = await openReadings(
    refusing(async () => {
      throw new Error('the store is damaged')
    }),
  )
  unopened.keep('a/1', week(10, 1, 0))
  await unopened.close()
  assert.deepEqual(
    weeksOf({ readings: unopened.all(), accounts: [{ ref: 'a/1', asks: true }], endOf: () => undefined, from: -Infinity, to: Infinity, now: Date.now() }),
    [{ account: 'a/1', unknown: 'the kept readings cannot be read: the store is damaged' }],
  )

  const unwritten = await openReadings(
    refusing(async () => ({
      table: () => ({
        get: () => undefined,
        put: async () => {
          throw new Error('the disk is full')
        },
      }),
      close: async () => {},
    })),
  )
  unwritten.keep('a/1', week(10, 1, 0))
  await unwritten.close()
  assert.match(String(said.mock.calls.at(-1)!.arguments[0]), /a quota reading of a\/1 could not be kept: the disk is full/)
})

test('a week lost what the last reading before its reset left: unknown when that reading is old, and no loss when it was reset early', () => {
  const at = (day: number, time = '00:00:00') => `2026-12-${String(day).padStart(2, '0')}T${time}.000Z`
  const read = (ref: string, observedAt: string, percentUsed: number, resetsAt: string): Reading => ({
    ref,
    observedAt,
    windows: { seven_day: { percentUsed, resetsAt }, five_hour: { percentUsed: 99, resetsAt: at(30) } },
  })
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
    // A week not started: nothing is used, and the reset time moves forward with each reading until the first use.
    read('fresh/1', at(1, '11:00:00'), 0, at(8, '11:00:00')),
    read('fresh/1', at(2, '11:00:00'), 0, at(9, '11:00:00')),
    read('fresh/1', at(3, '11:00:00'), 0, at(10, '11:00:00')),
    read('fresh/1', at(4), 5, at(10, '20:00:00')),
    read('fresh/1', at(10, '19:00:00'), 60, at(10, '20:00:00')),
    // Reset early after use, to a time only two hours later.
    read('gap/1', at(21), 40, at(23, '12:00:00')),
    read('gap/1', at(22), 1, at(23, '14:00:00')),
    { ref: 'hours/1', observedAt: at(9), windows: { five_hour: { percentUsed: 10, resetsAt: at(9, '01:00:00') } } },
  ]
  const accounts = [
    { ref: 'drifting/1', asks: true },
    { ref: 'new/1', asks: true },
    { ref: 'silent/1', asks: false },
  ]
  const weeks = (from: string, to: string) =>
    weeksOf({ readings, accounts, endOf: () => undefined, from: Date.parse(from), to: Date.parse(to), now: Date.parse(at(23)) })
  const none = [
    { account: 'hours/1', unknown: 'no kept reading names the reset of a week' },
    { account: 'new/1', unknown: 'no reading of it is kept' },
    { account: 'silent/1', unknown: 'its provider gives no quota reading' },
  ]
  assert.deepEqual(weeks(at(1), at(30)), [
    { account: 'drifting/1', resetsAt: at(10, '00:00:30'), percentUsed: 55, observedAt: at(9, '23:00:00'), lost: 45 },
    {
      account: 'drifting/1',
      resetsAt: at(17),
      percentUsed: 80,
      observedAt: at(16, '17:59:59'),
      unknown: 'the last reading is more than 6 hours older than the reset',
    },
    { account: 'early/1', resetsAt: at(12), percentUsed: 90, observedAt: at(9), resetEarlyBy: at(10) },
    { account: 'early/1', resetsAt: at(17), percentUsed: 30, observedAt: at(16, '18:00:00'), lost: 70 },
    { account: 'fresh/1', resetsAt: at(10, '20:00:00'), percentUsed: 60, observedAt: at(10, '19:00:00'), lost: 40 },
    { account: 'gap/1', resetsAt: at(23, '12:00:00'), percentUsed: 40, observedAt: at(21), resetEarlyBy: at(22) },
    ...none,
  ])
  // A week is of the period it ended in: an early reset ends it when it is seen.
  assert.deepEqual(weeks(at(11), at(17)), none)
})

test('a reading dated before a reset it was taken after does not make the week one reset early, a reset that did come early is still told, and the order of the store decides nothing', () => {
  const at = (day: number, time = '00:00:00') => `2026-12-${String(day).padStart(2, '0')}T${time}.000Z`
  const read = (observedAt: string, percentUsed: number, resetsAt: string, attempt?: string): Reading => ({
    ref: 'a/1',
    observedAt,
    windows: { seven_day: { percentUsed, resetsAt } },
    ...(attempt === undefined ? {} : { attempt }),
  })
  const before = read(at(9, '20:00:00'), 60, at(10))
  const regular = { account: 'a/1', resetsAt: at(10), percentUsed: 60, observedAt: before.observedAt, lost: 40 }
  const early = (resetEarlyBy: string) => ({ account: 'a/1', resetsAt: at(10), percentUsed: 60, observedAt: before.observedAt, resetEarlyBy })
  const old = (percentUsed: number, observedAt: string) => ({
    account: 'a/1',
    resetsAt: at(10),
    percentUsed,
    observedAt,
    unknown: 'the last reading is more than 6 hours older than the reset',
  })
  const ends: Record<string, string> = {
    spans: at(10, '03:00:00'),
    'ended-before': at(9, '23:30:00'),
    'clock-set-back': at(9, '19:00:00'),
    'ends-with-before': before.observedAt,
    'ends-at-start': at(3, '00:30:00'),
  }
  const cases: [name: string, readings: Reading[], weeks: object[]][] = [
    ['an Attempt that spans the reset', [before, read(at(9, '22:00:00'), 3, at(17), 'spans')], [regular]],
    ['a reset time that moved by seconds', [before, read(at(9, '22:00:00'), 3, at(16, '23:59:30'), 'spans')], [regular]],
    ['dated before the last reading of the ended week', [read(at(9, '19:00:00'), 3, at(17), 'spans'), before], [regular]],
    ['an Attempt whose end is not recorded', [read(at(9, '19:00:00'), 3, at(17), 'unknown'), before], [regular]],
    ['dated in the seconds the reset time moved by', [before, read(at(9, '23:59:45'), 3, at(16, '23:59:30'), 'spans')], [regular]],
    [
      'dated in those seconds, before the last reading of the ended week',
      [read(at(9, '23:59:45'), 3, at(16, '23:59:30'), 'spans'), { ...before, observedAt: at(9, '23:59:50') }],
      [{ ...regular, observedAt: at(9, '23:59:50') }],
    ],
    [
      'dated in those seconds, after a week of which nothing was used',
      [read(at(9, '20:00:00'), 0, at(10)), read(at(9, '23:59:45'), 3, at(16, '23:59:30'), 'spans')],
      [{ ...regular, percentUsed: 0, lost: 100 }],
    ],
    [
      'an early reset seen by an Attempt that began after the new week did',
      [before, read(at(9, '22:00:00'), 3, at(16, '21:59:30'), 'spans')],
      [early(at(9, '22:00:00'))],
    ],
    [
      'an early reset of less than an hour, seen by an Attempt that spans the announced one',
      [before, read(at(9, '23:40:00'), 3, at(16, '23:30:00'), 'spans')],
      [early(at(9, '23:40:00'))],
    ],
    ['the same, dated as the new week began', [before, read(at(9, '23:30:00'), 3, at(16, '23:30:00'), 'spans')], [early(at(9, '23:30:00'))]],
    [
      'a week of which nothing was used',
      [read(at(9, '20:00:00'), 0, at(10)), read(at(9, '22:00:00'), 3, at(17), 'spans')],
      [{ ...regular, percentUsed: 0, lost: 100 }],
    ],
    ['a question asked just before the reset', [before, read(at(9, '23:59:30'), 3, at(17))], [regular]],
    [
      'an early reset seen by an Attempt that spans the announced one',
      [before, read(at(9, '22:00:00'), 3, at(16, '21:00:00'), 'spans')],
      [early(at(9, '22:00:00'))],
    ],
    ['an early reset within an Attempt that is dated before it', [before, read(at(9, '19:00:00'), 3, at(16, '21:00:00'), 'spans')], [early(at(9, '22:00:00'))]],
    [
      'a whole new week named by an Attempt that ended before the reset',
      [before, read(at(9, '22:00:00'), 3, at(17), 'ended-before')],
      [early(at(9, '23:30:00'))],
    ],
    ['a whole new week named by an answer long before the reset', [before, read(at(9, '22:00:00'), 3, at(17))], [early(at(9, '22:02:00'))]],
    [
      'an Attempt that ended before the date of its reading, by a clock set back',
      [before, read(at(9, '22:00:00'), 3, at(17), 'clock-set-back')],
      [early(at(9, '22:00:00'))],
    ],
    ['a later reading that says less', [read(at(9, '19:00:00'), 61, at(10)), before], [regular]],
    // Two readings that count from the same time.
    [
      'the more used of one week',
      [read(at(2, '20:00:00'), 30, at(10), 'ends-at-start'), read(at(2, '22:00:00'), 3, at(10, '00:00:30'), 'ends-at-start')],
      [old(30, at(2, '20:00:00'))],
    ],
    [
      'the later dated of one week and one use',
      [read(at(2, '20:00:00'), 3, at(10), 'ends-at-start'), read(at(2, '22:00:00'), 3, at(10), 'ends-at-start')],
      [old(3, at(2, '22:00:00'))],
    ],
    ['one of each week', [before, read(at(9, '19:00:00'), 3, at(17), 'ends-with-before')], [early(before.observedAt)]],
  ]
  for (const [name, readings, expected] of cases) {
    for (const stored of [readings, readings.toReversed()]) {
      assert.deepEqual(
        weeksOf({ readings: stored, accounts: [], endOf: (attempt) => ends[attempt], from: -Infinity, to: Infinity, now: Date.parse(at(12)) }),
        expected,
        `${name}${stored === readings ? '' : ', stored the other way round'}`,
      )
    }
  }
})

test('a reading that names a reset already replaced opens no week again, and the present one is not reset early by it', () => {
  const at = (day: number, time = '00:00:00') => `2027-01-${String(day).padStart(2, '0')}T${time}.000Z`
  const read = (observedAt: string, percentUsed: number, resetsAt: string): Reading => ({
    ref: 'a/1',
    observedAt,
    windows: { seven_day: { percentUsed, resetsAt } },
  })
  const early = (observedAt: string, percentUsed: number, resetsAt: string, resetEarlyBy: string) => ({
    account: 'a/1',
    resetsAt,
    percentUsed,
    observedAt,
    resetEarlyBy,
  })
  const lost = (observedAt: string, percentUsed: number, resetsAt: string) => ({ account: 'a/1', resetsAt, percentUsed, observedAt, lost: 100 - percentUsed })
  const cases: [name: string, readings: Reading[], weeks: object[]][] = [
    [
      'the resets of 8, 12, 8 and 12 January',
      [
        read(at(5, '12:00:00'), 50, at(8)),
        read(at(6), 5, at(12)),
        read(at(6, '12:00:00'), 55, at(8, '00:00:30')),
        read(at(7), 10, at(12)),
        read(at(11, '20:00:00'), 70, at(12)),
      ],
      [early(at(5, '12:00:00'), 50, at(8), at(6)), lost(at(11, '20:00:00'), 70, at(12))],
    ],
    [
      'the first of three weeks',
      [
        read(at(5), 50, at(8)),
        read(at(5, '12:00:00'), 40, at(10)),
        read(at(6), 5, at(12)),
        read(at(6, '12:00:00'), 55, at(8)),
        read(at(11, '20:00:00'), 70, at(12)),
      ],
      [early(at(5), 50, at(8), at(5, '12:00:00')), early(at(5, '12:00:00'), 40, at(10), at(6)), lost(at(11, '20:00:00'), 70, at(12))],
    ],
    [
      'the reset of a week that had not started',
      [read(at(4), 0, at(11)), read(at(5), 0, at(12)), read(at(5, '12:00:00'), 0, at(11)), read(at(11, '20:00:00'), 70, at(12))],
      [lost(at(11, '20:00:00'), 70, at(12))],
    ],
    [
      'a reset that a week not started moved past in small steps',
      [
        ...['00:00', '00:50', '01:40', '02:30', '03:20'].map((time) => read(at(4, `${time}:00`), 0, at(11, `${time}:00`))),
        read(at(5), 0, at(11, '01:40:00')),
        read(at(11, '01:00:00'), 70, at(11, '03:20:00')),
      ],
      [lost(at(11, '01:00:00'), 70, at(11, '03:20:00'))],
    ],
    // A reset brought forward to a time not named before is an early one, and once that time has passed the later week runs.
    [
      'a reset brought forward',
      [read(at(5), 50, at(12)), read(at(6), 5, at(8)), read(at(7), 50, at(12)), read(at(7, '20:00:00'), 20, at(8)), read(at(11, '20:00:00'), 70, at(12))],
      [early(at(5), 50, at(12), at(6)), lost(at(7, '20:00:00'), 20, at(8)), lost(at(11, '20:00:00'), 70, at(12))],
    ],
  ]
  for (const [name, readings, expected] of cases) {
    assert.deepEqual(weeksOf({ readings, accounts: [], endOf: () => undefined, from: -Infinity, to: Infinity, now: Date.parse(at(13)) }), expected, name)
  }
})
