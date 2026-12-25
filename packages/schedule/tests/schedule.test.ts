/** The schedule row with controlled time, real Question files and durable state. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { call, socketPath } from '@system/api/socket'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { test, type TestContext } from 'node:test'
import { ApiError, everyWork, type Params, type Receipt, type Result, type WorkView } from '@system/api'
import { workIdOf } from '@system/work'
import { localCalendar } from '../src/calendar.ts'
import { createSchedules, parseCalendar, parseTimes, validateSchedules } from '../src/index.ts'

const declaration = { name: 'nightly', project: 'P', workflow: 'research', at: '*-*-* 0/3:00:00', tier: 'standard', round: 66 }
function site(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), 'system-schedule-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const questions = join(home, 'projects', 'P', 'schedules', 'nightly')
  mkdirSync(questions, { recursive: true })
  for (const name of ['a', 'c']) writeFileSync(join(questions, `${name}.yml`), `title: ${name}\ngoal: ask ${name}\n`)
  return { home, questions, state: join(home, 'schedules', 'nightly.json') }
}

test('settings refuse unknown fields, duplicate names, missing required fields and invalid values with the Schedule named', t => {
  const { home } = site(t)
  const io = { home, work: { submit: async (): Promise<Receipt> => { throw new Error('not called') }, show: (): WorkView | undefined => undefined }, now: () => 0, calendar: async () => '' }
  for (const bad of [
    { ...declaration, budget: 1 },
    ...['name', 'project', 'workflow', 'at'].map(key => Object.fromEntries(Object.entries(declaration).filter(([field]) => field !== key))),
    ...[{ name: 'Bad' }, { name: 'a'.repeat(41) }, { name: 'a--b' }, { project: '../P' }, { round: 0 }, { round: 1.5 }, { round: '66' }, { tier: 'other' }, { workflow: 'brainstorm', reports: 3 }].map(patch => ({ ...declaration, ...patch })),
  ]) {
    assert.throws(() => validateSchedules({ schedules: [bad] }), (error: unknown) => error instanceof Error && error.message.startsWith(`Schedule ${bad.name ?? 'at index 1 (unnamed)'}: `), JSON.stringify(bad))
    assert.throws(() => createSchedules({ schedules: [bad] }, io), (error: unknown) => error instanceof Error && error.message.startsWith(`Schedule ${bad.name ?? 'at index 1 (unnamed)'}: `), JSON.stringify(bad))
  }
  for (const reports of [1, 2.5, '3']) assert.throws(() => validateSchedules({ schedules: [{ ...declaration, reports }] }), /^Error: Schedule nightly: reports: expected a whole number from 2 to 100/)
  assert.throws(() => createSchedules({ schedules: [declaration, declaration] }, io), /Schedule nightly: .*twice/)
  assert.doesNotThrow(() => validateSchedules({ schedules: [declaration] }))
})

// Parsing the UTC line avoids interpreting the machine's local abbreviation.
test('calendar output of systemd is read in UTC, including a UTC-only line and both words for a later time, and refuses never and output without a UTC time', () => {
  assert.equal(parseCalendar('    Next elapse: Mon 2026-12-21 11:00:00 CET\n       (in UTC): Mon 2026-12-21 10:00:00 UTC\n'), '2026-12-21T10:00:00.000Z')
  assert.equal(parseCalendar('    Next elapse: Mon 2026-12-21 10:00:00 UTC\n'), '2026-12-21T10:00:00.000Z')
  // From systemd 253 on a later time is named `Iteration #2:`. In UTC no `(in UTC):` line says it again.
  assert.deepEqual(parseTimes('    Next elapse: Mon 2026-12-21 10:00:00 UTC\n       From now: 1 day left\n   Iteration #2: Mon 2026-12-21 11:00:00 UTC\n       From now: 1 day left\n'),
    ['2026-12-21T10:00:00.000Z', '2026-12-21T11:00:00.000Z'])
  // A zone that is UTC under the name GMT has no `(in UTC):` line either.
  for (const later of ['Iter. #2:', 'Iteration #2:']) {
    assert.deepEqual(parseTimes(`    Next elapse: Thu 2026-01-01 09:00:00 GMT\n       From now: 1 day left\n       ${later} Fri 2026-01-02 09:00:00 GMT\n       From now: 2 days left\n`),
      ['2026-01-01T09:00:00.000Z', '2026-01-02T09:00:00.000Z'])
  }
  // London in winter names its local time GMT too: the `(in UTC):` lines alone count.
  assert.deepEqual(parseTimes('    Next elapse: Thu 2026-01-01 09:00:00 GMT\n       (in UTC): Thu 2026-01-01 09:00:00 UTC\n       Iter. #2: Fri 2026-01-02 09:00:00 GMT\n       (in UTC): Fri 2026-01-02 09:00:00 UTC\n'),
    ['2026-01-01T09:00:00.000Z', '2026-01-02T09:00:00.000Z'])
  assert.throws(() => parseCalendar('    Next elapse: never\n'), /never/)
  assert.throws(() => parseCalendar('Failed to parse calendar specification "wrong": Invalid argument\n'), /gave no next UTC time/)
  assert.throws(() => parseCalendar('    Next elapse: Mon 2026-12-21 11:00:00 CET\n'), /UTC/)
})

const utc = (hour: string) => `2026-12-21T${hour}:00:00.000Z`
/** The clock that only goes forward, which the waits are measured with. */
let elapsed = 0
function harness(t: TestContext, schedules: unknown[] = [declaration]) {
  const files = site(t)
  let time = utc('00')
  let next = utc('03')
  t.mock.method(performance, 'now', () => elapsed)
  const submitted: Params<'work.submit'>[] = []
  const lookups: string[] = []
  const works = new Map<string, WorkView>()
  const byKey = new Map<string, string>()
  let answer: ((params: Params<'work.submit'>) => void) | undefined
  let calendar: ((at: string, list?: { after: string; count: number }) => Promise<string>) | undefined
  const io = {
    home: files.home, now: () => Date.parse(time),
    calendar: async (at: string, list?: { after: string; count: number }) => {
      lookups.push(at)
      return calendar ? calendar(at, list) : `Next elapse: Mon ${next.slice(0, 10)} ${next.slice(11, 19)} UTC\n`
    },
    work: {
      async submit(params: Params<'work.submit'>): Promise<Receipt> {
        const disk = JSON.parse(readFileSync(join(files.home, 'schedules', `${params.key!.split('/')[1]}.json`), 'utf8'))
        assert.deepEqual(disk.pending.request, Object.fromEntries(Object.entries(params).filter(([key]) => key !== 'key')), 'request is durable before admission')
        submitted.push(params)
        answer?.(params)
        const id = `w-${submitted.length}`
        works.set(id, { id, status: 'running', project: 'P', workflow: { id: params.workflow, version: 1 }, task: 'task', steps: [], integration: { state: 'pending' }, acceptance: 'unverified', events: 1, admittedAt: time, updatedAt: time })
        byKey.set(workIdOf(params.key!), id)
        return { work: id, status: 'running', key: params.key!, duplicate: false }
      },
      show: (id: string) => works.get(id) ?? works.get(byKey.get(id) ?? ''),
    },
  }
  return { ...files, io, submitted, works, lookups,
    at: (now: string, following: string) => {
      elapsed += Math.max(0, Date.parse(utc(now)) - Date.parse(time))
      time = utc(now)
      next = utc(following)
    },
    advance: (ms: number) => { elapsed += ms; time = new Date(Date.parse(time) + ms).toISOString() },
    /** Set the clock on the wall, while no time passes. */
    setClock: (to: string) => { time = to },
    answer: (fn?: typeof answer) => { answer = fn },
    calendar: (fn: NonNullable<typeof calendar>) => { calendar = fn },
  }
}

test('a Schedule waits, fires in filename order, skips running Work, wraps, rereads Questions and catches up once after restart', async t => {
  const h = harness(t)
  let row = createSchedules({ schedules: [declaration] }, h.io)
  await row.tick()
  assert.deepEqual(row.status(), [{ name: 'nightly', nextAt: utc('03') }])
  assert.equal(h.submitted.length, 0, 'a new Schedule waits for its first time')
  h.at('03', '06')
  await row.tick()
  assert.deepEqual(h.submitted, [{ key: 'schedule/nightly/0', project: 'P', workflow: 'research', tier: 'standard', task: { title: 'a', goal: 'ask a', round: '66' } }])
  assert.deepEqual(row.status(), [{ name: 'nightly', nextAt: utc('06'), last: { work: 'w-1', status: 'running', retry: false } }])
  h.at('06', '09')
  await row.tick()
  assert.equal(h.submitted.length, 1, 'running Work skips the Firing')
  h.works.get('w-1')!.status = 'succeeded'
  // A new Question inserted after the last one is asked before c.
  writeFileSync(join(h.questions, 'b.yml'), 'title: b\ngoal: new question\n')
  row = createSchedules({ schedules: [declaration] }, h.io)
  h.at('15', '18')
  await row.tick()
  assert.deepEqual(h.submitted.map(p => [p.key, p.task.title]), [['schedule/nightly/0', 'a'], ['schedule/nightly/1', 'b']])
  await row.tick()
  assert.equal(h.submitted.length, 2, 'several missed times produce only one Firing')
  h.works.get('w-2')!.status = 'succeeded'
  h.at('18', '21')
  await row.tick()
  assert.equal(h.submitted[2]!.task.title, 'c')
  h.works.get('w-3')!.status = 'succeeded'
  writeFileSync(join(h.questions, 'a.yml'), 'title: corrected\ngoal: changed\n')
  writeFileSync(join(h.questions, 'ignored.yaml'), '- not a Question\n')
  h.at('21', '23')
  await row.tick()
  assert.equal(h.submitted[3]!.task.title, 'corrected')
  h.works.get('w-4')!.status = 'succeeded'
  const saved = JSON.parse(readFileSync(h.state, 'utf8'))
  h.at('23', '23')
  const changed = { ...declaration, at: '*-*-* *:*:45' }
  h.calendar(async at => {
    assert.equal(at, changed.at)
    return 'Next elapse: Mon 2026-12-21 23:00:45 UTC'
  })
  for (const at of [declaration.at, undefined]) {
    writeFileSync(h.state, JSON.stringify({ ...saved, at }))
    row = createSchedules({ schedules: [changed] }, h.io)
    await row.tick()
    assert.equal(h.submitted.length, 4, 'a changed or unknown expression discards the old due time without a Firing')
    assert.equal(row.status()[0]!.nextAt, '2026-12-21T23:00:45.000Z')
    const replanned = JSON.parse(readFileSync(h.state, 'utf8'))
    assert.equal(replanned.at, changed.at)
    assert.deepEqual([replanned.next, replanned.lastQuestion, replanned.last], [saved.next, saved.lastQuestion, saved.last], 'a new plan keeps the position and last Work')
  }
  h.works.clear()
  assert.deepEqual(row.status()[0]!.last, { work: 'w-4', status: 'failed', retry: false }, 'a Work the Host no longer holds is not running')
})

test('a refused entry is named with its reason while the other Questions are asked, until a Firing finds it repaired', async t => {
  const h = harness(t)
  const path = join(h.questions, 'a.yml')
  rmSync(path)
  mkdirSync(path)
  let row = createSchedules({ schedules: [declaration] }, h.io)
  await row.tick()
  const reason = `${path}: is not a file`
  const fire = async (now: string, following: string) => {
    h.at(now, following)
    await row.tick()
    for (const work of h.works.values()) work.status = 'succeeded'
    return [h.submitted.length, h.submitted.at(-1)?.task.title, row.status()[0]!.reason]
  }
  assert.deepEqual(await fire('03', '06'), [1, 'c', reason])
  row = createSchedules({ schedules: [declaration] }, h.io)
  assert.equal(row.status()[0]!.reason, reason, 'the reason survives a restart')
  // The rotation does not reach these entries at this Firing, and they are named all the same.
  for (let entry = 10; entry < 22; entry++) writeFileSync(join(h.questions, `b${entry}.yml`), 'goal: untitled\n')
  writeFileSync(join(h.questions, 'd.yml'), 'title: d\n')
  const [count, title, many] = await fire('06', '09')
  assert.deepEqual([count, title], [2, 'd'])
  assert.deepEqual(String(many).split('; '), [reason, ...Array.from({ length: 9 }, (_, index) => `${join(h.questions, `b${index + 10}.yml`)}: has no title that is text`), 'and 3 more'])
  h.answer(() => { throw new ApiError('refused', 'not admitted') })
  h.at('09', '10')
  await row.tick()
  assert.equal(row.status()[0]!.reason, `not admitted; ${many}`, 'a refused admission is told beside them')
  h.answer()
  for (let entry = 10; entry < 22; entry++) rmSync(join(h.questions, `b${entry}.yml`))
  rmSync(path, { recursive: true })
  writeFileSync(path, 'title: repaired\n')
  assert.deepEqual(await fire('10', '12'), [4, 'repaired', undefined])
})

test('two consecutive skipped due times report overrun until admission, including across restart', async t => {
  const h = harness(t)
  let row = createSchedules({ schedules: [declaration] }, h.io)
  await row.tick()
  h.at('03', '06')
  await row.tick()
  h.at('06', '09')
  await row.tick()
  assert.equal(row.status()[0]!.trouble, undefined, 'one skip is not trouble')
  row = createSchedules({ schedules: [declaration] }, h.io)
  h.at('09', '12')
  await row.tick()
  const trouble = row.status()[0]!.trouble
  assert.deepEqual(trouble, [{ kind: 'overrun', since: utc('06'), count: 2, work: 'w-1', message: '2 consecutive Firings skipped while Work w-1 runs.' }])
  row = createSchedules({ schedules: [declaration] }, h.io)
  assert.deepEqual(row.status()[0]!.trouble, trouble, 'restart preserves trouble')
  h.works.get('w-1')!.status = 'succeeded'
  await row.tick()
  assert.deepEqual(row.status()[0]!.trouble, trouble, 'completion alone does not clear overrun')
  h.at('12', '15')
  await row.tick()
  assert.equal(row.status()[0]!.trouble, undefined)
  for (const [now, following] of [['15', '18'], ['18', '21'], ['21', '23']] as const) {
    h.at(now, following)
    await row.tick()
  }
  assert.deepEqual(row.status()[0]!.trouble, [{ kind: 'overrun', since: utc('15'), count: 3, work: 'w-2', message: '3 consecutive Firings skipped while Work w-2 runs.' }], 'a third skip leaves one trouble')
})

test('a stored due time reports missed once, survives restart and clears at an on-time Firing', async t => {
  const h = harness(t)
  mkdirSync(join(h.home, 'schedules'))
  // Observation fields are optional in stored state.
  writeFileSync(h.state, JSON.stringify({ next: 0, at: declaration.at, nextAt: utc('03') }))
  h.at('06', '09')
  let row = createSchedules({ schedules: [declaration] }, h.io)
  assert.equal(row.status()[0]!.reason, undefined, 'state without new fields is readable')
  await row.tick()
  assert.equal(h.submitted.length, 1)
  const trouble = row.status()[0]!.trouble
  assert.deepEqual(trouble, [{ kind: 'missed', since: utc('03'), work: 'w-1', message: 'Firing due 2026-12-21T03:00:00.000Z was made more than one minute late.' }])
  row = createSchedules({ schedules: [declaration] }, h.io)
  assert.deepEqual(row.status()[0]!.trouble, trouble)
  h.works.get('w-1')!.status = 'succeeded'
  h.at('09', '12')
  h.advance(60_000)
  await row.tick()
  assert.equal(row.status()[0]!.trouble, undefined, 'exactly one minute late is on time')
})

// Each retry has already ended as `end()` says when its receipt returns.
function retriesEnd(h: ReturnType<typeof harness>, end: () => WorkView['status']) {
  const admit = h.io.work.submit
  h.io.work.submit = async params => {
    const receipt = await admit(params)
    if (params.key!.endsWith('/retry')) h.works.get(receipt.work)!.status = end()
    return receipt
  }
}

test('a Firing that waited behind an uncertain admission while the row served is not missed', async t => {
  const h = harness(t)
  retriesEnd(h, () => 'succeeded')
  const row = createSchedules({ schedules: [declaration] }, h.io)
  await row.tick()
  h.at('03', '06')
  await row.tick()
  h.works.get('w-1')!.status = 'failed'
  h.answer(() => { throw new ApiError('internal', 'lost receipt') })
  h.at('06', '09')
  await row.tick()
  h.answer()
  h.advance(120_000)
  await row.tick()
  assert.equal(h.submitted.at(-1)!.key, 'schedule/nightly/1', 'the late Firing is made')
  assert.equal(row.status()[0]!.trouble, undefined)
})

test('a retry that ended before its receipt returned is counted before the due Firing replaces it', async t => {
  const h = harness(t)
  let end: WorkView['status'] = 'failed'
  retriesEnd(h, () => end)
  let row = createSchedules({ schedules: [declaration] }, h.io)
  await row.tick()
  h.at('03', '06')
  await row.tick()
  h.works.get('w-1')!.status = 'failed'
  h.at('06', '09')
  await row.tick()
  assert.deepEqual(h.submitted.map(p => p.key), ['schedule/nightly/0', 'schedule/nightly/0/retry', 'schedule/nightly/1'])
  const failing = [{ kind: 'failing', since: utc('06'), count: 1, work: 'w-2', message: '1 consecutive Question failed after its retry.' }]
  assert.deepEqual(row.status()[0]!.trouble, failing)
  row = createSchedules({ schedules: [declaration] }, h.io)
  assert.deepEqual(row.status()[0]!.trouble, failing)

  end = 'succeeded'
  h.works.get('w-3')!.status = 'failed'
  h.at('09', '12')
  await row.tick()
  assert.deepEqual(h.submitted.slice(3).map(p => p.key), ['schedule/nightly/1/retry', 'schedule/nightly/2'])
  assert.equal(row.status()[0]!.trouble, undefined, 'the successful retry ends the streak')
  row = createSchedules({ schedules: [declaration] }, h.io)
  assert.equal(row.status()[0]!.trouble, undefined)
})

test('a failed Firing is asked once more immediately with its pinned Task, including failure while down; a failed retry ends there', async t => {
  const h = harness(t)
  let row = createSchedules({ schedules: [declaration] }, h.io)
  await row.tick()
  h.at('03', '06')
  await row.tick()
  h.works.get('w-1')!.status = 'failed'
  writeFileSync(join(h.questions, 'a.yml'), 'title: changed\ngoal: later\n')
  // Restart with changed settings too. The retry must keep the failed request.
  row = createSchedules({ schedules: [{ ...declaration, round: 77, tier: 'economy' }] }, h.io)
  await row.tick()
  assert.equal(h.submitted.length, 2, 'failure is retried before the next calendar time')
  assert.deepEqual(h.submitted[1], { ...h.submitted[0], key: 'schedule/nightly/0/retry' })
  assert.deepEqual(row.status(), [{ name: 'nightly', nextAt: utc('06'), last: { work: 'w-2', status: 'running', retry: true } }])
  h.works.get('w-2')!.status = 'failed'
  await row.tick()
  row = createSchedules({ schedules: [declaration] }, h.io)
  await row.tick()
  assert.equal(h.submitted.length, 2, 'a retry failure produces no further Work, even after restart')
  assert.deepEqual(row.status()[0]!.trouble, [{ kind: 'failing', since: utc('03'), count: 1, work: 'w-2', message: '1 consecutive Question failed after its retry.' }])

  h.calendar(async () => { throw new Error('calendar unavailable') })
  h.at('06', '09')
  await row.tick()
  assert.deepEqual([h.submitted[2]!.key, h.submitted[2]!.task.title], ['schedule/nightly/1', 'c'])
  const lookups = h.lookups.length
  h.works.get('w-3')!.status = 'failed'
  await row.tick()
  assert.equal(h.lookups.length, lookups, 'calendar cooldown does not delay a failed Work retry')
  assert.equal(h.submitted[3]!.key, 'schedule/nightly/1/retry', 'failure while serving is retried too')
  assert.equal(row.status()[0]!.trouble![0]!.count, 1, 'a running retry does not add a failure')
  h.works.get('w-4')!.status = 'failed'
  await row.tick()
  assert.deepEqual(row.status()[0]!.trouble, [{ kind: 'failing', since: utc('03'), count: 2, work: 'w-4', message: '2 consecutive Questions failed after their retries.' }])
  row = createSchedules({ schedules: [declaration] }, h.io)
  const trouble = row.status()[0]!.trouble
  await row.tick()
  assert.deepEqual(row.status()[0]!.trouble, trouble, 'restart neither loses nor counts the same failure twice')
  h.calendar(async () => 'Next elapse: Mon 2026-12-21 09:00:00 UTC')
  h.advance(60_000)
  await row.tick()
  h.at('09', '12')
  h.calendar(async () => 'Next elapse: Mon 2026-12-21 12:00:00 UTC')
  await row.tick()
  h.works.get('w-5')!.status = 'succeeded'
  await row.tick()
  assert.equal(row.status()[0]!.trouble, undefined, 'a successful Question ends the streak')
  h.at('12', '15')
  await row.tick()
  h.works.get('w-6')!.status = 'failed'
  await row.tick()
  assert.equal(row.status()[0]!.trouble, undefined, 'a running retry is not failing trouble')
  h.works.get('w-7')!.status = 'succeeded'
  await row.tick()
  assert.equal(row.status()[0]!.trouble, undefined, 'a successful retry is never failing trouble')

})

test('each Schedule keeps its reason, isolates trouble and recovers; a refused admission leaves the Question in place', async t => {
  const cases: { name: string; reason: RegExp; break(h: ReturnType<typeof harness>): void; fix(h: ReturnType<typeof harness>): void }[] = [
    { name: 'wrong expression', reason: /gave no next UTC time/, break: h => h.calendar(async at => at === declaration.at ? 'Failed to parse calendar specification' : `Next elapse: Mon 2026-12-21 03:00:00 UTC`), fix: h => h.calendar(async () => 'Next elapse: Mon 2026-12-21 06:00:00 UTC') },
    { name: 'never', reason: /never/, break: h => h.calendar(async at => at === declaration.at ? 'Next elapse: never' : `Next elapse: Mon 2026-12-21 03:00:00 UTC`), fix: h => h.calendar(async () => 'Next elapse: Mon 2026-12-21 06:00:00 UTC') },
    { name: 'cannot run', reason: /ENOENT/, break: h => h.calendar(async at => { if (at === declaration.at) throw new Error('systemd-analyze: ENOENT'); return 'Next elapse: Mon 2026-12-21 03:00:00 UTC' }), fix: h => h.calendar(async () => 'Next elapse: Mon 2026-12-21 06:00:00 UTC') },
    { name: 'missing directory', reason: /ENOENT.*nightly/, break: h => rmSync(h.questions, { recursive: true }), fix: h => { mkdirSync(h.questions); writeFileSync(join(h.questions, 'a.yml'), 'title: repaired\n') } },
    { name: 'empty directory', reason: /empty/, break: h => { for (const file of ['a.yml', 'c.yml']) rmSync(join(h.questions, file)) }, fix: h => writeFileSync(join(h.questions, 'a.yml'), 'title: repaired\n') },
    { name: 'not a map', reason: /a.yml.*YAML map/, break: h => { rmSync(join(h.questions, 'c.yml')); writeFileSync(join(h.questions, 'a.yml'), '- not a map\n') }, fix: h => writeFileSync(join(h.questions, 'a.yml'), 'title: repaired\n') },
    { name: 'round in both', reason: /a.yml.*round/, break: h => { rmSync(join(h.questions, 'c.yml')); writeFileSync(join(h.questions, 'a.yml'), 'title: a\nround: 8\n') }, fix: h => writeFileSync(join(h.questions, 'a.yml'), 'title: repaired\n') },
    { name: 'refused', reason: /not admitted/, break: h => h.answer(p => { if (p.key!.includes('/nightly/')) throw new ApiError('refused', 'not admitted') }), fix: h => { h.answer(); writeFileSync(join(h.questions, 'a.yml'), 'title: repaired\n') } },
  ]
  for (const scenario of cases) await t.test(scenario.name, async t => {
    const plans = [declaration, { ...declaration, name: 'healthy', at: 'daily' }]
    const h = harness(t)
    const healthy = join(h.home, 'projects', 'P', 'schedules', 'healthy')
    mkdirSync(healthy)
    writeFileSync(join(healthy, 'a.yml'), 'title: healthy\n')
    scenario.break(h)
    let row = createSchedules({ schedules: plans }, h.io)
    await row.tick()
    const calendarError = ['wrong expression', 'never', 'cannot run'].includes(scenario.name)
    if (calendarError) {
      const inode = statSync(h.state).ino
      for (let second = 1; second < 60; second++) {
        // The wait is a minute also when the clock is set back in it.
        if (second === 30) h.setClock('2026-12-20T22:00:29.000Z')
        h.advance(1_000)
        await row.tick()
      }
      assert.equal(h.lookups.filter(at => at === declaration.at).length, 1, 'calendar trouble rests for a minute')
      assert.equal(statSync(h.state).ino, inode, 'unchanged state is not rewritten')
      h.advance(1_000)
      await row.tick()
      assert.equal(h.lookups.filter(at => at === declaration.at).length, 2, 'calendar lookup resumes at a minute')
      assert.equal(statSync(h.state).ino, inode, 'the same reason does not rewrite state')
      row = createSchedules({ schedules: plans }, h.io)
      await row.tick()
      assert.equal(h.lookups.filter(at => at === declaration.at).length, 3, 'restart forgets the calendar cooldown')
      assert.equal(statSync(h.state).ino, inode)
    }
    h.at('03', '06')
    await row.tick()
    const [broken, good] = row.status()
    assert.match(broken!.reason!, scenario.reason)
    assert.equal(good!.last!.status, 'running', 'another Schedule fires')
    assert.equal(JSON.parse(readFileSync(h.state, 'utf8')).next, 0, 'trouble never advances the position')
    scenario.fix(h)
    await row.tick()
    if (calendarError) {
      assert.match(row.status()[0]!.reason!, scenario.reason, 'repair waits for the cooldown')
      h.advance(60_000)
      await row.tick()
      assert.equal(row.status()[0]!.reason, undefined, 'a working calendar clears the reason')
    }
    h.at('06', '09')
    await row.tick()
    assert.equal(row.status()[0]!.reason, undefined)
    assert.equal(h.submitted.at(-1)!.key, 'schedule/nightly/0')
    if (scenario.name === 'refused') assert.equal(h.submitted.at(-1)!.task.title, 'repaired', 'the refused Question is read again')
  })
})

test('an uncertain admission resumes its saved request and key after restart; a refused retry is attempted only once', async t => {
  const h = harness(t)
  let row = createSchedules({ schedules: [declaration] }, h.io)
  await row.tick()
  h.answer(() => { throw new ApiError('internal', 'lost receipt') })
  h.at('03', '06')
  await row.tick()
  assert.match(row.status()[0]!.reason!, /lost receipt/)
  const pending = JSON.parse(readFileSync(h.state, 'utf8')).pending
  assert.ok(pending, 'an uncertain admission keeps its pending request')
  assert.equal(pending.firing, 0)
  const inode = statSync(h.state).ino
  for (let second = 1; second < 60; second++) {
    // The wait is a minute also when the clock is set back in it.
    if (second === 30) h.setClock('2026-12-21T01:00:29.000Z')
    h.advance(1_000)
    await row.tick()
  }
  assert.equal(h.submitted.length, 1, 'an uncertain admission rests for a minute')
  assert.equal(statSync(h.state).ino, inode, 'waiting does not rewrite state')
  h.advance(1_000)
  await row.tick()
  assert.equal(h.submitted.length, 2, 'the pending request is sent again at a minute')
  assert.deepEqual(h.submitted[1], h.submitted[0])
  assert.equal(statSync(h.state).ino, inode, 'the same uncertain receipt does not rewrite state')
  h.setClock('2026-12-21T03:01:00.000Z')
  h.answer()
  writeFileSync(join(h.questions, 'a.yml'), 'title: changed\n')
  row = createSchedules({ schedules: [{ ...declaration, round: 77, at: 'daily' }] }, h.io)
  await row.tick()
  assert.deepEqual(h.submitted[2], h.submitted[0], 'restart tries at once and preserves a pending request across a changed expression')
  h.works.get('w-3')!.status = 'failed'
  h.answer(() => { throw new ApiError('invalid_params', 'retry refused') })
  await row.tick()
  const failing = [{ kind: 'failing', since: '2026-12-21T03:01:00.000Z', count: 1, work: 'w-3', message: '1 consecutive Question failed after its retry.' }]
  assert.deepEqual(row.status()[0]!.trouble, failing, 'the turn that sees the refusal counts it')
  await row.tick()
  row = createSchedules({ schedules: [{ ...declaration, at: 'daily' }] }, h.io)
  await row.tick()
  assert.equal(h.submitted.length, 4)
  assert.equal(h.submitted[3]!.key, 'schedule/nightly/0/retry')
  assert.match(row.status()[0]!.reason!, /retry refused/)
  assert.deepEqual(row.status()[0]!.trouble, failing)

  const other = harness(t)
  const { submit } = other.io.work
  other.io.work.submit = async params => ({ ...await submit(params), key: 'schedule/nightly/9' })
  row = createSchedules({ schedules: [declaration] }, other.io)
  await row.tick()
  other.at('03', '06')
  await row.tick()
  assert.match(row.status()[0]!.reason!, /receipt is for schedule\/nightly\/9, expected schedule\/nightly\/0/)
  assert.ok(JSON.parse(readFileSync(other.state, 'utf8')).pending, 'a receipt for another key is not taken')
})


test('a Schedule moved to another Project sends nothing more to the old one, and keeps a Work it already admitted', async t => {
  const moved = { ...declaration, project: 'Q' }
  const uncertain = async () => {
    const h = harness(t)
    mkdirSync(join(h.home, 'projects', 'Q', 'schedules', 'nightly'), { recursive: true })
    writeFileSync(join(h.home, 'projects', 'Q', 'schedules', 'nightly', 'a.yml'), 'title: Q\n')
    const row = createSchedules({ schedules: [declaration] }, h.io)
    await row.tick()
    h.answer(() => { throw new ApiError('internal', 'lost receipt') })
    h.at('03', '06')
    await row.tick()
    h.answer()
    assert.deepEqual(h.submitted.map(p => p.project), ['P'])
    return h
  }

  const never = await uncertain()
  let row = createSchedules({ schedules: [moved] }, never.io)
  await row.tick()
  assert.deepEqual(never.submitted.map(p => p.project), ['P'], 'a request that was never admitted is dropped')
  assert.match(row.status()[0]!.reason!, /now Q.*request for P/)
  never.at('06', '09')
  await row.tick()
  assert.deepEqual(never.submitted.slice(1).map(p => [p.project, p.key]), [['Q', 'schedule/nightly/0']], 'the next Firing asks in the new Project')

  const admitted = await uncertain()
  const work = workIdOf('schedule/nightly/0')
  admitted.works.set(work, { ...never.works.get('w-2')!, id: work })
  row = createSchedules({ schedules: [moved] }, admitted.io)
  await row.tick()
  assert.equal(admitted.submitted.length, 1)
  assert.deepEqual(row.status()[0]!.last, { work, status: 'running', retry: false })
  admitted.works.get(work)!.status = 'failed'
  await row.tick()
  assert.equal(admitted.submitted.length, 1, 'its failure is not retried in the old Project')
  admitted.at('06', '09')
  await row.tick()
  assert.deepEqual(admitted.submitted.slice(1).map(p => [p.project, p.key]), [['Q', 'schedule/nightly/1']])

  const retried = await uncertain()
  row = createSchedules({ schedules: [declaration] }, retried.io)
  await row.tick()
  const first = row.status()[0]!.last!.work
  retried.works.get(first)!.status = 'failed'
  retried.answer(() => { throw new ApiError('internal', 'lost receipt') })
  await row.tick()
  assert.equal(retried.submitted.at(-1)!.key, 'schedule/nightly/0/retry')
  retried.answer()
  row = createSchedules({ schedules: [moved] }, retried.io)
  await row.tick()
  await row.tick()
  assert.equal(retried.submitted.length, 3, 'an uncertain retry is dropped too')
  assert.equal(row.status()[0]!.trouble, undefined, 'a retry dropped because the operator moved the Schedule is not failing trouble')
})

/** A calendar whose expression is its period in minutes, answering as systemd does: whole seconds, strictly after the time asked. */
function periodic(h: ReturnType<typeof harness>) {
  h.calendar(async (at, list) => {
    const step = Number(at) * 60_000
    if (!Number.isFinite(step)) throw new Error(`Failed to parse calendar specification '${at}'`)
    const after = list ? Date.parse(list.after) : h.io.now()
    return Array.from({ length: list?.count ?? 1 }, (_, i) => {
      const time = new Date((Math.floor(after / step) + 1 + i) * step).toISOString()
      return `${i ? `Iter. #${i + 1}` : 'Next elapse'}: Mon ${time.slice(0, 10)} ${time.slice(11, 19)} UTC\n`
    }).join('')
  })
}
const day = { since: utc('00'), until: '2026-12-22T00:00:00.000Z' }
const threeHourly = { ...declaration, at: '180' }

test('each due time missed while the Host was down or skipped behind a running Work is recorded with its reason, and one with neither a Work nor a record is unreported', async t => {
  const h = harness(t)
  periodic(h)
  let row = createSchedules({ schedules: [threeHourly] }, h.io)
  await row.tick()
  h.at('03', '03')
  await row.tick()
  h.works.get('w-1')!.status = 'succeeded'
  // The Host is down from 03 to 10: 06 is asked late and 09 is not asked.
  h.at('10', '10')
  row = createSchedules({ schedules: [threeHourly] }, h.io)
  await row.tick()
  for (const hour of ['12', '15']) { h.at(hour, hour); await row.tick() }
  h.works.get('w-2')!.status = 'succeeded'
  h.at('18', '18')
  await row.tick()
  assert.equal(row.status()[0]!.trouble, undefined, 'a good Firing clears the trouble')
  h.at('21', '21')
  const early = (await row.history(day))[0]!
  assert.deepEqual([early.due, early.unreported], [6, 0], 'a due time that is not settled yet is not counted')
  await row.tick()
  row = createSchedules({ schedules: [threeHourly] }, h.io)
  const expected = [
    { kind: 'missed', since: utc('06'), until: utc('10') },
    { kind: 'overrun', since: utc('12'), until: utc('15'), count: 2, work: 'w-2' },
    { kind: 'overrun', since: utc('21'), until: utc('21'), count: 1, work: 'w-3' },
  ]
  const [entry] = await row.history(day)
  assert.deepEqual(entry?.gaps.map(({ message, ...gap }) => gap), expected, 'the record survives a good Firing and a restart')
  assert.ok(entry!.gaps.every(gap => gap.message))
  assert.deepEqual([entry!.name, entry!.due, entry!.unreported, entry!.unknown], ['nightly', 7, 0, undefined])
  assert.deepEqual((await row.history({ since: utc('11'), until: utc('14') }))[0]!.gaps.map(gap => gap.kind), ['overrun'], 'only the records of the period are shown')
  assert.deepEqual((await row.history({ since: utc('11'), until: utc('12') }))[0]!.due, 0, 'the end of the period is not in it')

  const saved = JSON.parse(readFileSync(h.state, 'utf8'))
  writeFileSync(h.state, JSON.stringify({ ...saved, gaps: saved.gaps.filter((gap: { work?: string }) => gap.work !== 'w-2') }))
  row = createSchedules({ schedules: [threeHourly] }, h.io)
  const [lost] = await row.history(day)
  assert.deepEqual([lost!.due, lost!.unreported, lost!.unreportedAt], [7, 2, [utc('12'), utc('15')]])
  assert.deepEqual((await row.history({ since: utc('11'), until: utc('17') }))[0]!.unreportedAt, [utc('12'), utc('15')], 'a Work of the first due time after the period does not stand for the last one in it')
  const [start] = await row.history({ since: utc('03'), until: utc('12') })
  assert.deepEqual([start!.due, start!.unreported], [3, 0], 'a due time at the start of the period is in it, and one with a Work or a record is not unreported')
})

test('a due time that fired nothing for another reason is recorded too', async t => {
  const kinds = async (h: ReturnType<typeof harness>, row: ReturnType<typeof createSchedules>) => {
    const [entry] = await row.history(day)
    assert.deepEqual([entry!.unknown, entry!.unreported], [undefined, 0])
    return entry!.gaps.map(gap => [gap.kind, gap.since, gap.until])
  }
  const started = async () => {
    const h = harness(t)
    periodic(h)
    const row = createSchedules({ schedules: [threeHourly] }, h.io)
    await row.tick()
    h.at('03', '03')
    return { h, row }
  }
  /** The row looks at the time while it waits, as it does every second. */
  const serve = async ({ h, row }: Awaited<ReturnType<typeof started>>, minutes: number) => {
    for (let half = 0; half < minutes * 2; half++) { h.advance(30_000); await row.tick() }
  }
  // Its only file is refused, so there is no other Question to ask.
  const question = await started()
  rmSync(join(question.h.questions, 'c.yml'))
  writeFileSync(join(question.h.questions, 'a.yml'), '- not a map\n')
  await question.row.tick()
  await question.row.tick()
  assert.deepEqual(await kinds(question.h, question.row), [['refused', utc('03'), utc('03')]])
  assert.match((await question.row.history(day))[0]!.gaps[0]!.message, /YAML map/)

  // A fault of the parser is told by kind and place: its own message quotes the file.
  const warned: string[] = []
  const warn = ({ message }: Error) => { warned.push(message) }
  process.on('warning', warn)
  t.after(() => { process.off('warning', warn) })
  for (const [contents, fault] of [['contact: "ann@example.com" x\n', 'UNEXPECTED_TOKEN at line 1, column 28'], ['title: a\nto: *ann@example.com\n', 'ReferenceError at line 2, column 5'], ['? [ann@example.com]\n: 1\nto: *nobody\n', 'ReferenceError at line 3, column 5']] as const) {
    const unparsed = await started()
    const path = join(unparsed.h.questions, 'a.yml')
    writeFileSync(path, contents)
    rmSync(join(unparsed.h.questions, 'c.yml'))
    await unparsed.row.tick()
    assert.equal(unparsed.row.status()[0]!.reason, `${path}: ${fault}`)
    assert.equal((await unparsed.row.history(day))[0]!.gaps[0]!.message, `The due time ${utc('03')} admitted no Work: ${path}: ${fault}`)
  }
  await new Promise(setImmediate)
  assert.deepEqual(warned, [], 'the parser prints none of it either')

  const refused = await started()
  refused.h.answer(() => { throw new ApiError('refused', 'not admitted') })
  await refused.row.tick()
  assert.deepEqual(await kinds(refused.h, refused.row), [['refused', utc('03'), utc('03')]])

  const uncertain = await started()
  uncertain.h.answer(() => { throw new ApiError('internal', 'lost receipt') })
  await uncertain.row.tick()
  await serve(uncertain, 1)
  assert.deepEqual(await kinds(uncertain.h, uncertain.row), [['uncertain', utc('03'), utc('03')]], 'each wait for a receipt is recorded once')
  await serve(uncertain, 239)
  assert.match((await uncertain.row.history(day))[0]!.unknown!, /2026-12-21T06:00:00.000Z/, 'a due time that still waits is neither counted nor left out')
  uncertain.h.answer()
  await serve(uncertain, 1)
  assert.deepEqual((await kinds(uncertain.h, uncertain.row)).slice(1), [['overrun', utc('06'), utc('06')], ['delayed', utc('06'), '2026-12-21T07:01:00.000Z']])

  const calendar = await started()
  const broken = async () => { throw new Error('cannot run') }
  calendar.h.calendar(broken)
  await calendar.row.tick()
  periodic(calendar.h)
  assert.equal((await calendar.row.history(day))[0]!.due, 1, 'the due time that fired is settled while the next one is not known')
  calendar.h.calendar(broken)
  await serve(calendar, 239)
  periodic(calendar.h)
  await serve(calendar, 1)
  assert.deepEqual(await kinds(calendar.h, calendar.row), [['calendar', utc('03'), utc('07')]])

  // The machine sleeps, or its clock is set forward: nothing runs from 03 to 07, and then the admission takes until 10.
  const asleep = await started()
  asleep.h.at('07', '07')
  asleep.h.answer(() => asleep.h.at('10', '10'))
  await asleep.row.tick()
  assert.deepEqual(await kinds(asleep.h, asleep.row), [['idle', utc('03'), utc('07')], ['delayed', utc('07'), utc('10')]])
  assert.match((await asleep.row.history(day))[0]!.gaps[0]!.message, /no turn of the Schedule ran/)

  const waiting = await started()
  waiting.h.answer(() => { throw new ApiError('internal', 'lost receipt') })
  await waiting.row.tick()
  waiting.h.answer()
  waiting.h.at('07', '07')
  await waiting.row.tick()
  assert.deepEqual((await kinds(waiting.h, waiting.row)).at(-1), ['idle', utc('06'), utc('07')], 'a request that waits is no running turn')

  const down = await started()
  down.h.at('07', '07')
  down.h.answer(() => down.h.at('10', '10'))
  await createSchedules({ schedules: [threeHourly] }, down.h.io).tick()
  assert.deepEqual(await kinds(down.h, createSchedules({ schedules: [threeHourly] }, down.h.io)), [['missed', utc('03'), utc('07')], ['delayed', utc('07'), utc('10')]], 'what passed after the start was not missed')
})

test('a new Schedule, a changed cadence and a removed Schedule give no false count, also when they change while the Host is down', async t => {
  const h = harness(t)
  periodic(h)
  const told = async (row: ReturnType<typeof createSchedules>, name = 'nightly') => {
    const entry = (await row.history(day)).find(entry => entry.name === name)!
    return [entry.unknown, entry.due, entry.unreported, entry.gaps.map(gap => gap.kind)]
  }
  h.at('03', '03')
  h.advance(-100)
  let row = createSchedules({ schedules: [threeHourly] }, h.io)
  h.advance(200)
  await row.tick()
  assert.deepEqual(await told(row), [undefined, 0, 0, []], 'a time that passed before systemd was first asked is not a due time of a new Schedule')
  h.at('06', '06')
  await row.tick()
  h.works.get('w-1')!.status = 'succeeded'
  assert.deepEqual(await told(row), [undefined, 1, 0, []], 'the due times before a Schedule existed do not count')
  h.at('07', '07')
  const hourly = { ...declaration, at: '60' }
  row = createSchedules({ schedules: [hourly] }, h.io)
  await row.tick()
  h.at('08', '08')
  await row.tick()
  h.works.get('w-2')!.status = 'succeeded'
  assert.deepEqual(await told(row), [undefined, 2, 0, []], 'each due time counts under the cadence of its time')
  const first = h.works.get('w-1')!
  h.works.delete('w-1')
  assert.deepEqual(await told(row), [undefined, 2, 1, []], 'a Work of the next cadence does not stand for the last due time of this one')
  h.works.set('w-1', first)
  // Down from 08 to 11, and the cadence is another one at the start.
  h.at('11', '11')
  row = createSchedules({ schedules: [threeHourly] }, h.io)
  await row.tick()
  assert.deepEqual(await told(row), [undefined, 4, 0, ['dropped']], 'due times of the earlier cadence that were never asked are recorded')
  h.at('13', '13')
  row = createSchedules({ schedules: [] }, h.io)
  assert.match((await row.history(day))[0]!.unknown!, /not in the settings/, 'nothing is counted while its removal is not recorded')
  row.start()
  await row.stop()
  const removed = await told(row)
  assert.deepEqual(removed, [undefined, 5, 0, ['dropped', 'dropped']], 'a removed Schedule is still in the report, up to its removal')
  h.at('20', '20')
  assert.deepEqual(await told(createSchedules({ schedules: [] }, h.io)), removed)

  // Added again with the same expression, its stored time 15 still fires once, whatever becomes of that Firing.
  const file = readFileSync(h.state, 'utf8')
  const added: { name: string; status: WorkView['status']; answer?: () => void; submits: number; gaps: string[] }[] = [
    { name: 'refused', status: 'succeeded', answer: () => { throw new ApiError('refused', 'not admitted') }, submits: 1, gaps: [] },
    { name: 'uncertain', status: 'succeeded', answer: () => { throw new ApiError('internal', 'lost receipt') }, submits: 1, gaps: [] },
    { name: 'skipped', status: 'running', submits: 0, gaps: [] },
    { name: 'admitted', status: 'succeeded', submits: 1, gaps: ['overrun'] },
  ]
  const last = h.works.get(JSON.parse(file).last.work)!
  for (const { name, status, answer, submits, gaps } of added) {
    writeFileSync(h.state, file)
    h.at('20', '20')
    last.status = status
    h.answer(answer)
    const before = h.submitted.length
    row = createSchedules({ schedules: [threeHourly] }, h.io)
    await row.tick()
    assert.equal(h.submitted.length - before, submits, name)
    assert.equal(row.status()[0]!.nextAt, utc('21'), name)
    assert.deepEqual(await told(row), removed, `${name}: the time without the Schedule is in no gap and no count`)
    if (name !== 'admitted') continue
    assert.equal(row.status()[0]!.trouble![0]!.kind, 'missed')
    h.at('21', '21')
    await row.tick()
    assert.deepEqual(await told(row), [undefined, 6, 0, ['dropped', 'dropped', ...gaps]], 'a Schedule added again counts from then')
  }

  for (const change of ['removed', 'corrected']) await t.test(`mistyped, then ${change}`, async t => {
    const h = harness(t)
    periodic(h)
    await createSchedules({ schedules: [threeHourly] }, h.io).tick()
    h.at('03', '03')
    await createSchedules({ schedules: [threeHourly] }, h.io).tick()
    h.at('05', '05')
    await createSchedules({ schedules: [{ ...declaration, at: 'x' }] }, h.io).tick()
    h.advance(60_000)
    const row = createSchedules({ schedules: change === 'removed' ? [] : [threeHourly] }, h.io)
    row.start()
    await row.stop()
    const [entry] = await row.history(day)
    assert.deepEqual([entry!.unknown, entry!.due, entry!.unreported], [undefined, 1, 0], 'an expression without a time had no due times')
    assert.deepEqual(entry!.gaps.map(gap => [gap.kind, gap.since, gap.until]), [['dropped', utc('05'), '2026-12-21T05:01:00.000Z']])
  })

  // The due time 03 fired, and the calendar fails: the next time is not known when the cadence ends.
  for (const fired of ['admitted', 'retried', 'without a receipt']) for (const change of ['removed', 'cadence changed']) await t.test(`${fired}, then ${change} before the next time is known`, async t => {
    const h = harness(t)
    periodic(h)
    const row = createSchedules({ schedules: [threeHourly] }, h.io)
    await row.tick()
    h.at('03', '03')
    h.calendar(async () => { throw new Error('cannot run') })
    if (fired === 'without a receipt') h.answer(() => { throw new ApiError('internal', 'lost receipt') })
    await row.tick()
    if (fired === 'retried') {
      h.works.get('w-1')!.status = 'failed'
      h.advance(1_000)
      await row.tick()
      assert.equal(h.submitted.at(-1)!.key, 'schedule/nightly/0/retry')
    }
    h.at('05', '05')
    periodic(h)
    const after = createSchedules({ schedules: change === 'removed' ? [] : [{ ...declaration, at: '360' }] }, h.io)
    after.start()
    await after.stop()
    const [entry] = await after.history(day)
    assert.deepEqual(entry!.gaps.filter(gap => gap.kind === 'dropped').map(gap => [gap.since, gap.until]), [['2026-12-21T03:00:00.001Z', utc('05')]])
    assert.deepEqual([entry!.unknown, entry!.unreported], [undefined, 0])
  })

  await t.test('a retry admitted past a due time that is not handled yet leaves that time dropped', async t => {
    const h = harness(t)
    periodic(h)
    const row = createSchedules({ schedules: [threeHourly] }, h.io)
    await row.tick()
    h.at('03', '03')
    await row.tick()
    h.works.get('w-1')!.status = 'failed'
    h.at('06', '06')
    let stopped: Promise<void> | undefined
    h.answer(() => { stopped = row.stop() })
    await row.tick()
    await stopped
    assert.equal(h.submitted.at(-1)!.key, 'schedule/nightly/0/retry')
    h.at('07', '07')
    const after = createSchedules({ schedules: [] }, h.io)
    after.start()
    await after.stop()
    assert.deepEqual((await after.history(day))[0]!.gaps.map(gap => [gap.kind, gap.since, gap.until]), [['dropped', utc('06'), utc('07')]])
  })

  for (const change of ['removed', 'cadence changed']) await t.test(change, async t => {
    const h = harness(t)
    periodic(h)
    let row = createSchedules({ schedules: [threeHourly] }, h.io)
    await row.tick()
    for (const hour of ['03', '06']) { h.at(hour, hour); await row.tick() }
    h.at('07', '07')
    const schedules = change === 'removed' ? [] : [{ ...declaration, at: '360' }]
    row = createSchedules({ schedules }, h.io)
    if (change === 'removed') {
      row.start()
      h.at('10', '10')
      row = createSchedules({ schedules: [threeHourly] }, h.io)
    }
    await row.tick()
    h.at('12', '12')
    await row.tick()
    const [entry] = await row.history(day)
    assert.deepEqual(entry!.gaps.map(({ kind, since, until, count, work }) => ({ kind, since, until, count, work })), [
      { kind: 'overrun', since: utc('06'), until: utc('06'), count: 1, work: 'w-1' },
      { kind: 'overrun', since: utc('12'), until: utc('12'), count: 1, work: 'w-1' },
    ], 'skips behind the same Work stay separate across cadences')
    assert.deepEqual((await row.history({ since: utc('08'), until: utc('10') }))[0]!.gaps, [], 'no gap covers time without that cadence')
  })
})

test('the due times are unknown with the reason, never 0, where the state, its start or the calendar cannot be read; a state that cannot be read fires nothing and stays as it is', async t => {
  const unknown = async (row: ReturnType<typeof createSchedules>, reason: RegExp, period: { since?: string; until?: string } = day) => {
    const [entry] = await row.history(period)
    assert.match(entry!.unknown!, reason)
    assert.deepEqual([entry!.due, entry!.unreported], [undefined, undefined])
  }
  const h = harness(t)
  periodic(h)
  let row = createSchedules({ schedules: [threeHourly] }, h.io)
  await row.tick()
  h.at('03', '03')
  await row.tick()
  h.works.get('w-1')!.status = 'succeeded'
  h.calendar(async () => { throw new Error('systemd-analyze cannot run') })
  await unknown(row, /cannot run/)
  h.calendar(async () => 'something else')
  await unknown(row, /no next UTC time/)
  periodic(h)
  h.at('05', '05')
  assert.equal((await row.history(day))[0]!.unreported, 0)

  // A file without the fields of the record is read without an error.
  const { next, at, nextAt, lastQuestion, last } = JSON.parse(readFileSync(h.state, 'utf8'))
  writeFileSync(h.state, JSON.stringify({ next, at, nextAt, lastQuestion, last, settledFiring: 0, later: { field: null } }))
  row = createSchedules({ schedules: [threeHourly] }, h.io)
  await row.tick()
  assert.equal(row.status()[0]!.reason, undefined)
  assert.deepEqual(JSON.parse(readFileSync(h.state, 'utf8')).later, { field: null }, 'an unknown field is no fault and is kept')
  await unknown(row, /recorded only since 2026-12-21T05/)
  h.at('06', '06')
  row = createSchedules({ schedules: [threeHourly] }, h.io)
  await row.tick()
  const after = { since: '2026-12-21T05:30:00.000Z', until: day.until }
  assert.deepEqual((await row.history(after)).map(entry => [entry.due, entry.unreported]), [[1, 0]], 'the start of the record survives a restart')
  h.works.get('w-2')!.status = 'succeeded'

  // The first form of a kept request has no retry, and a project only where its declaration named one.
  for (const project of ['P', undefined]) {
    const old = harness(t)
    periodic(old)
    mkdirSync(join(old.home, 'schedules'))
    writeFileSync(old.state, JSON.stringify({ next: 0, pending: { firing: 0, file: '/tasks/a.yml', request: { workflow: 'research', project, task: { title: 'kept' } } } }))
    const row = createSchedules({ schedules: [threeHourly] }, old.io)
    await row.tick()
    assert.deepEqual(old.submitted.map(params => [params.key, params.task.title]), project ? [['schedule/nightly/0', 'kept']] : [])
    assert.deepEqual(row.status()[0]!.last, project ? { work: 'w-1', status: 'running', retry: false } : undefined)
    assert.match(row.status()[0]!.reason ?? 'none', project ? /^none$/ : /dropped: it was never admitted/)
    if (project) old.works.get('w-1')!.status = 'succeeded'
    old.at('03', '03')
    await createSchedules({ schedules: [threeHourly] }, old.io).tick()
    assert.equal(old.submitted.at(-1)?.key, `schedule/nightly/${project ? 1 : 0}`, 'the Schedule goes on, also after a restart')
  }

  // The fields of the record are there, but the others were changed without them: the time was moved on, or taken and none stored.
  const saved = JSON.parse(readFileSync(h.state, 'utf8'))
  for (const nextAt of [utc('15'), undefined]) {
    h.at('14', '14')
    for (const schedules of [[threeHourly], []]) {
      writeFileSync(h.state, JSON.stringify({ ...saved, nextAt }))
      row = createSchedules({ schedules }, h.io)
      row.start()
      await row.stop()
      await unknown(row, /recorded only since 2026-12-21T14/, after)
      assert.deepEqual((await row.history(after))[0]!.gaps, [], 'no reason is made up for that time')
    }
  }

  rmSync(h.state)
  await unknown(createSchedules({ schedules: [threeHourly] }, h.io), /recorded only since/)
  // The state file holds the text of a Question, so neither its parser's message nor a value is repeated.
  const shape = 'state is not one this Schedule wrote'
  // The seal of this one fits its `{"next":0}`, so it is read as a record this release wrote.
  const sealed = JSON.stringify({ next: 0, cadences: {}, dueFrom: '2025-12-29T15:36:17.000Z', seal: createHash('sha256').update('{"next":0}').digest('hex') })
  for (const [contents, fault] of [['{"next": ann@example.com}', 'SyntaxError'], ['{"next": "ann@example.com', 'SyntaxError at line 1, column 26'], ['{}', shape], ['null', shape],
    ['{"next":1,"last":null}', `${shape}: last has a wrong shape`], [sealed, `${shape}: cadences has a wrong shape`]] as const) {
    writeFileSync(h.state, contents)
    for (const schedules of [[threeHourly], []]) {
      h.at('14', '14')
      const row = createSchedules({ schedules }, h.io)
      const before = h.submitted.length
      row.start()
      await row.tick()
      h.at('15', '15')
      await row.tick()
      await row.stop()
      assert.equal(h.submitted.length, before, `a due time fires nothing on ${contents}`)
      assert.equal(readFileSync(h.state, 'utf8'), contents)
      const [entry] = await row.history(day)
      assert.deepEqual([entry!.unknown, entry!.due, entry!.unreported], [`${h.state}: ${fault}`, undefined, undefined])
      if (schedules.length) assert.equal(row.status()[0]!.reason, `${h.state}: ${fault}`)
    }
  }

  // Each field that is read has its shape, down to the fields of its entries.
  const request = { project: 'P', workflow: 'research', task: {} }
  const pending = { firing: 0, file: 'a.yml', request, retry: false }
  const admitted = { ...pending, work: 'w-1' }
  const cadence = { at: '180', since: utc('00') }
  const gap = { kind: 'dropped', since: utc('00'), until: utc('00') }
  const trouble = { kind: 'failing', since: utc('00'), message: 'failed' }
  const wrong: Record<string, unknown[]> = {
    at: [1], nextAt: [1, 'soon'], dueFrom: ['soon', null], recordedSince: [false, 'soon'], seal: [1], lastQuestion: [[]], reason: [{}], refusedFiles: [1], settledFiring: ['0', -1],
    reasons: [[], { firing: 1 }, { calendar: 1 }],
    skipped: [null, { count: 1 }, { since: utc('00'), count: '1' }],
    cadences: [[null], [{ ...cadence, at: 1 }], [{ ...cadence, since: 'soon' }], [{ ...cadence, until: 1 }]],
    gaps: [{}, [null], ...[{ kind: 1 }, { since: 'soon' }, { until: undefined }, { count: '1' }, { work: 1 }, { detail: 1 }].map(patch => [{ ...gap, ...patch }])],
    trouble: [{}, ...[{ kind: 1 }, { since: 'soon' }, { message: undefined }, { count: '1' }, { work: 1 }].map(patch => [{ ...trouble, ...patch }])],
    lookup: [1, ...[{ at: 'soon' }, { zone: 1 }, { nextAt: undefined }].map(patch => ({ at: utc('00'), zone: 'UTC', nextAt: utc('03'), ...patch }))],
    handled: [{}, ['soon']],
    replaced: [1, { at: utc('00'), zone: 'UTC', nextAt: utc('03') }],
    pending: [1, ...[{ firing: '0' }, { file: 1 }, { request: null }, { request: { project: 1 } }, { retry: 'no' }, { due: 'soon' }, { missedAt: 'soon' }].map(patch => ({ ...pending, ...patch }))],
    last: [{ ...pending }, { ...admitted, retryAsked: 'no' }],
  }
  for (const [field, values] of Object.entries(wrong)) for (const value of values) {
    const contents = JSON.stringify({ next: 0, [field]: value })
    writeFileSync(h.state, contents)
    assert.equal(createSchedules({ schedules: [threeHourly] }, h.io).status()[0]!.reason, `${h.state}: ${shape}: ${field} has a wrong shape`, contents)
  }

  // Beside a file of a wrong shape another Schedule still fires at its due time.
  const beside = harness(t)
  periodic(beside)
  mkdirSync(join(beside.home, 'projects', 'P', 'schedules', 'other'), { recursive: true })
  writeFileSync(join(beside.home, 'projects', 'P', 'schedules', 'other', 'a.yml'), 'title: a\n')
  mkdirSync(join(beside.home, 'schedules'))
  for (const [firing, contents] of ['{"next":1,"last":null}', sealed].entries()) {
    writeFileSync(beside.state, contents)
    rmSync(join(beside.home, 'schedules', 'other.json'), { force: true })
    beside.at('00', '00')
    const two = createSchedules({ schedules: [threeHourly, { ...threeHourly, name: 'other' }] }, beside.io)
    await two.tick()
    beside.at('03', '03')
    for (const work of beside.works.values()) work.status = 'succeeded'
    const before = beside.submitted.length
    await two.tick()
    assert.deepEqual(beside.submitted.slice(before).map(params => params.key), [`schedule/other/${firing}`], contents)
    assert.equal(two.status()[0]!.reason!.startsWith(`${beside.state}: ${shape}`), true)
    assert.equal(readFileSync(beside.state, 'utf8'), contents)
  }
  rmSync(join(h.home, 'schedules'), { recursive: true })
  writeFileSync(join(h.home, 'schedules'), '')
  await unknown(createSchedules({ schedules: [] }, h.io), /ENOTDIR.*schedules/)

  for (const record of ['missing', 'seal does not fit']) await t.test(record, async t => {
    const h = harness(t)
    periodic(h)
    await createSchedules({ schedules: [threeHourly] }, h.io).tick()
    h.at('01', '01')
    createSchedules({ schedules: [] }, h.io).start()
    const saved = JSON.parse(readFileSync(h.state, 'utf8'))
    writeFileSync(h.state, JSON.stringify(record === 'missing' ? { next: 0, at: '180' } : { ...saved, next: 1 }))
    // Refuse the atomic write even when the tests run as a user who can write the directory.
    mkdirSync(`${h.state}.${process.pid}.tmp`)
    h.at('05', '05')
    const row = createSchedules({ schedules: [] }, h.io)
    row.start()
    await unknown(row, /record|seal/)
    await unknown(createSchedules({ schedules: [] }, h.io), /record|seal/)
  })
})

/** What the record says of the day: each gap, and the due times that have neither a Work nor a gap. */
async function told(row: ReturnType<typeof createSchedules>) {
  const [entry] = await row.history(day)
  assert.deepEqual([entry!.unknown, entry!.unreported], [undefined, 0])
  return entry!.gaps.map(gap => [gap.kind, gap.since, gap.until])
}

for (const restart of [false, true]) test(`after a clock that ran months ahead is corrected${restart ? ' while the Host is down' : ''}, the next Firing comes at the next time of the calendar`, async t => {
  const h = harness(t)
  periodic(h)
  h.setClock('2027-03-21T01:00:00.000Z')
  let row = createSchedules({ schedules: [threeHourly] }, h.io)
  await row.tick()
  assert.equal(row.status()[0]!.nextAt, '2027-03-21T03:00:00.000Z')
  h.setClock(utc('01'))
  if (restart) row = createSchedules({ schedules: [threeHourly] }, h.io)
  await row.tick()
  assert.equal(row.status()[0]!.nextAt, utc('03'))
  assert.equal(h.submitted.length, 0)
  h.at('03', '03')
  await row.tick()
  assert.deepEqual(h.submitted.map(params => params.key), ['schedule/nightly/0'])
  h.works.get('w-1')!.status = 'succeeded'
  assert.deepEqual((await row.history(day)).map(({ due, unreported, gaps }) => [due, unreported, gaps]), [[1, 0, []]], 'the record begins at the corrected time')

  // A small step back over the due time that fired does not bring it again.
  h.setClock('2026-12-21T02:59:59.000Z')
  await row.tick()
  assert.equal(row.status()[0]!.nextAt, utc('06'))

  // A release that does not know `lookup` keeps it and moves `nextAt` on: the lookup then says nothing of that time.
  const { cadences, gaps, recordedSince, dueFrom: _, seal: __, ...rest } = JSON.parse(readFileSync(h.state, 'utf8'))
  const moved = { ...rest, nextAt: utc('09'), replaced: { ...rest.lookup, at: utc('00'), since: utc('00') } }
  const seal = createHash('sha256').update(JSON.stringify(moved)).digest('hex')
  writeFileSync(h.state, JSON.stringify({ ...moved, cadences, gaps, recordedSince, dueFrom: utc('09'), seal }))
  h.setClock(utc('01'))
  row = createSchedules({ schedules: [threeHourly] }, h.io)
  await row.tick()
  assert.equal(row.status()[0]!.nextAt, utc('09'))
})

test('a due time makes one Work however the clock steps back over it, and a clock that ran ahead and fired there is still corrected', async t => {
  const daily = { ...declaration, at: String(24 * 60) }
  for (const { plan, fired, steps, keys, nextAt } of [
    // Behind for a moment, and right again before or after the next due time.
    { plan: daily, fired: '2026-12-22T00:00:00.000Z', steps: ['2026-12-21T22:00:00.000Z', '2026-12-22T10:01:00.000Z'], keys: 1, nextAt: '2026-12-23T00:00:00.000Z' },
    { plan: threeHourly, fired: utc('03'), steps: ['2026-12-20T22:00:00.000Z', '2026-12-20T20:00:00.000Z', utc('04')], keys: 1, nextAt: utc('06') },
    { plan: threeHourly, fired: utc('03'), steps: ['2026-12-20T22:00:00.000Z', utc('07')], keys: 2, nextAt: utc('09') },
    // Behind until the due time comes again.
    { plan: threeHourly, fired: utc('03'), steps: ['2026-12-21T02:58:53.000Z', utc('03'), '2026-12-21T03:00:07.000Z'], keys: 1, nextAt: utc('06') },
    { plan: threeHourly, fired: utc('03'), steps: ['2026-12-21T01:00:00.000Z', '2026-12-21T02:00:00.000Z', utc('03'), '2026-12-21T03:01:00.000Z', utc('06')], keys: 2, nextAt: utc('09') },
    { plan: threeHourly, fired: utc('03'), steps: [utc('06'), utc('02'), utc('03'), utc('04'), utc('09')], keys: 3, nextAt: utc('12') },
    // The clock was months ahead and stays corrected.
    { plan: threeHourly, fired: '2027-03-21T03:00:00.000Z', steps: [utc('02'), utc('03'), utc('06')], keys: 3, nextAt: utc('09') },
  ]) for (const restart of [false, true]) {
    const h = harness(t)
    periodic(h)
    h.setClock(new Date(Date.parse(fired) - 3_600_000).toISOString())
    let row = createSchedules({ schedules: [plan] }, h.io)
    await row.tick()
    for (const step of [fired, ...steps]) {
      h.setClock(step)
      if (restart) row = createSchedules({ schedules: [plan] }, h.io)
      await row.tick()
      for (const work of h.works.values()) work.status = 'succeeded'
    }
    const told = `${steps.join(', ')}${restart ? ' with restarts' : ''}`
    assert.equal(h.submitted.length, keys, told)
    assert.equal(row.status()[0]!.nextAt, nextAt, told)
    if (plan === threeHourly && fired === utc('03')) assert.equal((await row.history(day))[0]!.unreported, 0, told)
    if (fired !== '2027-03-21T03:00:00.000Z') continue
    // The lookup of the wrong time has no say when that time comes.
    h.setClock('2027-03-22T01:00:00.000Z')
    await row.tick()
    assert.ok((await row.history({}))[0]!.gaps.some(gap => gap.since === utc('09')), 'what passed since the last due time is recorded')
  }

  // Nor has it one after the expression was changed.
  const h = harness(t)
  periodic(h)
  h.setClock(utc('05'))
  await createSchedules({ schedules: [threeHourly] }, h.io).tick()
  h.setClock(utc('01'))
  await createSchedules({ schedules: [threeHourly] }, h.io).tick()
  const row = createSchedules({ schedules: [{ ...threeHourly, at: '240' }] }, h.io)
  await row.tick()
  h.setClock(utc('05'))
  await row.tick()
  assert.equal(row.status()[0]!.nextAt, utc('08'))
})

/**
 * What happens to a Schedule: the clock is set and the Host serves on, the Host serves until a time, is down until one,
 * or has `at` edited; `broken` is a clock set while the calendar cannot answer.
 */
type Happening = [what: 'clock' | 'serve' | 'down' | 'edit' | 'broken', to: string]
const tomorrow = (hour: string) => utc(hour).replace('-21T', '-22T')
const yesterday = (hour: string) => utc(hour).replace('-21T', '-20T')
// Every three hours, and the right day is the 21st unless told otherwise. `asked` is what the clock read at each Work.
for (const { name, declared, then, asked, due } of [
  // The clock ran ahead when the Schedule was declared, and was corrected: no due time of the right day was handled.
  { name: 'ahead, corrected, served', declared: tomorrow('01'), then: [['clock', utc('01')], ['serve', utc('04')]], asked: [utc('03')] },
  { name: 'ahead, corrected, down until before the wrong time', declared: tomorrow('01'), then: [['clock', utc('01')], ['down', utc('07')], ['serve', utc('09')]], asked: [utc('07'), utc('09')] },
  { name: 'ahead, corrected, down past the wrong time', declared: tomorrow('01'), then: [['clock', utc('01')], ['down', tomorrow('02')], ['serve', tomorrow('03')]], asked: [tomorrow('02'), tomorrow('03')] },
  { name: 'ahead by an hour and seconds, corrected, served over the wrong time', declared: '2026-12-21T03:00:30.000Z', then: [['clock', utc('02')], ['serve', utc('06')]], asked: [utc('03'), utc('06')] },
  { name: 'ahead, corrected while the calendar fails, down past the wrong time', declared: tomorrow('01'), then: [['broken', utc('01')], ['down', tomorrow('02')], ['serve', tomorrow('03')]], asked: [tomorrow('02'), tomorrow('03')] },
  // The time of 03 was handled while the clock ran ahead, and is the first one after the correction.
  { name: 'ahead, 03 handled, corrected, served', declared: utc('01'), then: [['clock', tomorrow('01')], ['clock', utc('02')], ['serve', utc('06')]], asked: [tomorrow('01'), utc('06')] },
  { name: 'ahead, 03 handled, corrected, down over 03 alone', declared: utc('01'), then: [['clock', tomorrow('01')], ['clock', utc('02')], ['down', utc('04')], ['serve', utc('06')]], asked: [tomorrow('01'), utc('06')] },
  { name: 'ahead, 03 handled, corrected, down until before the wrong time', declared: utc('01'), then: [['clock', tomorrow('01')], ['clock', utc('02')], ['down', utc('07')], ['serve', utc('09')]], asked: [tomorrow('01'), utc('07'), utc('09')] },
  { name: 'ahead, 03 handled, corrected, down past the wrong time', declared: utc('01'), then: [['clock', tomorrow('01')], ['clock', utc('02')], ['down', tomorrow('02')], ['serve', tomorrow('03')]], asked: [tomorrow('01'), tomorrow('02'), tomorrow('03')] },
  // `at` was edited while the clock ran ahead, to every two hours.
  { name: 'ahead, edited, corrected, served', declared: utc('01'), then: [['clock', tomorrow('01')], ['edit', '120'], ['clock', utc('05')], ['serve', utc('06')]], asked: [tomorrow('01'), utc('06')] },
  { name: 'ahead, edited, corrected, down past the wrong time', declared: utc('01'), then: [['clock', tomorrow('01')], ['edit', '120'], ['clock', utc('05')], ['down', tomorrow('01')], ['serve', tomorrow('02')]], asked: [tomorrow('01'), tomorrow('01'), tomorrow('02')] },
  // The clock was behind for a while.
  { name: 'behind, right again before a due time', declared: yesterday('20'), then: [['serve', utc('03')], ['clock', yesterday('22')], ['clock', utc('04')], ['serve', utc('06')]], asked: [yesterday('21'), utc('00'), utc('03'), utc('06')] },
  { name: 'behind, right again after a due time that passed', declared: yesterday('20'), then: [['serve', utc('03')], ['clock', yesterday('22')], ['down', utc('07')], ['serve', utc('09')]], asked: [yesterday('21'), utc('00'), utc('03'), utc('07'), utc('09')] },
  { name: 'behind while the calendar fails, right again', declared: yesterday('20'), then: [['serve', utc('03')], ['broken', yesterday('22')], ['down', utc('04')], ['serve', utc('06')]], asked: [yesterday('21'), utc('00'), utc('03'), utc('06')] },
  { name: 'behind until before an edit, right again', declared: utc('01'), then: [['serve', '2026-12-21T03:10:00.000Z'], ['edit', '60'], ['clock', utc('02')], ['clock', '2026-12-21T03:40:00.000Z'], ['serve', utc('04')]], asked: [utc('03'), utc('04')], due: 2 },
  { name: 'behind, served until right', declared: utc('01'), then: [['serve', utc('03')], ['clock', utc('02')], ['serve', utc('06')]], asked: [utc('03'), utc('06')] },
] as { name: string; declared: string; then: Happening[]; asked: string[]; due?: number }[]) test(`each due time is asked once, late after a time without a Host: ${name}`, async t => {
  const h = harness(t)
  periodic(h)
  h.setClock(declared)
  let plan = threeHourly
  let row = createSchedules({ schedules: [plan] }, h.io)
  const tick = async () => {
    await row.tick()
    for (const work of h.works.values()) work.status = 'succeeded'
  }
  await tick()
  for (const [what, to] of then) {
    if (what === 'serve') {
      while (h.io.now() < Date.parse(to)) { h.advance(15_000); await tick() }
      continue
    }
    if (what === 'edit') plan = { ...plan, at: to }
    else if (what === 'down') h.advance(Date.parse(to) - h.io.now())
    else h.setClock(to)
    if (what === 'broken') h.calendar(async () => { throw new Error('cannot run') })
    else periodic(h)
    if (what === 'edit' || what === 'down') row = createSchedules({ schedules: [plan] }, h.io)
    await tick()
  }
  assert.deepEqual([...h.works.values()].map(work => work.admittedAt), asked)
  if (due !== undefined) assert.equal((await row.history(day))[0]!.due, due, 'no due time is counted under two cadences')
})

test('a due time that a release without the list handled is not asked again after the calendar failed on a clock that was behind', async t => {
  const h = harness(t)
  periodic(h)
  h.setClock(utc('02'))
  const row = createSchedules({ schedules: [threeHourly] }, h.io)
  await row.tick()
  h.at('03', '03')
  await row.tick()
  h.works.get('w-1')!.status = 'succeeded'
  h.calendar(async () => { throw new Error('cannot run') })
  h.setClock(utc('01'))
  await row.tick()
  // That release handles 06 on the right clock, and its calendar fails too: it moves only what it knows.
  writeFileSync(h.state, JSON.stringify({ ...JSON.parse(readFileSync(h.state, 'utf8')), dueFrom: utc('06') }))
  periodic(h)
  h.at('07', '07')
  const upgraded = createSchedules({ schedules: [threeHourly] }, h.io)
  await upgraded.tick()
  assert.deepEqual([h.submitted.length, upgraded.status()[0]!.nextAt], [1, utc('09')])
})

test('of more due times than the list keeps, the newest do not fire again, and the reason says which a Schedule waits for', async t => {
  const h = harness(t)
  periodic(h)
  const row = createSchedules({ schedules: [{ ...declaration, at: '1' }] }, h.io)
  await row.tick()
  const serve = async (minutes: number) => {
    for (let minute = 0; minute < minutes; minute++) {
      h.advance(60_000)
      await row.tick()
      for (const work of h.works.values()) work.status = 'succeeded'
    }
  }
  await serve(180)
  assert.equal(h.submitted.length, 180)
  assert.equal(row.status()[0]!.reason, undefined)
  h.setClock(utc('00'))
  await row.tick()
  await serve(80)
  assert.equal(h.submitted.length, 260, 'the 80 oldest are not known any more')
  assert.equal(row.status()[0]!.reason, `the clock was set back: the due times through ${utc('03')} that were handled before do not fire again`)
  await serve(20)
  h.advance(5 * 60_000)
  await row.tick()
  assert.match(row.status()[0]!.reason!, /the clock was set back/, 'also after a wait in which only handled times passed')
  await serve(75)
  assert.equal(h.submitted.length, 260)
  assert.equal(row.status()[0]!.reason, undefined)
  await serve(1)
  assert.equal(h.submitted.length, 261)
})

test('after a change of the time zone the next Firing comes once, at the time of the new zone', async t => {
  const before = process.env.TZ
  t.after(() => { if (before === undefined) delete process.env.TZ; else process.env.TZ = before })
  const plan = { ...declaration, at: '*-*-* 09:00:00' }
  const started = async () => {
    process.env.TZ = 'Europe/Berlin'
    const h = harness(t)
    h.calendar(localCalendar(h.io.now))
    const row = createSchedules({ schedules: [plan] }, h.io)
    await row.tick()
    assert.equal(row.status()[0]!.nextAt, utc('08'))
    return { h, row }
  }
  /** Tick at each hour, and give those at which a Work was submitted. */
  const fired = async (h: ReturnType<typeof harness>, row: ReturnType<typeof createSchedules>, from: number, until = 23) => {
    const hours: number[] = []
    for (let hour = from; hour <= until; hour++) {
      h.at(String(hour).padStart(2, '0'), '23')
      const count = h.submitted.length
      await row.tick()
      if (h.submitted.length > count) hours.push(hour)
      for (const work of h.works.values()) work.status = 'succeeded'
    }
    return hours
  }
  const west = await started()
  process.env.TZ = 'America/New_York'
  assert.deepEqual(await fired(west.h, west.row, 5), [14])
  assert.equal(west.row.status()[0]!.nextAt, '2026-12-22T14:00:00.000Z')

  // Nine o'clock of the new zone has passed already, while the old one was in force.
  const east = await started()
  east.h.at('05', '05')
  process.env.TZ = 'Asia/Ho_Chi_Minh'
  // Until the calendar answers, the time of the old zone does not fire either.
  east.h.calendar(async () => { throw new Error('cannot run') })
  assert.deepEqual(await fired(east.h, east.row, 5, 7), [])
  assert.equal(east.row.status()[0]!.reason, 'cannot run')
  east.h.calendar(localCalendar(east.h.io.now))
  east.h.advance(59 * 60_000)
  await east.row.tick()
  assert.equal(east.row.status()[0]!.nextAt, '2026-12-22T02:00:00.000Z')
  assert.deepEqual(await fired(east.h, east.row, 8), [])
  assert.deepEqual(await told(east.row), [['dropped', utc('02'), '2026-12-21T07:59:00.000Z']])

  // A change that is taken back while the calendar cannot answer leaves the stored time, and no reason.
  const back = await started()
  process.env.TZ = 'Asia/Ho_Chi_Minh'
  back.h.calendar(async () => { throw new Error('cannot run') })
  await back.row.tick()
  assert.equal(back.row.status()[0]!.reason, 'cannot run')
  process.env.TZ = 'Europe/Berlin'
  await back.row.tick()
  assert.deepEqual(back.row.status(), [{ name: 'nightly', nextAt: utc('08') }])
  back.h.calendar(localCalendar(back.h.io.now))
  back.h.at('08', '08')
  back.h.answer(() => back.h.at('10', '10'))
  await back.row.tick()
  assert.deepEqual(await told(back.row), [['delayed', utc('08'), utc('10')]], 'the calendar is not blamed for a later wait')

  // The Host was down over the change and the time of the old zone: a time of the new one that passed too fires late.
  for (const [start, hours, gaps] of [[10, [14], [['missed', utc('08'), utc('10')], ['idle', utc('10'), utc('11')]]], [16, [17], [['missed', utc('08'), utc('16')], ['idle', utc('16'), utc('17')]]]] as const) {
    const { h } = await started()
    process.env.TZ = 'America/New_York'
    h.at(String(start), '23')
    const row = createSchedules({ schedules: [plan] }, h.io)
    h.calendar(async () => { throw new Error('cannot run') })
    const asked = h.lookups.length
    await row.tick()
    await row.tick()
    assert.deepEqual([h.submitted.length, h.lookups.length], [0, asked + 1], 'without an answer nothing fires, and the calendar rests for a minute')
    h.calendar(localCalendar(h.io.now))
    assert.deepEqual(await fired(h, row, start + 1), hours)
    assert.deepEqual(await told(row), gaps)
  }
})

for (const edited of [false, true]) test(`after its state file was lost a Schedule fires under the first number without a Work, ${edited ? 'with an edited first Question' : 'with the same Questions'}`, async t => {
  const h = harness(t)
  periodic(h)
  // As the Work service does: a key has one Work, and another request under it is refused.
  const { submit } = h.io.work
  h.io.work.submit = async params => {
    const work = h.io.work.show(workIdOf(params.key!))
    if (!work) return await submit(params)
    if (edited && params.task.goal === 'edited') throw new ApiError('refused', 'already admitted with another request')
    return { work: work.id, status: work.status, key: params.key!, duplicate: true }
  }
  let row = createSchedules({ schedules: [threeHourly] }, h.io)
  await row.tick()
  for (const hour of ['03', '06']) {
    h.at(hour, hour)
    await row.tick()
    for (const work of h.works.values()) work.status = 'succeeded'
  }
  rmSync(h.state)
  if (edited) writeFileSync(join(h.questions, 'a.yml'), 'title: a\ngoal: edited\n')
  row = createSchedules({ schedules: [threeHourly] }, h.io)
  await row.tick()
  h.at('09', '09')
  await row.tick()
  assert.deepEqual(h.submitted.map(params => params.key), ['schedule/nightly/0', 'schedule/nightly/1', 'schedule/nightly/2'])
  assert.equal(row.status()[0]!.reason, undefined)
})

for (const retry of [false, true]) test(`after its state file was lost a Schedule fires nothing while the last ${retry ? 'retry' : 'Work'} runs, and does not ask it again when it fails`, async t => {
  const h = harness(t)
  periodic(h)
  await createSchedules({ schedules: [threeHourly] }, h.io).tick()
  h.at('03', '03')
  let row = createSchedules({ schedules: [threeHourly] }, h.io)
  await row.tick()
  if (retry) {
    h.works.get('w-1')!.status = 'failed'
    await row.tick()
  }
  const last = `w-${h.submitted.length}`
  rmSync(h.state)
  for (const hour of ['04', '06', '09']) {
    h.at(hour, hour)
    // The Work is still known after another restart.
    row = createSchedules({ schedules: [threeHourly] }, h.io)
    await row.tick()
  }
  assert.equal(h.submitted.at(-1)!.key, `schedule/nightly/0${retry ? '/retry' : ''}`)
  assert.deepEqual(row.status()[0]!.last, { work: last, status: 'running', retry })
  h.works.get(last)!.status = 'failed'
  await row.tick()
  h.at('12', '12')
  await row.tick()
  assert.deepEqual(h.submitted.slice(retry ? 2 : 1).map(params => params.key), ['schedule/nightly/1'])
})

test('a due time whose admission a kill cut off is handled once, whatever its request is answered', async t => {
  /** The Host is killed at 03 before the admission answers. */
  const killed = async (prepare: (h: ReturnType<typeof harness>) => Promise<void> = async () => {}) => {
    const h = harness(t)
    periodic(h)
    await createSchedules({ schedules: [threeHourly] }, h.io).tick()
    await prepare(h)
    const admit = h.io.work.submit
    const row = createSchedules({ schedules: [threeHourly] }, h.io)
    const sent = new Promise<void>(arrived => { h.io.work.submit = () => { arrived(); return new Promise(() => {}) } })
    if (h.io.now() < Date.parse(utc('03'))) h.at('03', '03')
    void row.tick()
    await sent
    h.io.work.submit = admit
    h.advance(5_000)
    return h
  }
  const again = async (h: ReturnType<typeof harness>, at = threeHourly.at) => {
    const row = createSchedules({ schedules: [{ ...threeHourly, at }] }, h.io)
    await row.tick()
    await row.tick()
    assert.deepEqual(h.submitted.map(params => params.key), ['schedule/nightly/0'], 'one due time makes one request')
    return row
  }

  const soon = await killed()
  // A second kill, while the calendar is asked, finds the receipt and the due time settled in one write.
  soon.calendar(() => new Promise(() => {}))
  void createSchedules({ schedules: [threeHourly] }, soon.io).tick()
  await new Promise<void>(done => setImmediate(done))
  periodic(soon)
  let row = await again(soon)
  assert.deepEqual([row.status()[0]!.nextAt, row.status()[0]!.trouble, row.status()[0]!.reason], [utc('06'), undefined, undefined])
  assert.deepEqual(await told(row), [])
  soon.at('06', '06')
  await row.tick()
  assert.equal(row.status()[0]!.trouble, undefined, 'the first skip is not told as the second')

  const late = await killed()
  late.at('10', '10')
  row = await again(late)
  assert.deepEqual(row.status()[0]!.trouble, [{ kind: 'missed', since: utc('03'), work: 'w-1', message: `Firing due ${utc('03')} was made more than one minute late.` }])
  assert.deepEqual(await told(row), [['missed', utc('03'), utc('10')]])

  for (const [code, kind] of [['refused', 'refused'], ['internal', 'uncertain']] as const) {
    const h = await killed()
    h.answer(() => { throw new ApiError(code, 'no Work') })
    row = await again(h)
    assert.deepEqual([row.status()[0]!.nextAt, row.status()[0]!.reason], [utc('06'), 'no Work'], kind)
    assert.deepEqual(await told(row), [[kind, utc('03'), utc('03')]])
  }

  // The cadence is another one at the start: the request still stands for its due time, and only later ones are dropped.
  const edited = await killed()
  row = await again(edited, '60')
  assert.deepEqual(await told(row), [['uncertain', utc('03'), utc('03')]])
  const editedLate = await killed()
  editedLate.at('10', '10')
  row = await again(editedLate, '60')
  assert.deepEqual(await told(row), [['uncertain', utc('03'), utc('03')], ['dropped', '2026-12-21T03:00:00.001Z', utc('10')]])
  assert.equal(row.status()[0]!.trouble?.[0]?.kind, 'missed')

  // The stored time is from before the Schedule was added again, so the request does not name it as a due time.
  const added = await killed(async h => {
    h.at('01', '01')
    createSchedules({ schedules: [] }, h.io).start()
    h.at('03', '03')
    h.advance(30_000)
  })
  added.at('05', '05')
  row = await again(added)
  assert.equal(row.status()[0]!.nextAt, utc('06'))
  assert.deepEqual(row.status()[0]!.trouble?.map(item => item.kind), ['missed'])

  // A retry is made for no due time: the stored one is still there to fire.
  const retried = harness(t)
  periodic(retried)
  retriesEnd(retried, () => 'succeeded')
  row = createSchedules({ schedules: [threeHourly] }, retried.io)
  await row.tick()
  retried.at('03', '03')
  await row.tick()
  createSchedules({ schedules: [] }, retried.io).start()
  retried.works.get('w-1')!.status = 'failed'
  retried.at('07', '07')
  await createSchedules({ schedules: [threeHourly] }, retried.io).tick()
  assert.deepEqual(retried.submitted.map(params => params.key), ['schedule/nightly/0', 'schedule/nightly/0/retry', 'schedule/nightly/1'])
})

test('what waited while the Host served is told so after an edit made the row anew', async t => {
  const waiting = async (fault: (h: ReturnType<typeof harness>) => void) => {
    const h = harness(t)
    periodic(h)
    const io = { ...h.io, host: { turns: new Map() } }
    let row = createSchedules({ schedules: [threeHourly] }, io)
    const serve = async (minutes: number) => {
      for (let half = 0; half < minutes * 2; half++) { h.advance(30_000); await row.tick() }
    }
    const edit = async (at = threeHourly.at) => {
      row = createSchedules({ schedules: [{ ...threeHourly, at }] }, io)
      row.start()
      await row.stop()
      row = createSchedules({ schedules: [{ ...threeHourly, at }] }, io)
    }
    await edit()
    h.at('03', '03')
    fault(h)
    await row.tick()
    await serve(239)
    await edit()
    return { h, serve, edit, row: () => row }
  }
  const admission = await waiting(h => h.answer(() => { throw new ApiError('internal', 'lost receipt') }))
  admission.h.answer()
  await admission.serve(1)
  const [late] = admission.h.works.values()
  assert.equal(admission.row().status()[0]!.last!.work, late!.id)
  assert.equal(admission.row().status()[0]!.trouble, undefined, 'a Firing late while the Host served is not missed')
  assert.deepEqual((await told(admission.row())).at(-1), ['delayed', utc('06'), '2026-12-21T06:59:30.000Z'])

  const calendar = await waiting(h => h.calendar(async () => { throw new Error('cannot run') }))
  periodic(calendar.h)
  await calendar.serve(1)
  assert.deepEqual(await told(calendar.row()), [['calendar', utc('03'), '2026-12-21T06:59:30.000Z']], 'the reason of the wait is kept too')

  // Under another expression the earlier trouble with the calendar is over, and the wait is for the admission alone.
  const both = await waiting(h => {
    h.calendar(async () => { throw new Error('cannot run') })
    h.answer(() => { throw new ApiError('internal', 'lost receipt') })
  })
  periodic(both.h)
  both.h.answer(() => both.h.at('09', '09'))
  await both.edit('60')
  await both.row().tick()
  assert.deepEqual((await told(both.row())).map(([kind]) => kind), ['uncertain', 'dropped', 'delayed'])
})

test('the reason of a refused Question stands until a Firing is admitted, and that of the calendar until it answers', async t => {
  const h = harness(t)
  periodic(h)
  const reason = (row: ReturnType<typeof createSchedules>) => row.status()[0]!.reason
  const question = `${join(h.questions, 'a.yml')}: is not a YAML map`
  // No other Question can take its place.
  rmSync(join(h.questions, 'c.yml'))
  writeFileSync(join(h.questions, 'a.yml'), '- not a map\n')
  let row = createSchedules({ schedules: [threeHourly] }, h.io)
  await row.tick()
  h.at('03', '03')
  await row.tick()
  assert.equal(reason(row), question)
  const mistyped = "Failed to parse calendar specification 'x'"
  row = createSchedules({ schedules: [{ ...declaration, at: 'x' }] }, h.io)
  await row.tick()
  assert.equal(reason(row), `${question}; ${mistyped}`)
  row = createSchedules({ schedules: [threeHourly] }, h.io)
  await row.tick()
  assert.equal(reason(row), question, 'the calendar takes only its own reason away')
  const refused = readFileSync(h.state, 'utf8')
  h.at('06', '06')
  await row.tick()
  assert.equal(reason(row), question)
  writeFileSync(join(h.questions, 'a.yml'), 'title: repaired\n')
  h.at('09', '09')
  await row.tick()
  assert.equal(reason(row), undefined)

  // A release that keeps no `reasons` wrote the file last: it took the reason away, or has one of its own.
  h.at('04', '04')
  for (const [change, before, after] of [
    [{ reason: undefined }, undefined, undefined],
    [{ reason: 'not admitted' }, 'not admitted', 'not admitted'],
    [{ reason: 'cannot run', nextAt: undefined }, 'cannot run', undefined],
  ] as const) {
    const { cadences: _, seal: __, ...rest } = { ...JSON.parse(refused), ...change }
    writeFileSync(h.state, JSON.stringify(rest))
    row = createSchedules({ schedules: [threeHourly] }, h.io)
    assert.equal(reason(row), before)
    await row.tick()
    assert.equal(reason(row), after)
  }
})

test('while the state cannot be written nothing is submitted, and once it can the due time makes one Work', async t => {
  const h = harness(t)
  periodic(h)
  const row = createSchedules({ schedules: [threeHourly] }, h.io)
  await row.tick()
  // Refuse the atomic write even when the tests run as a user who can write the directory.
  const block = `${h.state}.${process.pid}.tmp`
  const second = async () => { h.advance(1_000); await row.tick() }
  let calls = 0
  const admit = h.io.work.submit
  h.io.work.submit = params => { calls++; return admit(params) }
  h.at('03', '03')
  mkdirSync(block)
  for (let i = 0; i < 90; i++) await second()
  assert.equal(calls, 0)
  assert.match(row.status()[0]!.reason!, /EISDIR/)
  assert.match((await row.history(day))[0]!.unknown!, /not settled yet: EISDIR/)
  rmSync(block, { recursive: true })
  for (let i = 0; i < 3; i++) await second()
  assert.deepEqual(h.submitted.map(params => params.key), ['schedule/nightly/0'])
  assert.equal(row.status()[0]!.reason, undefined, 'the reason goes with the fault')
  assert.deepEqual((await told(row)).map(([kind]) => kind), ['delayed'])

  // The receipt came and could not be written: that is no uncertain admission, and it is not asked again.
  h.works.get('w-1')!.status = 'succeeded'
  h.at('06', '06')
  h.answer(() => { mkdirSync(block) })
  await row.tick()
  h.answer()
  await second()
  assert.match(row.status()[0]!.reason!, /EISDIR/)
  rmSync(block, { recursive: true })
  await second()
  assert.equal(calls, 2)
  assert.equal(row.status()[0]!.reason, undefined)
  assert.equal(JSON.parse(readFileSync(h.state, 'utf8')).next, 2)
  assert.deepEqual((await told(row)).map(([kind]) => kind), ['delayed'])
})

test('a period with more due times than one answer of systemd holds is counted whole, or is unknown', async t => {
  const h = harness(t)
  periodic(h)
  const row = createSchedules({ schedules: [{ ...declaration, at: '15' }] }, h.io)
  await row.tick()
  h.advance(14 * 86_400_000)
  await row.tick()
  const [entry] = await row.history({ since: utc('00') })
  assert.deepEqual([entry!.due, entry!.unreported], [1344, 0])
  h.advance(1100 * 86_400_000)
  await row.tick()
  const [endless] = await row.history({ since: '2027-01-05T00:00:00.000Z' })
  assert.match(endless!.unknown!, /more than 100000 due times/)
})

test('the record is kept for 31 days and at most 1000 entries, and a period before what is left is unknown', async t => {
  const h = harness(t)
  periodic(h)
  rmSync(join(h.questions, 'c.yml'))
  let row = createSchedules({ schedules: [threeHourly] }, h.io)
  await row.tick()
  const saved = JSON.parse(readFileSync(h.state, 'utf8'))
  const gap = (ms: number) => ({ kind: 'refused', since: new Date(ms).toISOString(), until: new Date(ms).toISOString() })
  const now = Date.parse(utc('03'))
  const old = now - 32 * 86_400_000
  const kept = now - 30 * 86_400_000
  const fire = async (gaps: object[]) => {
    writeFileSync(h.state, JSON.stringify({ ...saved, cadences: [{ at: '180', since: new Date(old - 1).toISOString() }], gaps }))
    writeFileSync(join(h.questions, 'a.yml'), '- not a map\n')
    h.at('03', '03')
    row = createSchedules({ schedules: [threeHourly] }, h.io)
    await row.tick()
    return JSON.parse(readFileSync(h.state, 'utf8')).gaps as { since: string }[]
  }
  assert.deepEqual((await fire([gap(old), gap(kept)])).map(entry => entry.since), [new Date(kept).toISOString(), utc('03')])
  assert.match((await row.history({ since: new Date(old).toISOString() }))[0]!.unknown!, /recorded only since/)
  assert.equal((await row.history({ since: new Date(kept).toISOString() }))[0]!.unknown, undefined)
  const many = await fire(Array.from({ length: 1000 }, (_, i) => gap(kept + i * 60_000)))
  assert.deepEqual([many.length, many[0]!.since], [1000, new Date(kept + 60_000).toISOString()])
  const [entry] = await row.history({ since: new Date(kept + 30_000).toISOString() })
  assert.deepEqual([entry!.unknown, entry!.gaps.length, entry!.gapsOmitted], [undefined, 100, 900], 'the newest are shown')
})

test('the real Profile fires Schedules, refuses invalid edits before stopping, recovers a failed reload and drains a pending Firing', { timeout: 300_000, skip: process.platform === 'darwin' && 'needs Linux: it stands in for systemd-analyze, which macOS does not ask' }, async t => {
  let stopHost: (() => Promise<void>) | undefined
  // Stop the Host before deleting files that its active rows may still use.
  t.after(() => stopHost?.())
  const { home, questions, state } = site(t)
  const attempts = mkdtempSync(join(tmpdir(), 'system-schedule-attempts-'))
  t.after(() => rmSync(attempts, { recursive: true, force: true }))
  // Fix the child Host's clock as well as its calendar output.
  const clock = join(home, 'clock.mjs')
  writeFileSync(join(home, 'now.json'), JSON.stringify('2026-12-21T00:00:00.000Z'))
  const settingsFixture = pathToFileURL(resolve(import.meta.dirname, '../../host/tests/fixtures/schedule-settings.ts')).href
  writeFileSync(clock, `import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
Date.now = () => Date.parse(JSON.parse(readFileSync(${JSON.stringify(join(home, 'now.json'))}, 'utf8')))
registerHooks({ resolve(specifier, context, next) {
  if (specifier === '../src/settings.ts' && context.parentURL.endsWith('/host/bin/host.ts')) return { url: ${JSON.stringify(settingsFixture)}, shortCircuit: true }
  return next(specifier, context)
} })
`)
  const bin = join(home, 'bin')
  mkdirSync(bin)
  writeFileSync(join(bin, 'systemd-analyze'), `#!${process.execPath}\nif (process.argv.length !== 4 || process.argv[2] !== 'calendar') process.exit(2)\nif (process.argv[3] === 'wrong') { process.stderr.write(process.env.SYSTEMD_LOG_COLOR === '0' ? 'Failed to parse calendar specification' : String.fromCharCode(27) + '[0;1;31mFailed to parse calendar specification' + String.fromCharCode(27) + '[0m'); process.exit(1) }\nconst year = Math.max(2999, Number(JSON.parse(require('node:fs').readFileSync(${JSON.stringify(join(home, 'now.json'))}, 'utf8')).slice(0, 4)) + 1)\nconsole.log('Next elapse: Tue ' + year + '-01-01 00:00:00 UTC')\n`, { mode: 0o755 })
  mkdirSync(join(home, 'schedules'))
  writeFileSync(state, JSON.stringify({ next: 0, at: 'daily', nextAt: '2000-01-01T00:00:00.000Z' }))
  writeFileSync(join(questions, 'a.yml'), `title: Scheduled proposal\ngoal: 'FAKE {"mode":"text","text":"A proposal."}'\n`)
  writeFileSync(join(questions, 'c.yml'), `title: Another proposal\ngoal: 'FAKE {"mode":"text","text":"Another proposal."}'\n`)
  writeFileSync(join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  TEST: stand-in\n', { mode: 0o600 })
  mkdirSync(join(home, 'accounts', 'codex', '1'), { recursive: true })
  writeFileSync(join(home, 'accounts', 'codex', '1', 'auth.json'), '{}')
  writeFileSync(join(home, 'cordis.patch.yml'), JSON.stringify([
    { id: 'work', config: { workspaces: [{ name: 'P', path: home, check: { name: 'unused', run: 'node --test' } }] } },
    { id: 'claude-code', config: { command: resolve(import.meta.dirname, '../../runtime/tests/fixtures/fake-claude.mjs'), root: attempts, accounts: [{ ref: 'claude-code/1', tokenRef: 'TEST', capabilities: ['brainstorm.idea', 'brainstorm.synthesis', 'research.investigate', 'research.synthesis'] }] } },
    { id: 'codex', config: { command: resolve(import.meta.dirname, '../../runtime/tests/fixtures/fake-codex.mjs'), root: attempts, accounts: [{ ref: 'codex/1', capabilities: ['research.investigate'] }] } },
    { id: 'schedule', config: { schedules: [
      { name: 'nightly', project: 'P', workflow: 'brainstorm', at: 'daily' },
      { name: 'trouble', project: 'P', workflow: 'brainstorm', at: 'wrong' },
    ] } },
  ]))
  const child = spawn(process.execPath, ['--import', clock, resolve(import.meta.dirname, '../../host/bin/host.ts'), 'serve'], {
    env: { ...process.env, SYSTEM_HOME: home, DSH_HOME: home, SYSTEMD_LOG_COLOR: '1', PATH: `${bin}:${process.env.PATH}` }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  let stderr = ''
  child.stderr.on('data', chunk => { stderr += chunk })
  stopHost = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return
    const ended = new Promise<void>(done => child.once('exit', () => done()))
    child.kill('SIGTERM')
    const timeout = setTimeout(() => child.kill('SIGKILL'), 60_000)
    try { await ended } finally { clearTimeout(timeout) }
  }
  await Promise.race([
    once(child.stdout, 'data', { signal: t.signal }),
    once(child, 'exit', { signal: t.signal }).then(([code]) => { throw new Error(`Host exited ${code}: ${stderr}`) }),
  ])
  let status = await call(socketPath(home), 'host.status', {})
  assert.ok(status.schedules, 'host.status lists Schedules')
  while (!status.schedules.find(s => s.name === 'trouble')?.reason || !status.schedules.find(s => s.name === 'nightly')?.last || status.schedules.find(s => s.name === 'nightly')?.nextAt !== '2999-01-01T00:00:00.000Z') {
    t.signal.throwIfAborted()
    await new Promise<void>(done => setImmediate(done))
    status = await call(socketPath(home), 'host.status', {})
  }
  assert.equal(status.ready, true)
  assert.match(status.schedules.find(s => s.name === 'trouble')!.reason!, /Failed to parse/)
  assert.ok(!status.schedules.find(s => s.name === 'trouble')!.reason!.includes('\x1b'), 'calendar reasons contain no terminal escape character')
  const scheduled = status.schedules.find(s => s.name === 'nightly')!
  assert.equal(scheduled.nextAt, '2999-01-01T00:00:00.000Z')
  assert.deepEqual(scheduled.trouble, [{ kind: 'missed', since: '2000-01-01T00:00:00.000Z', work: scheduled.last!.work, message: 'Firing due 2000-01-01T00:00:00.000Z was made more than one minute late.' }])
  const { dueTimes } = await call(socketPath(home), 'work.report', { since: '1999-12-31', until: '2000-01-02' })
  const reported = dueTimes!.find(entry => entry.name === 'nightly')!
  assert.deepEqual(reported.gaps.map(gap => [gap.kind, gap.since]), [['missed', '2000-01-01T00:00:00.000Z']], 'the report shows the record of a period')
  assert.match(reported.unknown!, /recorded only since/, 'the state file named no start')
  assert.ok(scheduled.last, JSON.stringify(scheduled))
  assert.equal(scheduled.last.retry, false)
  let view = await call(socketPath(home), 'work.show', { work: scheduled.last!.work })
  while (view.status === 'running') {
    t.signal.throwIfAborted()
    await new Promise<void>(done => setImmediate(done))
    view = await call(socketPath(home), 'work.show', { work: view.id })
  }
  assert.equal(view.project, 'P')
  assert.equal(view.workflow.id, 'brainstorm')
  assert.equal(view.status, 'succeeded', view.reason)
  assert.equal((await everyWork(params => call(socketPath(home), 'work.list', params))).length, 1)
  const ended = await call(socketPath(home), 'host.status', {})
  assert.deepEqual(ended.schedules.find(s => s.name === 'nightly')!.last, { work: view.id, status: 'succeeded', retry: false })
  const patchPath = join(home, 'cordis.patch.yml')
  const good = readFileSync(patchPath, 'utf8')
  const refused = JSON.parse(good)
  refused.find((row: { id: string }) => row.id === 'schedule').config.schedules[0].unexpected = true
  async function waitFor(predicate: (s: Result<'host.status'>) => boolean, reason: string) {
    let s = await call(socketPath(home), 'host.status', {})
    // Only the backstop against a hang: what is waited for says itself when it is there.
    const deadline = performance.now() + 120_000
    while (!predicate(s) && performance.now() < deadline) {
      t.signal.throwIfAborted()
      await delay(50, undefined, { signal: t.signal })
      s = await call(socketPath(home), 'host.status', {})
    }
    assert.ok(predicate(s), `${reason}: ${JSON.stringify(s)}`)
    return s
  }
  let lastWork = view.id
  for (const [contents, reason, year] of [[JSON.stringify(refused), /nightly.*unknown field unexpected/, 3000], ['[', /failed to parse/, 4000]] as const) {
    const before = readFileSync(join(home, 'settings-events.jsonl'), 'utf8')
    writeFileSync(patchPath, contents)
    await waitFor(s => reason.test(s.settings?.reason ?? ''), 'refused edit is reported')
    assert.equal(readFileSync(join(home, 'settings-events.jsonl'), 'utf8'), before, 'invalid settings neither stop nor reconcile the row')
    writeFileSync(join(home, 'now.json'), JSON.stringify(`${year}-01-01T00:00:00.000Z`))
    const fired = await waitFor(s => {
      const last = s.schedules.find(entry => entry.name === 'nightly')?.last
      return last !== undefined && last.work !== lastWork && last.status === 'succeeded'
    }, 'Schedules keep firing under a refused edit')
    assert.match(fired.settings!.reason!, reason)
    lastWork = fired.schedules.find(entry => entry.name === 'nightly')!.last!.work
  }
  writeFileSync(patchPath, good)
  await waitFor(s => s.settings?.reason === undefined, 'repair clears the refusal')

  const changed = JSON.parse(good)
  changed.find((row: { id: string }) => row.id === 'schedule').config.schedules[0].at = 'hourly'
  writeFileSync(join(home, 'fail-reconcile'), '')
  writeFileSync(patchPath, JSON.stringify(changed))
  await waitFor(s => /injected pre-apply reconcile failure/.test(s.settings?.reason ?? ''), 'failed reconcile is reported')
  writeFileSync(join(home, 'now.json'), JSON.stringify('5000-01-01T00:00:00.000Z'))
  const recovered = await waitFor(s => {
    const last = s.schedules.find(entry => entry.name === 'nightly')?.last
    return last !== undefined && last.work !== lastWork && last.status === 'succeeded' && s.schedules.find(entry => entry.name === 'nightly')?.nextAt === '5001-01-01T00:00:00.000Z'
  }, 'Schedules keep firing after a pre-apply reconcile failure')
  assert.match(recovered.settings!.reason!, /injected pre-apply reconcile failure/)
  assert.equal(recovered.ready, true)

  const eventsPath = join(home, 'settings-events.jsonl')
  const events = (): { event: string; key?: string; work?: string }[] => readFileSync(eventsPath, 'utf8').split('\n').slice(0, -1).map(line => JSON.parse(line))
  // When the put-back fails too, what the row runs is not known: the config of before is reconciled when the file has it again.
  const reconciles = () => events().filter(event => event.event === 'reconcile').length
  const failed = reconciles()
  writeFileSync(join(home, 'fail-reconcile'), 'twice')
  changed.find((row: { id: string }) => row.id === 'schedule').config.schedules[0].at = 'monthly'
  writeFileSync(patchPath, JSON.stringify(changed))
  await waitFor(() => reconciles() === failed + 2, 'the edit and the put-back are both tried')
  writeFileSync(patchPath, good)
  await waitFor(s => s.settings?.reason === undefined, 'the config of before is accepted')
  assert.equal(reconciles(), failed + 3, 'the row is reconciled to the config of before')
  const beforePending = JSON.parse(readFileSync(state, 'utf8'))
  const count = (await everyWork(params => call(socketPath(home), 'work.list', params))).length
  const hold = join(home, 'hold-admission')
  writeFileSync(hold, '')
  writeFileSync(join(home, 'now.json'), JSON.stringify('6000-01-01T00:00:00.000Z'))
  await waitFor(() => {
    const disk = JSON.parse(readFileSync(state, 'utf8'))
    return disk.pending?.firing === beforePending.next && events().some(event => event.key === `schedule/nightly/${beforePending.next}`)
  }, 'Firing is durable and admitted with its receipt held')
  const beforeReload = events().length
  changed.find((row: { id: string }) => row.id === 'schedule').config.schedules[0].at = 'weekly'
  writeFileSync(patchPath, JSON.stringify(changed))
  try {
    await waitFor(() => events().slice(beforeReload).some(event => event.event === 'stop'), 'reload waits for the held admission')
    assert.deepEqual(events().slice(beforeReload).map(event => event.event), ['stop'], 'the row is not reconciled before its pending receipt')
    assert.equal(JSON.parse(readFileSync(state, 'utf8')).next, beforePending.next, 'an unreceived admission does not advance the position')
  } finally {
    rmSync(hold, { force: true })
  }
  const reloaded = await waitFor(s => s.settings?.reason === undefined && JSON.parse(readFileSync(state, 'utf8')).at === 'weekly', 'cadence edit completes after the receipt')
  const saved = JSON.parse(readFileSync(state, 'utf8'))
  const submissions = events().filter(event => event.key === `schedule/nightly/${beforePending.next}`)
  assert.equal(submissions.length, 1, 'reload submits the pending Firing exactly once')
  assert.equal((await everyWork(params => call(socketPath(home), 'work.list', params))).length, count + 1, 'one Work was admitted for the Firing')
  assert.equal(saved.next, beforePending.next + 1, 'the position advances once')
  assert.equal(saved.pending, undefined)
  assert.equal(saved.last.firing, beforePending.next)
  assert.equal(saved.last.work, submissions[0]!.work)
  assert.equal(reloaded.schedules.find(entry => entry.name === 'nightly')!.last!.work, saved.last.work)

  // The number of reports is a setting like the cadence: the next Firing after an edit asks for the new one.
  const asks = join(home, 'projects', 'P', 'schedules', 'numbers')
  mkdirSync(asks)
  writeFileSync(join(asks, 'a.yml'), `title: Scheduled research\ndecides: A course\nevidence: Pages\ngoal: 'FAKE {"mode":"text","text":"A report."}'\n`)
  const lanes: number[] = []
  let asked: string | undefined
  for (const [reports, year] of [[2, 7000], [4, 7001]] as const) {
    const edit = JSON.parse(good)
    edit.find((row: { id: string }) => row.id === 'schedule').config.schedules = [{ name: 'numbers', project: 'P', workflow: 'research', at: 'daily', reports }]
    if (reports === 2) writeFileSync(join(home, 'now.json'), JSON.stringify('6999-01-01T00:00:00.000Z'))
    const before = events().length
    writeFileSync(patchPath, JSON.stringify(edit))
    await waitFor(s => events().slice(before).some(event => event.event === 'reconcile') && s.schedules.length === 1 && s.schedules[0]!.nextAt === `${year}-01-01T00:00:00.000Z`, 'the number is applied live')
    writeFileSync(join(home, 'now.json'), JSON.stringify(`${year}-01-01T00:00:00.000Z`))
    const fired = await waitFor(s => s.schedules[0]?.last !== undefined && s.schedules[0].last.work !== asked && s.schedules[0].last.status !== 'running', 'the Schedule fires with its number')
    asked = fired.schedules[0]!.last!.work
    const ended = await call(socketPath(home), 'work.show', { work: asked })
    assert.equal(ended.status, 'succeeded', ended.reason)
    lanes.push(ended.steps.filter(step => step.id.endsWith('.report')).length)
    assert.equal(fired.pid, child.pid)
  }
  assert.deepEqual(lanes, [2, 4])

  // The stored time of a Schedule added again is long past, but this Host served all the while.
  writeFileSync(patchPath, JSON.stringify(changed))
  const back = await waitFor(s => {
    const last = s.schedules.find(entry => entry.name === 'nightly')?.last
    return last !== undefined && last.work !== saved.last.work
  }, 'the Schedule added again fires')
  assert.equal(back.schedules.find(entry => entry.name === 'nightly')!.trouble, undefined, 'an edit does not begin the time the Host serves')
})


test('stopping the row prevents new Firings while the Host shuts down', { timeout: 300_000 }, async t => {
  const h = harness(t)
  const row = createSchedules({ schedules: [declaration] }, h.io)
  await row.tick()
  await row.stop()
  h.at('03', '06')
  await row.tick()
  assert.equal(h.submitted.length, 0)

  const reading = createSchedules({ schedules: [declaration] }, h.io)
  const read = reading.tick()
  await Promise.all([read, reading.stop()])
  assert.equal(h.submitted.length, 0, 'a stop while the Questions are read admits nothing')
  await createSchedules({ schedules: [declaration] }, h.io).tick()
  assert.equal(h.submitted.length, 1, 'and the due time is kept for the next start')

  const pending = harness(t)
  let resumed = createSchedules({ schedules: [declaration] }, pending.io)
  await resumed.tick()
  pending.answer(() => { throw new ApiError('internal', 'lost receipt') })
  pending.at('03', '06')
  await resumed.tick()
  pending.answer()
  const alreadyStopped = createSchedules({ schedules: [declaration] }, pending.io)
  await alreadyStopped.stop()
  await alreadyStopped.tick()
  assert.equal(pending.submitted.length, 1, 'a stopped row never resumes a pending admission')
  const admit = pending.io.work.submit
  let release!: () => void
  let arrived!: () => void
  const held = new Promise<void>(done => { release = done })
  const entered = new Promise<void>(done => { arrived = done })
  t.after(() => release())
  pending.io.work.submit = async params => {
    const receipt = await admit(params)
    if (params.key === 'schedule/nightly/0') {
      pending.works.get(receipt.work)!.status = 'failed'
      arrived()
      await held
    }
    return receipt
  }
  resumed = createSchedules({ schedules: [declaration] }, pending.io)
  const turn = resumed.tick()
  await entered
  const during = resumed.tick()
  assert.equal(pending.submitted.length, 2, 'a tick while an admission waits sends no second request')
  const stopped = resumed.stop()
  release()
  await Promise.all([turn, during, stopped])
  assert.equal(pending.submitted.length, 2, 'an admission finishing during shutdown starts no retry')
})

test('a calendar command waiting for one Schedule does not delay another Schedule at its time, and a due time that fired does not fire again while its own command waits', async t => {
  const h = harness(t)
  const healthy = join(h.home, 'projects', 'P', 'schedules', 'healthy')
  mkdirSync(healthy)
  writeFileSync(join(healthy, 'a.yml'), 'title: healthy\n')
  let release!: (output: string) => void
  const pending = new Promise<string>(done => { release = done })
  let next = '03'
  let waits = 0
  h.calendar(async at => at === 'stuck' || next === '06' ? (waits++, pending) : `Next elapse: Mon 2026-12-21 ${next}:00:00 UTC`)
  const daily = { ...declaration, name: 'healthy', at: 'daily' }
  const row = createSchedules({ schedules: [{ ...declaration, at: 'stuck' }, daily] }, h.io)
  const turns = [row.tick()]
  await new Promise<void>(done => setImmediate(done))
  h.at('03', '06')
  next = '06'
  turns.push(row.tick())
  try {
    // The Question is read from disk before it is asked.
    for (const end = Date.now() + 10_000; !h.submitted.length && Date.now() < end;) await delay(1)
    assert.equal(h.submitted.length, 1, 'healthy Schedule fires while the other calendar is still waiting')
    assert.equal(h.submitted[0]!.key, 'schedule/healthy/0')
    // The Host ends here, before the next time is known, and the next one reads what is on disk. A running Work would skip the Firing.
    h.works.get('w-1')!.status = 'succeeded'
    const before = waits
    turns.push(createSchedules({ schedules: [daily] }, h.io).tick())
    // It asks for the next time once it has dealt with the due one, which it would fire first.
    for (const end = Date.now() + 10_000; waits === before && h.submitted.length === 1 && Date.now() < end;) await delay(1)
    assert.equal(waits, before + 1, 'the next Host asks for the next time')
    assert.equal(h.submitted.length, 1, 'the due time was taken when it fired')
  } finally {
    release('Next elapse: Mon 2026-12-21 06:00:00 UTC')
    await Promise.all(turns)
  }
})
