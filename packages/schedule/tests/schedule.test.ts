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
import { ApiError, everyWork, type Input, type OperationName, type Params, type Receipt, type Result, type WorkView } from '@system/api'
import { workIdOf } from '@system/work'
import { writeState } from '../../work/tests/fixtures/ghstate.ts'
import { localCalendar } from '../src/calendar.ts'
import { createSchedules, parseCalendar, parseTimes, validateSchedules, type ScheduleService } from '../src/index.ts'

const declaration = { name: 'nightly', project: 'P', workflow: 'research', at: '*-*-* 0/3:00:00', tier: 'standard' }
function site(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), 'system-schedule-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const questions = join(home, 'projects', 'P', 'schedules', 'nightly')
  mkdirSync(questions, { recursive: true })
  for (const name of ['a', 'c']) writeFileSync(join(questions, `${name}.yml`), `title: ${name}\ngoal: ask ${name}\n`)
  return { home, questions, state: join(home, 'schedules', 'nightly.json') }
}

test('settings refuse unknown fields, duplicate names, missing required fields and invalid values with the Schedule named', (t) => {
  const { home } = site(t)
  const io = {
    home,
    work: {
      submit: async (): Promise<Receipt> => {
        throw new Error('not called')
      },
      show: (): WorkView | undefined => undefined,
    },
    now: () => 0,
    calendar: async () => '',
  }
  for (const bad of [
    { ...declaration, budget: 1 },
    ...['name', 'project', 'workflow', 'at'].map((key) => Object.fromEntries(Object.entries(declaration).filter(([field]) => field !== key))),
    ...[{ name: 'Bad' }, { name: 'a'.repeat(41) }, { name: 'a--b' }, { project: '../P' }, { tier: 'other' }, { workflow: 'brainstorm', reports: 3 }].map(
      (patch) => ({ ...declaration, ...patch }),
    ),
  ]) {
    assert.throws(
      () => validateSchedules({ schedules: [bad] }),
      (error: unknown) => error instanceof Error && error.message.startsWith(`Schedule ${bad.name ?? 'at index 1 (unnamed)'}: `),
      JSON.stringify(bad),
    )
    assert.throws(
      () => createSchedules({ schedules: [bad] }, io),
      (error: unknown) => error instanceof Error && error.message.startsWith(`Schedule ${bad.name ?? 'at index 1 (unnamed)'}: `),
      JSON.stringify(bad),
    )
  }
  for (const reports of [0, 2.5, '3'])
    assert.throws(
      () => validateSchedules({ schedules: [{ ...declaration, reports }] }),
      /^Error: Schedule nightly: reports: expected a whole number from 1 to 100/,
    )
  assert.throws(() => createSchedules({ schedules: [declaration, declaration] }, io), /Schedule nightly: .*twice/)
  assert.doesNotThrow(() => validateSchedules({ schedules: [declaration, { ...declaration, name: 'one', reports: 1 }] }))
  for (const round of [66, 'none'])
    assert.deepEqual(validateSchedules({ schedules: [{ ...declaration, round }] }), [declaration], 'a round is passed over, whatever it holds')
})

// Parsing the UTC line avoids interpreting the machine's local abbreviation.
test('calendar output of systemd is read in UTC, including a UTC-only line and both words for a later time, and refuses never and output without a UTC time', () => {
  assert.equal(parseCalendar('    Next elapse: Mon 2026-12-21 11:00:00 CET\n       (in UTC): Mon 2026-12-21 10:00:00 UTC\n'), '2026-12-21T10:00:00.000Z')
  assert.equal(parseCalendar('    Next elapse: Mon 2026-12-21 10:00:00 UTC\n'), '2026-12-21T10:00:00.000Z')
  // From systemd 253 on a later time is named `Iteration #2:`. In UTC no `(in UTC):` line says it again.
  assert.deepEqual(
    parseTimes(
      '    Next elapse: Mon 2026-12-21 10:00:00 UTC\n       From now: 1 day left\n   Iteration #2: Mon 2026-12-21 11:00:00 UTC\n       From now: 1 day left\n',
    ),
    ['2026-12-21T10:00:00.000Z', '2026-12-21T11:00:00.000Z'],
  )
  // A zone that is UTC under the name GMT has no `(in UTC):` line either.
  for (const later of ['Iter. #2:', 'Iteration #2:']) {
    assert.deepEqual(
      parseTimes(
        `    Next elapse: Thu 2026-01-01 09:00:00 GMT\n       From now: 1 day left\n       ${later} Fri 2026-01-02 09:00:00 GMT\n       From now: 2 days left\n`,
      ),
      ['2026-01-01T09:00:00.000Z', '2026-01-02T09:00:00.000Z'],
    )
  }
  // London in winter names its local time GMT too: the `(in UTC):` lines alone count.
  assert.deepEqual(
    parseTimes(
      '    Next elapse: Thu 2026-01-01 09:00:00 GMT\n       (in UTC): Thu 2026-01-01 09:00:00 UTC\n       Iter. #2: Fri 2026-01-02 09:00:00 GMT\n       (in UTC): Fri 2026-01-02 09:00:00 UTC\n',
    ),
    ['2026-01-01T09:00:00.000Z', '2026-01-02T09:00:00.000Z'],
  )
  assert.throws(() => parseCalendar('    Next elapse: never\n'), /never/)
  assert.throws(() => parseCalendar('Failed to parse calendar specification "wrong": Invalid argument\n'), /gave no next UTC time/)
  assert.throws(() => parseCalendar('    Next elapse: Mon 2026-12-21 11:00:00 CET\n'), /UTC/)
})

const utc = (hour: string) => `2026-12-21T${hour}:00:00.000Z`
/** The clock that only goes forward, which the waits are measured with. */
let elapsed = 0
type Harness = ReturnType<typeof harness>
function harness(t: TestContext) {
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
    home: files.home,
    now: () => Date.parse(time),
    calendar: async (at: string, list?: { after: string; count: number }) => {
      lookups.push(at)
      return calendar ? calendar(at, list) : `Next elapse: Mon ${next.slice(0, 10)} ${next.slice(11, 19)} UTC\n`
    },
    work: {
      async submit(params: Params<'work.submit'>): Promise<Receipt> {
        const disk = JSON.parse(readFileSync(join(files.home, 'schedules', `${params.key!.split('/')[1]}.json`), 'utf8'))
        assert.deepEqual(
          disk.pending.request,
          Object.fromEntries(Object.entries(params).filter(([key]) => key !== 'key')),
          'request is durable before admission',
        )
        submitted.push(params)
        answer?.(params)
        const id = `w-${submitted.length}`
        works.set(id, {
          id,
          status: 'running',
          project: 'P',
          workflow: { id: params.workflow, version: 1 },
          task: 'task',
          steps: [],
          integration: { state: 'pending' },
          acceptance: 'unverified',
          events: 1,
          admittedAt: time,
          updatedAt: time,
        })
        byKey.set(workIdOf(params.key!), id)
        return { work: id, status: 'running', key: params.key!, duplicate: false }
      },
      show: (id: string) => works.get(id) ?? works.get(byKey.get(id) ?? ''),
    },
  }
  const at = (now: string, following = now) => {
    elapsed += Math.max(0, Date.parse(utc(now)) - Date.parse(time))
    time = utc(now)
    next = utc(following)
  }
  const advance = (ms: number) => {
    elapsed += ms
    time = new Date(Date.parse(time) + ms).toISOString()
  }
  /** The row as a start of the Host makes it, on the state that is on disk. */
  const rows = (schedules: unknown[] = [declaration]) => createSchedules({ schedules }, io)
  return {
    ...files,
    io,
    submitted,
    works,
    lookups,
    at,
    advance,
    rows,
    saved: () => JSON.parse(readFileSync(files.state, 'utf8')),
    /** Give this Schedule a Question of its own name. */
    ask: (name: string, project = 'P') => {
      const directory = join(files.home, 'projects', project, 'schedules', name)
      mkdirSync(directory, { recursive: true })
      writeFileSync(join(directory, 'a.yml'), `title: ${name}\n`)
    },
    /** A start, and its first turn. */
    begin: async (schedules?: unknown[]) => {
      const row = rows(schedules)
      await row.tick()
      return row
    },
    /** A start that is stopped at once, as in a Host that ends. */
    served: async (schedules: unknown[]) => {
      const row = rows(schedules)
      row.start()
      await row.stop()
      return row
    },
    /** One turn once this Work has ended so. */
    end: async (row: ScheduleService, id: string, status: WorkView['status']) => {
      works.get(id)!.status = status
      await row.tick()
    },
    /** One turn after this time. */
    pass: async (row: ScheduleService, ms: number) => {
      advance(ms)
      await row.tick()
    },
    /** One turn at this hour. */
    turn: async (row: ScheduleService, now: string, following?: string) => {
      at(now, following)
      await row.tick()
    },
    /** Set the clock on the wall, while no time passes. */
    setClock: (to: string) => {
      time = to
    },
    answer: (fn?: typeof answer) => {
      answer = fn
    },
    calendar: (fn: NonNullable<typeof calendar>) => {
      calendar = fn
    },
  }
}

test('a Schedule waits, fires in filename order, skips running Work, wraps, rereads Questions and catches up once after restart', async (t) => {
  const h = harness(t)
  // The settings name a `round`, and no Task that is asked holds one.
  let row = await h.begin([{ ...declaration, round: 66 }])
  assert.deepEqual(row.status(), [{ name: 'nightly', nextAt: utc('03') }])
  assert.equal(h.submitted.length, 0, 'a new Schedule waits for its first time')
  await h.turn(row, '03', '06')
  assert.deepEqual(h.submitted, [{ key: 'schedule/nightly/0', project: 'P', workflow: 'research', tier: 'standard', task: { title: 'a', goal: 'ask a' } }])
  assert.deepEqual(row.status(), [{ name: 'nightly', nextAt: utc('06'), last: { work: 'w-1', status: 'running', retry: false } }])
  await h.turn(row, '06', '09')
  assert.equal(h.submitted.length, 1, 'running Work skips the Firing')
  h.works.get('w-1')!.status = 'succeeded'
  // A new Question inserted after the last one is asked before c.
  writeFileSync(join(h.questions, 'b.yml'), 'title: b\ngoal: new question\n')
  row = h.rows()
  await h.turn(row, '15', '18')
  assert.deepEqual(
    h.submitted.map((p) => [p.key, p.task.title]),
    [
      ['schedule/nightly/0', 'a'],
      ['schedule/nightly/1', 'b'],
    ],
  )
  await row.tick()
  assert.equal(h.submitted.length, 2, 'several missed times produce only one Firing')
  h.works.get('w-2')!.status = 'succeeded'
  await h.turn(row, '18', '21')
  assert.equal(h.submitted[2]!.task.title, 'c')
  h.works.get('w-3')!.status = 'succeeded'
  writeFileSync(join(h.questions, 'a.yml'), 'title: corrected\ngoal: changed\n')
  writeFileSync(join(h.questions, 'ignored.yaml'), '- not a Question\n')
  await h.turn(row, '21', '23')
  assert.equal(h.submitted[3]!.task.title, 'corrected')
  h.works.get('w-4')!.status = 'succeeded'
  const saved = h.saved()
  h.at('23')
  const changed = { ...declaration, at: '*-*-* *:*:45' }
  h.calendar(async (at) => {
    assert.equal(at, changed.at)
    return 'Next elapse: Mon 2026-12-21 23:00:45 UTC'
  })
  for (const at of [declaration.at, undefined]) {
    writeFileSync(h.state, JSON.stringify({ ...saved, at }))
    row = await h.begin([changed])
    assert.equal(h.submitted.length, 4, 'a changed or unknown expression discards the old due time without a Firing')
    assert.equal(row.status()[0]!.nextAt, '2026-12-21T23:00:45.000Z')
    const replanned = h.saved()
    assert.equal(replanned.at, changed.at)
    assert.deepEqual(
      [replanned.next, replanned.lastQuestion, replanned.last],
      [saved.next, saved.lastQuestion, saved.last],
      'a new plan keeps the position and last Work',
    )
  }
  h.works.clear()
  assert.deepEqual(row.status()[0]!.last, { work: 'w-4', status: 'failed', retry: false }, 'a Work the Host no longer holds is not running')
})

test('a Question that holds a round is passed over and named, and has its turn once the line is gone', async (t) => {
  const h = harness(t)
  const path = join(h.questions, 'a.yml')
  writeFileSync(path, 'title: a\nround: 7\n')
  const row = await h.begin()
  const asked = async (now: string, following: string) => {
    await h.turn(row, now, following)
    for (const work of h.works.values()) work.status = 'succeeded'
    return [h.submitted.at(-1)?.key, h.submitted.at(-1)?.task.title, h.saved().lastQuestion, row.status()[0]!.reason]
  }
  const reason = `${path}: holds round, which no Task takes: remove the line`
  assert.deepEqual(await asked('03', '06'), ['schedule/nightly/0', 'c', 'c.yml', reason])
  assert.deepEqual(await asked('06', '09'), ['schedule/nightly/1', 'c', 'c.yml', reason], 'it holds up no other')
  writeFileSync(path, 'title: a\n')
  assert.deepEqual(await asked('09', '12'), ['schedule/nightly/2', 'a', 'a.yml', undefined])
})

test('a refused entry is named with its reason while the other Questions are asked, until a Firing finds it repaired', async (t) => {
  const h = harness(t)
  const path = join(h.questions, 'a.yml')
  rmSync(path)
  mkdirSync(path)
  let row = await h.begin()
  const reason = `${path}: is not a file`
  const fire = async (now: string, following: string) => {
    await h.turn(row, now, following)
    for (const work of h.works.values()) work.status = 'succeeded'
    return [h.submitted.length, h.submitted.at(-1)?.task.title, row.status()[0]!.reason]
  }
  assert.deepEqual(await fire('03', '04'), [1, 'c', reason])
  row = h.rows()
  assert.equal(row.status()[0]!.reason, reason, 'the reason survives a restart')
  h.works.get('w-1')!.status = 'running'
  assert.deepEqual(await fire('04', '06'), [1, 'c', reason], 'a skipped due time keeps the reason')
  // The rotation does not reach these entries at this Firing, and they are named all the same.
  for (let entry = 10; entry < 22; entry++) writeFileSync(join(h.questions, `b${entry}.yml`), 'goal: untitled\n')
  writeFileSync(join(h.questions, 'd.yml'), 'title: d\n')
  const [count, title, many] = await fire('06', '09')
  assert.deepEqual([count, title], [2, 'd'])
  assert.deepEqual(String(many).split('; '), [
    reason,
    ...Array.from({ length: 9 }, (_, index) => `${join(h.questions, `b${index + 10}.yml`)}: has no title that is text`),
    'and 3 more',
  ])
  h.answer(() => {
    throw new ApiError('refused', 'not admitted')
  })
  await h.turn(row, '09', '10')
  assert.equal(row.status()[0]!.reason, `not admitted; ${many}`, 'a refused admission is told beside them')
  h.answer()
  for (let entry = 10; entry < 22; entry++) rmSync(join(h.questions, `b${entry}.yml`))
  rmSync(path, { recursive: true })
  writeFileSync(path, 'title: repaired\n')
  assert.deepEqual(await fire('10', '12'), [4, 'repaired', undefined])
})

test('two consecutive skipped due times report overrun until admission, including across restart', async (t) => {
  const h = harness(t)
  let row = await h.begin()
  await h.turn(row, '03', '06')
  await h.turn(row, '06', '09')
  assert.equal(row.status()[0]!.trouble, undefined, 'one skip is not trouble')
  row = h.rows()
  await h.turn(row, '09', '12')
  const trouble = row.status()[0]!.trouble
  assert.deepEqual(trouble, [{ kind: 'overrun', since: utc('06'), count: 2, work: 'w-1', message: '2 consecutive Firings skipped while Work w-1 runs.' }])
  row = h.rows()
  assert.deepEqual(row.status()[0]!.trouble, trouble, 'restart preserves trouble')
  await h.end(row, 'w-1', 'succeeded')
  assert.deepEqual(row.status()[0]!.trouble, trouble, 'completion alone does not clear overrun')
  await h.turn(row, '12', '15')
  assert.equal(row.status()[0]!.trouble, undefined)
  for (const [now, following] of [
    ['15', '18'],
    ['18', '21'],
    ['21', '23'],
  ] as const)
    await h.turn(row, now, following)
  assert.deepEqual(
    row.status()[0]!.trouble,
    [{ kind: 'overrun', since: utc('15'), count: 3, work: 'w-2', message: '3 consecutive Firings skipped while Work w-2 runs.' }],
    'a third skip leaves one trouble',
  )
})

// Each retry has already ended as `end()` says when its receipt returns.
function retriesEnd(h: Harness, end: () => WorkView['status']) {
  const admit = h.io.work.submit
  h.io.work.submit = async (params) => {
    const receipt = await admit(params)
    if (params.key!.endsWith('/retry')) h.works.get(receipt.work)!.status = end()
    return receipt
  }
}

test('a stored due time reports missed once, survives restart and clears at an on-time Firing; one that waited while the row served is not missed', async (t) => {
  const h = harness(t)
  mkdirSync(join(h.home, 'schedules'))
  // Observation fields are optional in stored state.
  writeFileSync(h.state, JSON.stringify({ next: 0, at: declaration.at, nextAt: utc('03') }))
  h.at('06', '09')
  let row = h.rows()
  assert.equal(row.status()[0]!.reason, undefined, 'state without new fields is readable')
  await row.tick()
  assert.equal(h.submitted.length, 1)
  const trouble = row.status()[0]!.trouble
  assert.deepEqual(trouble, [
    { kind: 'missed', since: utc('03'), work: 'w-1', message: 'Firing due 2026-12-21T03:00:00.000Z was made more than one minute late.' },
  ])
  row = h.rows()
  assert.deepEqual(row.status()[0]!.trouble, trouble)
  await h.end(row, 'w-1', 'failed')
  assert.equal(h.submitted.at(-1)!.key, 'schedule/nightly/0/retry')
  assert.deepEqual(row.status()[0]!.trouble, trouble, 'a retry does not clear it')
  h.works.get('w-2')!.status = 'succeeded'
  h.at('09', '12')
  await h.pass(row, 60_000)
  assert.equal(row.status()[0]!.trouble, undefined, 'exactly one minute late is on time')

  const waited = harness(t)
  retriesEnd(waited, () => 'succeeded')
  row = await waited.begin()
  await waited.turn(row, '03', '06')
  waited.works.get('w-1')!.status = 'failed'
  waited.answer(() => {
    throw new ApiError('internal', 'lost receipt')
  })
  await waited.turn(row, '06', '09')
  waited.answer()
  await waited.pass(row, 120_000)
  assert.equal(waited.submitted.at(-1)!.key, 'schedule/nightly/1', 'the late Firing is made')
  assert.equal(row.status()[0]!.trouble, undefined, 'a Firing that waited behind an uncertain admission is not missed')
})

test('a failed Firing is asked once more immediately with its pinned Task, including failure while down; a failed retry ends there and is counted, also when it ended before its receipt', async (t) => {
  const h = harness(t)
  let row = await h.begin()
  await h.turn(row, '03', '06')
  h.works.get('w-1')!.status = 'failed'
  writeFileSync(join(h.questions, 'a.yml'), 'title: changed\ngoal: later\n')
  // Restart with changed settings too. The retry must keep the failed request.
  row = await h.begin([{ ...declaration, tier: 'economy' }])
  assert.equal(h.submitted.length, 2, 'failure is retried before the next calendar time')
  assert.deepEqual(h.submitted[1], { ...h.submitted[0], key: 'schedule/nightly/0/retry' })
  assert.deepEqual(row.status(), [{ name: 'nightly', nextAt: utc('06'), last: { work: 'w-2', status: 'running', retry: true } }])
  await h.end(row, 'w-2', 'failed')
  row = await h.begin()
  assert.equal(h.submitted.length, 2, 'a retry failure produces no further Work, even after restart')
  assert.deepEqual(row.status()[0]!.trouble, [
    { kind: 'failing', since: utc('03'), count: 1, work: 'w-2', message: '1 consecutive Question failed after its retry.' },
  ])

  h.calendar(async () => {
    throw new Error('calendar unavailable')
  })
  await h.turn(row, '06', '09')
  assert.deepEqual([h.submitted[2]!.key, h.submitted[2]!.task.title], ['schedule/nightly/1', 'c'])
  await h.end(row, 'w-3', 'cancelled')
  assert.deepEqual([h.submitted.length, row.status()[0]!.trouble?.[0]?.work], [3, 'w-2'], 'a cancelled Question is not asked again and is no failure')
  const lookups = h.lookups.length
  await h.end(row, 'w-3', 'failed')
  assert.equal(h.lookups.length, lookups, 'calendar cooldown does not delay a failed Work retry')
  assert.equal(h.submitted[3]!.key, 'schedule/nightly/1/retry', 'failure while serving is retried too')
  assert.equal(row.status()[0]!.trouble![0]!.count, 1, 'a running retry does not add a failure')
  await h.end(row, 'w-4', 'failed')
  assert.deepEqual(row.status()[0]!.trouble, [
    { kind: 'failing', since: utc('03'), count: 2, work: 'w-4', message: '2 consecutive Questions failed after their retries.' },
  ])
  row = h.rows()
  const trouble = row.status()[0]!.trouble
  await row.tick()
  assert.deepEqual(row.status()[0]!.trouble, trouble, 'restart neither loses nor counts the same failure twice')
  h.calendar(async () => 'Next elapse: Mon 2026-12-21 09:00:00 UTC')
  await h.pass(row, 60_000)
  h.at('09', '12')
  h.calendar(async () => 'Next elapse: Mon 2026-12-21 12:00:00 UTC')
  await row.tick()
  await h.end(row, 'w-5', 'succeeded')
  assert.equal(row.status()[0]!.trouble, undefined, 'a successful Question ends the streak')
  await h.turn(row, '12', '15')
  await h.end(row, 'w-6', 'failed')
  assert.equal(row.status()[0]!.trouble, undefined, 'a running retry is not failing trouble')
  await h.end(row, 'w-7', 'succeeded')
  assert.equal(row.status()[0]!.trouble, undefined, 'a successful retry is never failing trouble')

  const early = harness(t)
  let end: WorkView['status'] = 'failed'
  retriesEnd(early, () => end)
  row = await early.begin()
  await early.turn(row, '03', '06')
  early.works.get('w-1')!.status = 'failed'
  await early.turn(row, '06', '09')
  assert.deepEqual(
    early.submitted.map((p) => p.key),
    ['schedule/nightly/0', 'schedule/nightly/0/retry', 'schedule/nightly/1'],
  )
  const failing = [{ kind: 'failing', since: utc('06'), count: 1, work: 'w-2', message: '1 consecutive Question failed after its retry.' }]
  assert.deepEqual(row.status()[0]!.trouble, failing, 'a retry that ended before its receipt returned is counted before the due Firing replaces it')
  row = early.rows()
  assert.deepEqual(row.status()[0]!.trouble, failing, 'also after a restart')
  end = 'succeeded'
  early.works.get('w-3')!.status = 'failed'
  await early.turn(row, '09', '12')
  assert.deepEqual(
    early.submitted.slice(3).map((p) => p.key),
    ['schedule/nightly/1/retry', 'schedule/nightly/2'],
  )
  assert.equal(row.status()[0]!.trouble, undefined, 'the successful retry ends the streak')
  assert.equal(early.rows().status()[0]!.trouble, undefined, 'the streak stays ended after a restart')
})

test('each Schedule keeps its reason, isolates trouble and recovers; a refused admission leaves the Question in place', async (t) => {
  const cases: { name: string; reason: RegExp; break(h: Harness): void; fix(h: Harness): void }[] = [
    {
      name: 'wrong expression',
      reason: /gave no next UTC time/,
      break: (h) => h.calendar(async (at) => (at === declaration.at ? 'Failed to parse calendar specification' : `Next elapse: Mon 2026-12-21 03:00:00 UTC`)),
      fix: (h) => h.calendar(async () => 'Next elapse: Mon 2026-12-21 06:00:00 UTC'),
    },
    {
      name: 'never',
      reason: /never/,
      break: (h) => h.calendar(async (at) => (at === declaration.at ? 'Next elapse: never' : `Next elapse: Mon 2026-12-21 03:00:00 UTC`)),
      fix: (h) => h.calendar(async () => 'Next elapse: Mon 2026-12-21 06:00:00 UTC'),
    },
    {
      name: 'cannot run',
      reason: /ENOENT/,
      break: (h) =>
        h.calendar(async (at) => {
          if (at === declaration.at) throw new Error('systemd-analyze: ENOENT')
          return 'Next elapse: Mon 2026-12-21 03:00:00 UTC'
        }),
      fix: (h) => h.calendar(async () => 'Next elapse: Mon 2026-12-21 06:00:00 UTC'),
    },
    {
      name: 'missing directory',
      reason: /ENOENT.*nightly/,
      break: (h) => rmSync(h.questions, { recursive: true }),
      fix: (h) => {
        mkdirSync(h.questions)
        writeFileSync(join(h.questions, 'a.yml'), 'title: repaired\n')
      },
    },
    {
      name: 'empty directory',
      reason: /empty/,
      break: (h) => {
        for (const file of ['a.yml', 'c.yml']) rmSync(join(h.questions, file))
      },
      fix: (h) => writeFileSync(join(h.questions, 'a.yml'), 'title: repaired\n'),
    },
    {
      name: 'not a map',
      reason: /a.yml.*YAML map/,
      break: (h) => {
        rmSync(join(h.questions, 'c.yml'))
        writeFileSync(join(h.questions, 'a.yml'), '- not a map\n')
      },
      fix: (h) => writeFileSync(join(h.questions, 'a.yml'), 'title: repaired\n'),
    },
    {
      name: 'refused',
      reason: /not admitted/,
      break: (h) =>
        h.answer((p) => {
          if (p.key!.includes('/nightly/')) throw new ApiError('refused', 'not admitted')
        }),
      fix: (h) => {
        h.answer()
        writeFileSync(join(h.questions, 'a.yml'), 'title: repaired\n')
      },
    },
  ]
  for (const scenario of cases)
    await t.test(scenario.name, async (t) => {
      const plans = [declaration, { ...declaration, name: 'healthy', at: 'daily' }]
      const h = harness(t)
      h.ask('healthy')
      scenario.break(h)
      let row = await h.begin(plans)
      const calendarError = ['wrong expression', 'never', 'cannot run'].includes(scenario.name)
      if (calendarError) {
        const inode = statSync(h.state).ino
        for (let second = 1; second < 60; second++) {
          // The wait is a minute also when the clock is set back in it.
          if (second === 30) h.setClock('2026-12-20T22:00:29.000Z')
          await h.pass(row, 1_000)
        }
        assert.equal(h.lookups.filter((at) => at === declaration.at).length, 1, 'calendar trouble rests for a minute')
        assert.equal(statSync(h.state).ino, inode, 'unchanged state is not rewritten')
        await h.pass(row, 1_000)
        assert.equal(h.lookups.filter((at) => at === declaration.at).length, 2, 'calendar lookup resumes at a minute')
        assert.equal(statSync(h.state).ino, inode, 'the same reason does not rewrite state')
        row = await h.begin(plans)
        assert.equal(h.lookups.filter((at) => at === declaration.at).length, 3, 'restart forgets the calendar cooldown')
        assert.equal(statSync(h.state).ino, inode)
      }
      await h.turn(row, '03', '06')
      const [broken, good] = row.status()
      assert.match(broken!.reason!, scenario.reason)
      assert.equal(good!.last!.status, 'running', 'another Schedule fires')
      assert.equal(h.saved().next, 0, 'trouble never advances the position')
      scenario.fix(h)
      await row.tick()
      if (calendarError) {
        assert.match(row.status()[0]!.reason!, scenario.reason, 'repair waits for the cooldown')
        await h.pass(row, 60_000)
        assert.equal(row.status()[0]!.reason, undefined, 'a working calendar clears the reason')
      }
      await h.turn(row, '06', '09')
      assert.equal(row.status()[0]!.reason, undefined)
      assert.equal(h.submitted.at(-1)!.key, 'schedule/nightly/0')
      if (scenario.name === 'refused') assert.equal(h.submitted.at(-1)!.task.title, 'repaired', 'the refused Question is read again')
    })
})

test('an uncertain admission resumes its saved request and key after restart; a refused retry is attempted only once', async (t) => {
  const h = harness(t)
  let row = await h.begin()
  h.answer(() => {
    throw new ApiError('internal', 'lost receipt')
  })
  await h.turn(row, '03', '06')
  assert.match(row.status()[0]!.reason!, /lost receipt/)
  const pending = h.saved().pending
  assert.ok(pending, 'an uncertain admission keeps its pending request')
  assert.equal(pending.firing, 0)
  const inode = statSync(h.state).ino
  for (let second = 1; second < 60; second++) {
    // The wait is a minute also when the clock is set back in it.
    if (second === 30) h.setClock('2026-12-21T01:00:29.000Z')
    await h.pass(row, 1_000)
  }
  assert.equal(h.submitted.length, 1, 'an uncertain admission rests for a minute')
  assert.equal(statSync(h.state).ino, inode, 'waiting does not rewrite state')
  await h.pass(row, 1_000)
  assert.equal(h.submitted.length, 2, 'the pending request is sent again at a minute')
  assert.deepEqual(h.submitted[1], h.submitted[0])
  assert.equal(statSync(h.state).ino, inode, 'the same uncertain receipt does not rewrite state')
  h.setClock('2026-12-21T03:01:00.000Z')
  h.answer()
  writeFileSync(join(h.questions, 'a.yml'), 'title: changed\n')
  row = await h.begin([{ ...declaration, at: 'daily' }])
  assert.deepEqual(h.submitted[2], h.submitted[0], 'restart tries at once and preserves a pending request across a changed expression')
  h.works.get('w-3')!.status = 'failed'
  h.answer(() => {
    throw new ApiError('invalid_params', 'retry refused')
  })
  await row.tick()
  const failing = [{ kind: 'failing', since: '2026-12-21T03:01:00.000Z', count: 1, work: 'w-3', message: '1 consecutive Question failed after its retry.' }]
  assert.deepEqual(row.status()[0]!.trouble, failing, 'the turn that sees the refusal counts it')
  await row.tick()
  row = await h.begin([{ ...declaration, at: 'daily' }])
  assert.equal(h.submitted.length, 4)
  assert.equal(h.submitted[3]!.key, 'schedule/nightly/0/retry')
  assert.match(row.status()[0]!.reason!, /retry refused/)
  assert.deepEqual(row.status()[0]!.trouble, failing)

  const other = harness(t)
  const { submit } = other.io.work
  other.io.work.submit = async (params) => ({ ...(await submit(params)), key: 'schedule/nightly/9' })
  row = await other.begin()
  await other.turn(row, '03', '06')
  assert.match(row.status()[0]!.reason!, /receipt is for schedule\/nightly\/9, expected schedule\/nightly\/0/)
  assert.ok(other.saved().pending, 'a receipt for another key is not taken')

  // A Firing written down with a `round`, which the Workflow does not take.
  const older = harness(t)
  row = await older.begin()
  older.answer(() => {
    throw new ApiError('internal', 'lost receipt')
  })
  await older.turn(row, '03', '06')
  const state = older.saved()
  state.pending.request.task.round = '7'
  writeFileSync(older.state, JSON.stringify(state))
  writeFileSync(join(older.questions, 'a.yml'), 'title: a\nround: 7\n')
  older.answer(({ task }) => {
    if ('round' in task) throw new ApiError('refused', 'round: not a field of this Workflow')
  })
  row = await older.begin()
  assert.match(row.status()[0]!.reason!, /^round: not a field/)
  assert.equal(older.saved().pending, undefined, 'a refused request is not kept')
  await older.turn(row, '06', '09')
  assert.deepEqual(
    older.submitted.map(({ task }) => [task.title, task.round]),
    [
      ['a', undefined],
      ['a', '7'],
      ['c', undefined],
    ],
    'it is sent once, and the next Question fires',
  )

  // The same after the Host stopped between the admission and its receipt: the key keeps its first request.
  const kept = harness(t)
  const admit = kept.io.work.submit
  const requests = new Map<string, string>()
  let lost = true
  kept.io.work.submit = async (params) => {
    const request = JSON.stringify(params)
    if ((requests.get(params.key!) ?? request) !== request) throw new ApiError('refused', 'the key already admitted a Work for a different request')
    requests.set(params.key!, request)
    const receipt = await admit(params)
    if (lost) throw new ApiError('internal', 'lost receipt')
    return receipt
  }
  row = await kept.begin()
  await kept.turn(row, '03', '06')
  lost = false
  const stopped = kept.saved()
  stopped.pending.request.task.round = '7'
  writeFileSync(kept.state, JSON.stringify(stopped))
  row = await kept.begin()
  const [work] = kept.works.keys()
  const { last } = row.status()[0]!
  assert.deepEqual(last, { work: workIdOf('schedule/nightly/0'), status: 'running', retry: false }, 'the Work of a refused Firing is its Work')
  await kept.turn(row, '06', '09')
  assert.equal(kept.submitted.length, 1, 'it is waited for while it runs')
  await kept.end(row, work!, 'succeeded')
  await kept.turn(row, '09', '12')
  assert.deepEqual(
    kept.submitted.map(({ key, task }) => [key, task.title]),
    [
      ['schedule/nightly/0', 'a'],
      ['schedule/nightly/1', 'c'],
    ],
    'the next Firing has the next number',
  )
  // So does a retry, which is followed and not counted as failed.
  lost = true
  await kept.end(row, [...kept.works.keys()].at(-1)!, 'failed')
  const halted = kept.saved()
  assert.equal(halted.pending.retry, true)
  halted.pending.request.task.round = '7'
  writeFileSync(kept.state, JSON.stringify(halted))
  row = await kept.begin()
  const { last: retried, trouble } = row.status()[0]!
  assert.deepEqual([retried, trouble], [{ work: workIdOf('schedule/nightly/1/retry'), status: 'running', retry: true }, undefined])

  // After a restore the number can be that of a Work which another request made: the Question was never asked, and stays the next.
  const restored = harness(t)
  row = await restored.begin()
  const id = workIdOf('schedule/nightly/0')
  restored.works.set(id, { ...kept.works.get(work!)!, id })
  restored.answer(() => {
    throw new ApiError('refused', 'already admitted for a different request')
  })
  for (const [now, following] of [
    ['03', '06'],
    ['06', '09'],
  ] as const) {
    await restored.turn(row, now, following)
    const { next, lastQuestion, pending: left } = restored.saved()
    assert.deepEqual([next, lastQuestion, left, row.status()[0]!.reason], [0, undefined, undefined, 'already admitted for a different request'], now)
  }
  restored.answer()
  await restored.turn(row, '09', '12')
  assert.deepEqual(
    restored.submitted.map(({ key, task }) => [key, task.title]),
    Array(3).fill(['schedule/nightly/0', 'a']),
    'it is asked until the Host takes it',
  )
})

test('a Schedule moved to another Project sends nothing more to the old one, and keeps a Work it already admitted', async (t) => {
  const moved = { ...declaration, project: 'Q' }
  const uncertain = async () => {
    const h = harness(t)
    h.ask('nightly', 'Q')
    const row = await h.begin()
    h.answer(() => {
      throw new ApiError('internal', 'lost receipt')
    })
    await h.turn(row, '03', '06')
    h.answer()
    assert.deepEqual(
      h.submitted.map((p) => p.project),
      ['P'],
    )
    return h
  }

  const never = await uncertain()
  let row = await never.begin([moved])
  assert.deepEqual(
    never.submitted.map((p) => p.project),
    ['P'],
    'a request that was never admitted is dropped',
  )
  assert.match(row.status()[0]!.reason!, /now Q.*request for P/)
  await never.turn(row, '06', '09')
  assert.deepEqual(
    never.submitted.slice(1).map((p) => [p.project, p.key]),
    [['Q', 'schedule/nightly/0']],
    'the next Firing asks in the new Project',
  )

  const admitted = await uncertain()
  const work = workIdOf('schedule/nightly/0')
  admitted.works.set(work, { ...never.works.get('w-2')!, id: work })
  row = await admitted.begin([moved])
  assert.equal(admitted.submitted.length, 1)
  assert.deepEqual(row.status()[0]!.last, { work, status: 'running', retry: false })
  await admitted.end(row, work, 'failed')
  assert.equal(admitted.submitted.length, 1, 'its failure is not retried in the old Project')
  await admitted.turn(row, '06', '09')
  assert.deepEqual(
    admitted.submitted.slice(1).map((p) => [p.project, p.key]),
    [['Q', 'schedule/nightly/1']],
  )

  const retried = await uncertain()
  row = await retried.begin()
  const first = row.status()[0]!.last!.work
  retried.works.get(first)!.status = 'failed'
  retried.answer(() => {
    throw new ApiError('internal', 'lost receipt')
  })
  await row.tick()
  assert.equal(retried.submitted.at(-1)!.key, 'schedule/nightly/0/retry')
  retried.answer()
  row = await retried.begin([moved])
  await row.tick()
  assert.equal(retried.submitted.length, 3, 'an uncertain retry is dropped too')
  assert.equal(row.status()[0]!.trouble, undefined, 'a retry dropped because the operator moved the Schedule is not failing trouble')
})

/** A calendar whose expression is its period in minutes, answering as systemd does: whole seconds, strictly after the time asked. */
function periodic(h: Harness): Harness {
  h.calendar(async (at, list) => {
    const step = Number(at) * 60_000
    if (!Number.isFinite(step)) throw new Error(`Failed to parse calendar specification '${at}'`)
    const after = list ? Date.parse(list.after) : h.io.now()
    return Array.from({ length: list?.count ?? 1 }, (_, i) => {
      const time = new Date((Math.floor(after / step) + 1 + i) * step).toISOString()
      return `${i ? `Iter. #${i + 1}` : 'Next elapse'}: Mon ${time.slice(0, 10)} ${time.slice(11, 19)} UTC\n`
    }).join('')
  })
  return h
}
const day = { since: utc('00'), until: '2026-12-22T00:00:00.000Z' }
const threeHourly = { ...declaration, at: '180' }
/** What the record says of the day: each gap, and the due times that have neither a Work nor a gap. */
async function told(row: ScheduleService) {
  const [entry] = await row.history(day)
  assert.deepEqual([entry!.unknown, entry!.unreported], [undefined, 0])
  return entry!.gaps.map((gap) => [gap.kind, gap.since, gap.until])
}

test('each due time missed while the Host was down or skipped behind a running Work is recorded with its reason, and one with neither a Work nor a record is unreported', async (t) => {
  const h = periodic(harness(t))
  let row = await h.begin([threeHourly])
  await h.turn(row, '03')
  h.works.get('w-1')!.status = 'succeeded'
  // The Host is down from 03 to 10: 06 is asked late and 09 is not asked.
  h.at('10')
  row = await h.begin([threeHourly])
  for (const hour of ['12', '15']) await h.turn(row, hour)
  h.works.get('w-2')!.status = 'succeeded'
  await h.turn(row, '18')
  assert.equal(row.status()[0]!.trouble, undefined, 'a good Firing clears the trouble')
  h.at('21')
  const early = (await row.history(day))[0]!
  assert.deepEqual([early.due, early.unreported], [6, 0], 'a due time that is not settled yet is not counted')
  await row.tick()
  row = h.rows([threeHourly])
  const expected = [
    { kind: 'missed', since: utc('06'), until: utc('10') },
    { kind: 'overrun', since: utc('12'), until: utc('15'), count: 2, work: 'w-2' },
    { kind: 'overrun', since: utc('21'), until: utc('21'), count: 1, work: 'w-3' },
  ]
  const [entry] = await row.history(day)
  assert.deepEqual(
    entry?.gaps.map(({ message, ...gap }) => gap),
    expected,
    'the record survives a good Firing and a restart',
  )
  assert.ok(entry!.gaps.every((gap) => gap.message))
  assert.deepEqual([entry!.name, entry!.due, entry!.unreported, entry!.unknown], ['nightly', 7, 0, undefined])
  assert.deepEqual(
    (await row.history({ since: utc('11'), until: utc('14') }))[0]!.gaps.map((gap) => gap.kind),
    ['overrun'],
    'only the records of the period are shown',
  )
  assert.deepEqual((await row.history({ since: utc('11'), until: utc('12') }))[0]!.due, 0, 'the end of the period is not in it')

  const saved = h.saved()
  writeFileSync(h.state, JSON.stringify({ ...saved, gaps: saved.gaps.filter((gap: { work?: string }) => gap.work !== 'w-2') }))
  row = h.rows([threeHourly])
  const [lost] = await row.history(day)
  assert.deepEqual([lost!.due, lost!.unreported, lost!.unreportedAt], [7, 2, [utc('12'), utc('15')]])
  assert.deepEqual(
    (await row.history({ since: utc('11'), until: utc('17') }))[0]!.unreportedAt,
    [utc('12'), utc('15')],
    'a Work of the first due time after the period does not stand for the last one in it',
  )
  const [start] = await row.history({ since: utc('03'), until: utc('12') })
  assert.deepEqual([start!.due, start!.unreported], [3, 0], 'a due time at the start of the period is in it, and one with a Work or a record is not unreported')
})

test('a due time that fired nothing for another reason is recorded too', async (t) => {
  const started = async () => {
    const h = periodic(harness(t))
    const row = await h.begin([threeHourly])
    h.at('03')
    return { h, row }
  }
  /** The row looks at the time while it waits, as it does every second. */
  const serve = async ({ h, row }: Awaited<ReturnType<typeof started>>, minutes: number) => {
    for (let half = 0; half < minutes * 2; half++) await h.pass(row, 30_000)
  }
  // Its only file is refused, so there is no other Question to ask.
  const question = await started()
  rmSync(join(question.h.questions, 'c.yml'))
  writeFileSync(join(question.h.questions, 'a.yml'), '- not a map\n')
  await question.row.tick()
  await question.row.tick()
  assert.deepEqual(await told(question.row), [['refused', utc('03'), utc('03')]])
  assert.match((await question.row.history(day))[0]!.gaps[0]!.message, /YAML map/)

  // A fault of the parser is told by kind and place: its own message quotes the file.
  const warned: string[] = []
  const warn = ({ message }: Error) => {
    warned.push(message)
  }
  process.on('warning', warn)
  t.after(() => {
    process.off('warning', warn)
  })
  for (const [contents, fault] of [
    ['contact: "ann@example.com" x\n', 'UNEXPECTED_TOKEN at line 1, column 28'],
    ['title: a\nto: *ann@example.com\n', 'ReferenceError at line 2, column 5'],
    ['? [ann@example.com]\n: 1\nto: *nobody\n', 'ReferenceError at line 3, column 5'],
  ] as const) {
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
  refused.h.answer(() => {
    throw new ApiError('refused', 'not admitted')
  })
  await refused.row.tick()
  assert.deepEqual(await told(refused.row), [['refused', utc('03'), utc('03')]])

  const uncertain = await started()
  uncertain.h.answer(() => {
    throw new ApiError('internal', 'lost receipt')
  })
  await uncertain.row.tick()
  await serve(uncertain, 1)
  assert.deepEqual(await told(uncertain.row), [['uncertain', utc('03'), utc('03')]], 'each wait for a receipt is recorded once')
  await serve(uncertain, 239)
  assert.match((await uncertain.row.history(day))[0]!.unknown!, /2026-12-21T06:00:00.000Z/, 'a due time that still waits is neither counted nor left out')
  uncertain.h.answer()
  await serve(uncertain, 1)
  assert.deepEqual((await told(uncertain.row)).slice(1), [
    ['overrun', utc('06'), utc('06')],
    ['delayed', utc('06'), '2026-12-21T07:01:00.000Z'],
  ])

  const calendar = await started()
  const broken = async () => {
    throw new Error('cannot run')
  }
  calendar.h.calendar(broken)
  await calendar.row.tick()
  periodic(calendar.h)
  assert.equal((await calendar.row.history(day))[0]!.due, 1, 'the due time that fired is settled while the next one is not known')
  calendar.h.calendar(broken)
  await serve(calendar, 239)
  periodic(calendar.h)
  await serve(calendar, 1)
  assert.deepEqual(await told(calendar.row), [['calendar', utc('03'), utc('07')]])

  // The machine sleeps, or its clock is set forward: nothing runs from 03 to 07, and then the admission takes until 10.
  const asleep = await started()
  asleep.h.at('07')
  asleep.h.answer(() => asleep.h.at('10'))
  await asleep.row.tick()
  assert.deepEqual(await told(asleep.row), [
    ['idle', utc('03'), utc('07')],
    ['delayed', utc('07'), utc('10')],
  ])
  assert.match((await asleep.row.history(day))[0]!.gaps[0]!.message, /no turn of the Schedule ran/)

  const waiting = await started()
  waiting.h.answer(() => {
    throw new ApiError('internal', 'lost receipt')
  })
  await waiting.row.tick()
  waiting.h.answer()
  await waiting.h.turn(waiting.row, '07')
  assert.deepEqual((await told(waiting.row)).at(-1), ['idle', utc('06'), utc('07')], 'a request that waits is no running turn')

  const down = await started()
  down.h.at('07')
  down.h.answer(() => down.h.at('10'))
  await down.h.begin([threeHourly])
  assert.deepEqual(
    await told(down.h.rows([threeHourly])),
    [
      ['missed', utc('03'), utc('07')],
      ['delayed', utc('07'), utc('10')],
    ],
    'what passed after the start was not missed',
  )
})

test('a new Schedule, a changed cadence and a removed Schedule give no false count, also when they change while the Host is down', async (t) => {
  const h = periodic(harness(t))
  const told = async (row: ScheduleService, name = 'nightly') => {
    const entry = (await row.history(day)).find((entry) => entry.name === name)!
    return [entry.unknown, entry.due, entry.unreported, entry.gaps.map((gap) => gap.kind)]
  }
  h.at('03')
  h.advance(-100)
  let row = h.rows([threeHourly])
  await h.pass(row, 200)
  assert.deepEqual(await told(row), [undefined, 0, 0, []], 'a time that passed before systemd was first asked is not a due time of a new Schedule')
  await h.turn(row, '06')
  h.works.get('w-1')!.status = 'succeeded'
  assert.deepEqual(await told(row), [undefined, 1, 0, []], 'the due times before a Schedule existed do not count')
  h.at('07')
  const hourly = { ...declaration, at: '60' }
  row = await h.begin([hourly])
  await h.turn(row, '08')
  h.works.get('w-2')!.status = 'succeeded'
  assert.deepEqual(await told(row), [undefined, 2, 0, []], 'each due time counts under the cadence of its time')
  const first = h.works.get('w-1')!
  h.works.delete('w-1')
  assert.deepEqual(await told(row), [undefined, 2, 1, []], 'a Work of the next cadence does not stand for the last due time of this one')
  h.works.set('w-1', first)
  // Down from 08 to 11, and the cadence is another one at the start.
  h.at('11')
  row = await h.begin([threeHourly])
  assert.deepEqual(await told(row), [undefined, 4, 0, ['dropped']], 'due times of the earlier cadence that were never asked are recorded')
  h.at('13')
  row = h.rows([])
  assert.match((await row.history(day))[0]!.unknown!, /not in the settings/, 'nothing is counted while its removal is not recorded')
  row.start()
  await row.stop()
  const removed = await told(row)
  assert.deepEqual(removed, [undefined, 5, 0, ['dropped', 'dropped']], 'a removed Schedule is still in the report, up to its removal')
  h.at('20')
  assert.deepEqual(await told(h.rows([])), removed)

  // Added again with the same expression, its stored time 15 still fires once, whatever becomes of that Firing.
  const file = readFileSync(h.state, 'utf8')
  const added: { name: string; status: WorkView['status']; answer?: () => void; submits: number; gaps: string[] }[] = [
    {
      name: 'refused',
      status: 'succeeded',
      answer: () => {
        throw new ApiError('refused', 'not admitted')
      },
      submits: 1,
      gaps: [],
    },
    {
      name: 'uncertain',
      status: 'succeeded',
      answer: () => {
        throw new ApiError('internal', 'lost receipt')
      },
      submits: 1,
      gaps: [],
    },
    { name: 'skipped', status: 'running', submits: 0, gaps: [] },
    { name: 'admitted', status: 'succeeded', submits: 1, gaps: ['overrun'] },
  ]
  const last = h.works.get(JSON.parse(file).last.work)!
  for (const { name, status, answer, submits, gaps } of added) {
    writeFileSync(h.state, file)
    h.at('20')
    last.status = status
    h.answer(answer)
    const before = h.submitted.length
    row = await h.begin([threeHourly])
    assert.equal(h.submitted.length - before, submits, name)
    assert.equal(row.status()[0]!.nextAt, utc('21'), name)
    assert.deepEqual(await told(row), removed, `${name}: the time without the Schedule is in no gap and no count`)
    if (name !== 'admitted') continue
    assert.equal(row.status()[0]!.trouble![0]!.kind, 'missed')
    await h.turn(row, '21')
    assert.deepEqual(await told(row), [undefined, 6, 0, ['dropped', 'dropped', ...gaps]], 'a Schedule added again counts from then')
  }

  for (const change of ['removed', 'corrected'])
    await t.test(`mistyped, then ${change}`, async (t) => {
      const h = periodic(harness(t))
      await h.begin([threeHourly])
      h.at('03')
      await h.begin([threeHourly])
      h.at('05')
      await h.begin([{ ...declaration, at: 'x' }])
      h.advance(60_000)
      const row = await h.served(change === 'removed' ? [] : [threeHourly])
      const [entry] = await row.history(day)
      assert.deepEqual([entry!.unknown, entry!.due, entry!.unreported], [undefined, 1, 0], 'an expression without a time had no due times')
      assert.deepEqual(
        entry!.gaps.map((gap) => [gap.kind, gap.since, gap.until]),
        [['dropped', utc('05'), '2026-12-21T05:01:00.000Z']],
      )
    })

  // The due time 03 fired, and the calendar fails: the next time is not known when the cadence ends.
  for (const fired of ['admitted', 'retried', 'without a receipt'])
    for (const change of ['removed', 'cadence changed'])
      await t.test(`${fired}, then ${change} before the next time is known`, async (t) => {
        const h = periodic(harness(t))
        const row = await h.begin([threeHourly])
        h.at('03')
        h.calendar(async () => {
          throw new Error('cannot run')
        })
        if (fired === 'without a receipt')
          h.answer(() => {
            throw new ApiError('internal', 'lost receipt')
          })
        await row.tick()
        if (fired === 'retried') {
          h.works.get('w-1')!.status = 'failed'
          await h.pass(row, 1_000)
          assert.equal(h.submitted.at(-1)!.key, 'schedule/nightly/0/retry')
        }
        h.at('05')
        periodic(h)
        const after = await h.served(change === 'removed' ? [] : [{ ...declaration, at: '360' }])
        const [entry] = await after.history(day)
        assert.deepEqual(
          entry!.gaps.filter((gap) => gap.kind === 'dropped').map((gap) => [gap.since, gap.until]),
          [['2026-12-21T03:00:00.001Z', utc('05')]],
        )
        assert.deepEqual([entry!.unknown, entry!.unreported], [undefined, 0])
      })

  await t.test('a retry admitted past a due time that is not handled yet leaves that time dropped', async (t) => {
    const h = periodic(harness(t))
    const row = await h.begin([threeHourly])
    await h.turn(row, '03')
    h.works.get('w-1')!.status = 'failed'
    h.at('06')
    let stopped: Promise<void> | undefined
    h.answer(() => {
      stopped = row.stop()
    })
    await row.tick()
    await stopped
    assert.equal(h.submitted.at(-1)!.key, 'schedule/nightly/0/retry')
    h.at('07')
    const after = await h.served([])
    assert.deepEqual(
      (await after.history(day))[0]!.gaps.map((gap) => [gap.kind, gap.since, gap.until]),
      [['dropped', utc('06'), utc('07')]],
    )
  })

  for (const change of ['removed', 'cadence changed'])
    await t.test(change, async (t) => {
      const h = periodic(harness(t))
      let row = await h.begin([threeHourly])
      for (const hour of ['03', '06']) await h.turn(row, hour)
      h.at('07')
      const schedules = change === 'removed' ? [] : [{ ...declaration, at: '360' }]
      row = h.rows(schedules)
      if (change === 'removed') {
        row.start()
        h.at('10')
        row = h.rows([threeHourly])
      }
      await row.tick()
      await h.turn(row, '12')
      const [entry] = await row.history(day)
      assert.deepEqual(
        entry!.gaps.map(({ kind, since, until, count, work }) => ({ kind, since, until, count, work })),
        [
          { kind: 'overrun', since: utc('06'), until: utc('06'), count: 1, work: 'w-1' },
          { kind: 'overrun', since: utc('12'), until: utc('12'), count: 1, work: 'w-1' },
        ],
        'skips behind the same Work stay separate across cadences',
      )
      assert.deepEqual((await row.history({ since: utc('08'), until: utc('10') }))[0]!.gaps, [], 'no gap covers time without that cadence')
    })
})

test('the due times are unknown with the reason, never 0, where the state, its start or the calendar cannot be read; a state that cannot be read fires nothing and stays as it is', async (t) => {
  const unknown = async (row: ScheduleService, reason: RegExp, period: { since?: string; until?: string } = day) => {
    const [entry] = await row.history(period)
    assert.match(entry!.unknown!, reason)
    assert.deepEqual([entry!.due, entry!.unreported], [undefined, undefined])
  }
  const h = periodic(harness(t))
  let row = await h.begin([threeHourly])
  await h.turn(row, '03')
  h.works.get('w-1')!.status = 'succeeded'
  h.calendar(async () => {
    throw new Error('systemd-analyze cannot run')
  })
  await unknown(row, /cannot run/)
  h.calendar(async () => 'something else')
  await unknown(row, /no next UTC time/)
  periodic(h)
  h.at('05')
  assert.equal((await row.history(day))[0]!.unreported, 0)

  // A file without the fields of the record is read without an error.
  const { next, at, nextAt, lastQuestion, last } = h.saved()
  writeFileSync(h.state, JSON.stringify({ next, at, nextAt, lastQuestion, last, settledFiring: 0, later: { field: null } }))
  row = await h.begin([threeHourly])
  assert.equal(row.status()[0]!.reason, undefined)
  assert.deepEqual(h.saved().later, { field: null }, 'an unknown field is no fault and is kept')
  await unknown(row, /recorded only since 2026-12-21T05/)
  h.at('06')
  row = await h.begin([threeHourly])
  const after = { since: '2026-12-21T05:30:00.000Z', until: day.until }
  assert.deepEqual(
    (await row.history(after)).map((entry) => [entry.due, entry.unreported]),
    [[1, 0]],
    'the start of the record survives a restart',
  )
  h.works.get('w-2')!.status = 'succeeded'

  // The first form of a kept request has no retry, and a project only where its declaration named one.
  for (const project of ['P', undefined]) {
    const old = periodic(harness(t))
    mkdirSync(join(old.home, 'schedules'))
    writeFileSync(
      old.state,
      JSON.stringify({ next: 0, pending: { firing: 0, file: '/tasks/a.yml', request: { workflow: 'research', project, task: { title: 'kept' } } } }),
    )
    const row = await old.begin([threeHourly])
    assert.deepEqual(
      old.submitted.map((params) => [params.key, params.task.title]),
      project ? [['schedule/nightly/0', 'kept']] : [],
    )
    assert.deepEqual(row.status()[0]!.last, project ? { work: 'w-1', status: 'running', retry: false } : undefined)
    assert.match(row.status()[0]!.reason ?? 'none', project ? /^none$/ : /dropped: it was never admitted/)
    if (project) old.works.get('w-1')!.status = 'succeeded'
    old.at('03')
    await old.begin([threeHourly])
    assert.equal(old.submitted.at(-1)?.key, `schedule/nightly/${project ? 1 : 0}`, 'the Schedule goes on, also after a restart')
  }

  // The fields of the record are there, but the others were changed without them: the time was moved on, or taken and none stored.
  const saved = h.saved()
  for (const nextAt of [utc('15'), undefined]) {
    h.at('14')
    for (const schedules of [[threeHourly], []]) {
      writeFileSync(h.state, JSON.stringify({ ...saved, nextAt }))
      row = await h.served(schedules)
      await unknown(row, /recorded only since 2026-12-21T14/, after)
      assert.deepEqual((await row.history(after))[0]!.gaps, [], 'no reason is made up for that time')
    }
  }

  rmSync(h.state)
  await unknown(h.rows([threeHourly]), /recorded only since/)
  // The state file holds the text of a Question, so neither its parser's message nor a value is repeated.
  const shape = 'state is not one this Schedule wrote'
  // The seal of this one fits its `{"next":0}`, so it is read as a record this release wrote.
  const sealed = JSON.stringify({ next: 0, cadences: {}, dueFrom: '2025-12-29T15:36:17.000Z', seal: createHash('sha256').update('{"next":0}').digest('hex') })
  for (const [contents, fault] of [
    ['{"next": ann@example.com}', 'SyntaxError'],
    ['{"next": "ann@example.com', 'SyntaxError at line 1, column 26'],
    ['{}', shape],
    ['null', shape],
    ['{"next":1,"last":null}', `${shape}: last has a wrong shape`],
    [sealed, `${shape}: cadences has a wrong shape`],
  ] as const) {
    writeFileSync(h.state, contents)
    for (const schedules of [[threeHourly], []]) {
      h.at('14')
      const row = h.rows(schedules)
      const before = h.submitted.length
      row.start()
      await row.tick()
      await h.turn(row, '15')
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
    at: [1],
    nextAt: [1, 'soon'],
    dueFrom: ['soon', null],
    recordedSince: [false, 'soon'],
    seal: [1],
    lastQuestion: [[]],
    reason: [{}],
    refusedFiles: [1],
    settledFiring: ['0', -1],
    reasons: [[], { firing: 1 }, { calendar: 1 }],
    skipped: [null, { count: 1 }, { since: utc('00'), count: '1' }],
    cadences: [[null], [{ ...cadence, at: 1 }], [{ ...cadence, since: 'soon' }], [{ ...cadence, until: 1 }]],
    gaps: [
      {},
      [null],
      ...[{ kind: 1 }, { since: 'soon' }, { until: undefined }, { count: '1' }, { work: 1 }, { detail: 1 }].map((patch) => [{ ...gap, ...patch }]),
    ],
    trouble: [{}, ...[{ kind: 1 }, { since: 'soon' }, { message: undefined }, { count: '1' }, { work: 1 }].map((patch) => [{ ...trouble, ...patch }])],
    lookup: [1, ...[{ at: 'soon' }, { zone: 1 }, { nextAt: undefined }].map((patch) => ({ at: utc('00'), zone: 'UTC', nextAt: utc('03'), ...patch }))],
    pending: [
      1,
      ...[{ firing: '0' }, { file: 1 }, { request: null }, { request: { project: 1 } }, { retry: 'no' }, { due: 'soon' }, { missedAt: 'soon' }].map(
        (patch) => ({ ...pending, ...patch }),
      ),
    ],
    last: [{ ...pending }, { ...admitted, retryAsked: 'no' }],
  }
  for (const [field, values] of Object.entries(wrong))
    for (const value of values) {
      const contents = JSON.stringify({ next: 0, [field]: value })
      writeFileSync(h.state, contents)
      assert.equal(h.rows([threeHourly]).status()[0]!.reason, `${h.state}: ${shape}: ${field} has a wrong shape`, contents)
    }

  // Beside a file of a wrong shape another Schedule still fires at its due time.
  const beside = periodic(harness(t))
  beside.ask('other')
  mkdirSync(join(beside.home, 'schedules'))
  for (const [firing, contents] of ['{"next":1,"last":null}', sealed].entries()) {
    writeFileSync(beside.state, contents)
    rmSync(join(beside.home, 'schedules', 'other.json'), { force: true })
    beside.at('00')
    const two = await beside.begin([threeHourly, { ...threeHourly, name: 'other' }])
    beside.at('03')
    for (const work of beside.works.values()) work.status = 'succeeded'
    const before = beside.submitted.length
    await two.tick()
    assert.deepEqual(
      beside.submitted.slice(before).map((params) => params.key),
      [`schedule/other/${firing}`],
      contents,
    )
    assert.equal(two.status()[0]!.reason!.startsWith(`${beside.state}: ${shape}`), true)
    assert.equal(readFileSync(beside.state, 'utf8'), contents)
  }
  rmSync(join(h.home, 'schedules'), { recursive: true })
  writeFileSync(join(h.home, 'schedules'), '')
  await unknown(h.rows([]), /ENOTDIR.*schedules/)

  for (const record of ['missing', 'seal does not fit'])
    await t.test(record, async (t) => {
      const h = periodic(harness(t))
      await h.begin([threeHourly])
      h.at('01')
      h.rows([]).start()
      const saved = h.saved()
      writeFileSync(h.state, JSON.stringify(record === 'missing' ? { next: 0, at: '180' } : { ...saved, next: 1 }))
      // Refuse the atomic write even when the tests run as a user who can write the directory.
      mkdirSync(`${h.state}.${process.pid}.tmp`)
      h.at('05')
      const row = h.rows([])
      row.start()
      await unknown(row, /record|seal/)
      await unknown(h.rows([]), /record|seal/)
    })
})

test('after a clock that ran months ahead is corrected, also while the Host is down, the next Firing comes at the next time of the calendar', async (t) => {
  for (const restart of [false, true]) {
    const order = restart ? 'corrected while the Host is down' : 'corrected while the Host serves'
    const h = periodic(harness(t))
    h.setClock('2027-03-21T01:00:00.000Z')
    let row = await h.begin([threeHourly])
    assert.equal(row.status()[0]!.nextAt, '2027-03-21T03:00:00.000Z')
    h.setClock(utc('01'))
    if (restart) row = h.rows([threeHourly])
    await row.tick()
    assert.equal(row.status()[0]!.nextAt, utc('03'), order)
    assert.equal(h.submitted.length, 0, `nothing fires at the correction: ${order}`)
    await h.turn(row, '03')
    assert.deepEqual(
      h.submitted.map((params) => params.key),
      ['schedule/nightly/0'],
      order,
    )
    h.works.get('w-1')!.status = 'succeeded'
    assert.deepEqual(
      (await row.history(day)).map(({ due, unreported, gaps }) => [due, unreported, gaps]),
      [[1, 0, []]],
      `the record begins at the corrected time: ${order}`,
    )

    // A small step back over the due time that fired does not bring it again.
    h.setClock('2026-12-21T02:59:59.000Z')
    await row.tick()
    assert.equal(row.status()[0]!.nextAt, utc('06'), `a small step back: ${order}`)

    // A release that does not know `lookup` keeps it and moves `nextAt` on: the lookup then says nothing of that time.
    const { cadences, gaps, recordedSince, dueFrom: _, seal: __, ...rest } = h.saved()
    const moved = { ...rest, nextAt: utc('09') }
    const seal = createHash('sha256').update(JSON.stringify(moved)).digest('hex')
    writeFileSync(h.state, JSON.stringify({ ...moved, cadences, gaps, recordedSince, dueFrom: utc('09'), seal }))
    h.setClock(utc('01'))
    row = await h.begin([threeHourly])
    assert.equal(row.status()[0]!.nextAt, utc('09'), `a time of another release: ${order}`)
  }
})

test('a due time that was never handled is asked however the clock was set, and one that fired can come again', async (t) => {
  const yesterday = '2026-12-20T22:00:00.000Z'
  // Every three hours. Each step is what the clock reads at a turn, and `asked` what it read at each Work. The lookup of
  // the first step can fail, and the clock can be set again during it.
  for (const { declared, steps, asked, fails = false, during, from } of [
    // Ahead and corrected: served over the due time, or down until after the wrong time, also when that clock fired.
    { declared: '2026-12-21T03:01:30.000Z', steps: [utc('02'), utc('03'), utc('06')], asked: [utc('03'), utc('06')] },
    { declared: '2026-12-22T01:00:00.000Z', steps: [utc('01'), '2026-12-22T02:00:00.000Z'], asked: ['2026-12-22T02:00:00.000Z'] },
    {
      declared: '2026-12-22T01:00:00.000Z',
      steps: ['2026-12-22T03:00:00.000Z', utc('02'), '2026-12-22T04:00:00.000Z'],
      asked: ['2026-12-22T03:00:00.000Z', '2026-12-22T04:00:00.000Z'],
    },
    // Behind after 03 fired: until 03 comes again, or right again before 06 or after it.
    { declared: utc('01'), steps: [utc('03'), utc('02'), utc('03'), utc('06')], asked: [utc('03'), utc('03'), utc('06')] },
    { declared: utc('01'), steps: [utc('03'), utc('02'), utc('04'), utc('06')], asked: [utc('03'), utc('04'), utc('06')] },
    { declared: utc('01'), steps: [utc('03'), utc('02'), utc('07'), utc('09')], asked: [utc('03'), utc('07'), utc('09')] },
    // Behind before 03 fired, and right again after it. The calendar of a corrected clock fails over 03.
    { declared: utc('01'), steps: [yesterday, utc('04'), utc('06')], asked: [utc('04'), utc('06')], from: utc('03'), fails: true },
    { declared: utc('01'), steps: [yesterday, utc('04'), utc('06')], asked: [utc('04'), utc('06')], from: utc('03'), fails: true, during: utc('04') },
    { declared: utc('01'), steps: [yesterday, utc('04'), utc('06')], asked: [utc('04'), utc('06')], during: utc('04') },
    { declared: '2026-12-22T01:00:00.000Z', steps: [utc('01'), utc('04'), utc('06')], asked: [utc('04'), utc('06')], fails: true },
  ] as { declared: string; steps: string[]; asked: string[]; fails?: boolean; during?: string; from?: string }[])
    for (const restart of [false, true]) {
      const h = periodic(harness(t))
      h.setClock(declared)
      let row = await h.begin([threeHourly])
      const ask = h.io.calendar
      if (fails || during !== undefined)
        h.io.calendar = async (at, list) => {
          h.io.calendar = ask
          const answer = await ask(at, list)
          if (during !== undefined) h.setClock(during)
          if (fails) throw new Error('cannot run')
          return answer
        }
      for (const step of steps) {
        h.setClock(step)
        // The wait after a failed lookup is over.
        elapsed += 60_000
        if (restart) row = h.rows([threeHourly])
        await row.tick()
        for (const work of h.works.values()) work.status = 'succeeded'
      }
      const order = `${declared}, ${steps.join(', ')}${fails ? ', a failed lookup' : ''}${during === undefined ? '' : `, ${during} during the lookup`}${restart ? ', with restarts' : ''}`
      assert.deepEqual(
        [...h.works.values()].map((work) => work.admittedAt),
        asked,
        order,
      )
      const gaps = await told(row)
      assert.ok(
        gaps.every(([, since], index) => index === 0 || since! >= gaps[index - 1]![2]!),
        `no gap is written twice: ${order}`,
      )
      if (from !== undefined) assert.equal(gaps[0]![1], from, `the record goes on from the stored time: ${order}`)
    }
})

test('after a change of the time zone the next Firing comes once, at the time of the new zone', async (t) => {
  const before = process.env.TZ
  t.after(() => {
    if (before === undefined) delete process.env.TZ
    else process.env.TZ = before
  })
  const plan = { ...declaration, at: '*-*-* 09:00:00' }
  const started = async () => {
    process.env.TZ = 'Europe/Berlin'
    const h = harness(t)
    h.calendar(localCalendar(h.io.now))
    const row = await h.begin([plan])
    assert.equal(row.status()[0]!.nextAt, utc('08'))
    return { h, row }
  }
  /** Tick at each hour, and give those at which a Work was submitted. */
  const fired = async (h: Harness, row: ScheduleService, from: number, until = 23) => {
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
  east.h.at('05')
  process.env.TZ = 'Asia/Ho_Chi_Minh'
  // Until the calendar answers, the time of the old zone does not fire either.
  east.h.calendar(async () => {
    throw new Error('cannot run')
  })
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
  back.h.calendar(async () => {
    throw new Error('cannot run')
  })
  await back.row.tick()
  assert.equal(back.row.status()[0]!.reason, 'cannot run')
  process.env.TZ = 'Europe/Berlin'
  await back.row.tick()
  assert.deepEqual(back.row.status(), [{ name: 'nightly', nextAt: utc('08') }])
  back.h.calendar(localCalendar(back.h.io.now))
  back.h.at('08')
  back.h.answer(() => back.h.at('10'))
  await back.row.tick()
  assert.deepEqual(await told(back.row), [['delayed', utc('08'), utc('10')]], 'the calendar is not blamed for a later wait')

  // The Host was down over the change and the time of the old zone: a time of the new one that passed too fires late.
  for (const [start, hours, gaps] of [
    [
      10,
      [14],
      [
        ['missed', utc('08'), utc('10')],
        ['idle', utc('10'), utc('11')],
      ],
    ],
    [
      16,
      [17],
      [
        ['missed', utc('08'), utc('16')],
        ['idle', utc('16'), utc('17')],
      ],
    ],
  ] as const) {
    const { h } = await started()
    process.env.TZ = 'America/New_York'
    h.at(String(start), '23')
    const row = h.rows([plan])
    h.calendar(async () => {
      throw new Error('cannot run')
    })
    const asked = h.lookups.length
    await row.tick()
    await row.tick()
    assert.deepEqual([h.submitted.length, h.lookups.length], [0, asked + 1], 'without an answer nothing fires, and the calendar rests for a minute')
    h.calendar(localCalendar(h.io.now))
    assert.deepEqual(await fired(h, row, start + 1), hours)
    assert.deepEqual(await told(row), gaps)
  }
})

test('after its state file was lost a Schedule fires under the first number without a Work, but nothing while the last Work runs, which it does not ask again when it fails', async (t) => {
  for (const edited of [false, true]) {
    const order = edited ? 'with an edited first Question' : 'with the same Questions'
    const h = periodic(harness(t))
    // As the Work service does: a key has one Work, and another request under it is refused.
    const { submit } = h.io.work
    h.io.work.submit = async (params) => {
      const work = h.io.work.show(workIdOf(params.key!))
      if (!work) return await submit(params)
      if (edited && params.task.goal === 'edited') throw new ApiError('refused', 'already admitted with another request')
      return { work: work.id, status: work.status, key: params.key!, duplicate: true }
    }
    let row = await h.begin([threeHourly])
    for (const hour of ['03', '06']) {
      await h.turn(row, hour)
      for (const work of h.works.values()) work.status = 'succeeded'
    }
    rmSync(h.state)
    if (edited) writeFileSync(join(h.questions, 'a.yml'), 'title: a\ngoal: edited\n')
    row = await h.begin([threeHourly])
    await h.turn(row, '09')
    assert.deepEqual(
      h.submitted.map((params) => params.key),
      ['schedule/nightly/0', 'schedule/nightly/1', 'schedule/nightly/2'],
      order,
    )
    assert.equal(row.status()[0]!.reason, undefined, order)
  }
  for (const retry of [false, true]) {
    const order = `the last ${retry ? 'retry' : 'Work'} runs`
    const h = periodic(harness(t))
    await h.begin([threeHourly])
    h.at('03')
    let row = await h.begin([threeHourly])
    if (retry) {
      await h.end(row, 'w-1', 'failed')
    }
    const last = `w-${h.submitted.length}`
    rmSync(h.state)
    for (const hour of ['04', '06', '09']) {
      h.at(hour)
      // The Work is still known after another restart.
      row = await h.begin([threeHourly])
    }
    assert.equal(h.submitted.at(-1)!.key, `schedule/nightly/0${retry ? '/retry' : ''}`, `nothing fires while it runs: ${order}`)
    assert.deepEqual(row.status()[0]!.last, { work: last, status: 'running', retry }, order)
    await h.end(row, last, 'failed')
    await h.turn(row, '12')
    assert.deepEqual(
      h.submitted.slice(retry ? 2 : 1).map((params) => params.key),
      ['schedule/nightly/1'],
      `not asked again when it fails: ${order}`,
    )
  }
})

test('a due time whose admission a kill cut off is handled once, whatever its request is answered', async (t) => {
  /** The Host is killed at 03 before the admission answers. */
  const killed = async (prepare: (h: Harness) => Promise<void> = async () => {}) => {
    const h = periodic(harness(t))
    await h.begin([threeHourly])
    await prepare(h)
    const admit = h.io.work.submit
    const row = h.rows([threeHourly])
    const sent = new Promise<void>((arrived) => {
      h.io.work.submit = () => {
        arrived()
        return new Promise(() => {})
      }
    })
    if (h.io.now() < Date.parse(utc('03'))) h.at('03')
    void row.tick()
    await sent
    h.io.work.submit = admit
    h.advance(5_000)
    return h
  }
  const again = async (h: Harness, at = threeHourly.at) => {
    const row = await h.begin([{ ...threeHourly, at }])
    await row.tick()
    assert.deepEqual(
      h.submitted.map((params) => params.key),
      ['schedule/nightly/0'],
      'one due time makes one request',
    )
    return row
  }

  const soon = await killed()
  // A second kill, while the calendar is asked, finds the receipt and the due time settled in one write.
  soon.calendar(() => new Promise(() => {}))
  void soon.rows([threeHourly]).tick()
  await new Promise<void>((done) => setImmediate(done))
  periodic(soon)
  let row = await again(soon)
  assert.deepEqual([row.status()[0]!.nextAt, row.status()[0]!.trouble, row.status()[0]!.reason], [utc('06'), undefined, undefined])
  assert.deepEqual(await told(row), [])
  await soon.turn(row, '06')
  assert.equal(row.status()[0]!.trouble, undefined, 'the first skip is not told as the second')

  const late = await killed()
  late.at('10')
  row = await again(late)
  assert.deepEqual(row.status()[0]!.trouble, [
    { kind: 'missed', since: utc('03'), work: 'w-1', message: `Firing due ${utc('03')} was made more than one minute late.` },
  ])
  assert.deepEqual(await told(row), [['missed', utc('03'), utc('10')]])

  for (const [code, kind] of [
    ['refused', 'refused'],
    ['internal', 'uncertain'],
  ] as const) {
    const h = await killed()
    h.answer(() => {
      throw new ApiError(code, 'no Work')
    })
    row = await again(h)
    assert.deepEqual([row.status()[0]!.nextAt, row.status()[0]!.reason], [utc('06'), 'no Work'], kind)
    assert.deepEqual(await told(row), [[kind, utc('03'), utc('03')]])
  }

  // The cadence is another one at the start: the request still stands for its due time, and only later ones are dropped.
  const edited = await killed()
  row = await again(edited, '60')
  assert.deepEqual(await told(row), [['uncertain', utc('03'), utc('03')]])
  const editedLate = await killed()
  editedLate.at('10')
  row = await again(editedLate, '60')
  assert.deepEqual(await told(row), [
    ['uncertain', utc('03'), utc('03')],
    ['dropped', '2026-12-21T03:00:00.001Z', utc('10')],
  ])
  assert.equal(row.status()[0]!.trouble?.[0]?.kind, 'missed')

  // The stored time is from before the Schedule was added again, so the request does not name it as a due time.
  const added = await killed(async (h) => {
    h.at('01')
    h.rows([]).start()
    h.at('03')
    h.advance(30_000)
  })
  added.at('05')
  row = await again(added)
  assert.equal(row.status()[0]!.nextAt, utc('06'))
  assert.deepEqual(
    row.status()[0]!.trouble?.map((item) => item.kind),
    ['missed'],
  )

  // A retry is made for no due time: the stored one is still there to fire.
  const retried = periodic(harness(t))
  retriesEnd(retried, () => 'succeeded')
  row = await retried.begin([threeHourly])
  await retried.turn(row, '03')
  retried.rows([]).start()
  retried.works.get('w-1')!.status = 'failed'
  retried.at('07')
  await retried.begin([threeHourly])
  assert.deepEqual(
    retried.submitted.map((params) => params.key),
    ['schedule/nightly/0', 'schedule/nightly/0/retry', 'schedule/nightly/1'],
  )
})

test('what waited while the Host served is told so after an edit made the row anew', async (t) => {
  const waiting = async (fault: (h: Harness) => void) => {
    const h = periodic(harness(t))
    const io = { ...h.io, host: { turns: new Map() } }
    let row = createSchedules({ schedules: [threeHourly] }, io)
    const serve = async (minutes: number) => {
      for (let half = 0; half < minutes * 2; half++) await h.pass(row, 30_000)
    }
    const edit = async (at = threeHourly.at) => {
      row = createSchedules({ schedules: [{ ...threeHourly, at }] }, io)
      row.start()
      await row.stop()
      row = createSchedules({ schedules: [{ ...threeHourly, at }] }, io)
    }
    await edit()
    h.at('03')
    fault(h)
    await row.tick()
    await serve(239)
    await edit()
    return { h, serve, edit, row: () => row }
  }
  const admission = await waiting((h) =>
    h.answer(() => {
      throw new ApiError('internal', 'lost receipt')
    }),
  )
  admission.h.answer()
  await admission.serve(1)
  const [late] = admission.h.works.values()
  assert.equal(admission.row().status()[0]!.last!.work, late!.id)
  assert.equal(admission.row().status()[0]!.trouble, undefined, 'a Firing late while the Host served is not missed')
  assert.deepEqual((await told(admission.row())).at(-1), ['delayed', utc('06'), '2026-12-21T06:59:30.000Z'])

  const calendar = await waiting((h) =>
    h.calendar(async () => {
      throw new Error('cannot run')
    }),
  )
  periodic(calendar.h)
  await calendar.serve(1)
  assert.deepEqual(await told(calendar.row()), [['calendar', utc('03'), '2026-12-21T06:59:30.000Z']], 'the reason of the wait is kept too')

  // Under another expression the earlier trouble with the calendar is over, and the wait is for the admission alone.
  const both = await waiting((h) => {
    h.calendar(async () => {
      throw new Error('cannot run')
    })
    h.answer(() => {
      throw new ApiError('internal', 'lost receipt')
    })
  })
  periodic(both.h)
  both.h.answer(() => both.h.at('09'))
  await both.edit('60')
  await both.row().tick()
  assert.deepEqual(
    (await told(both.row())).map(([kind]) => kind),
    ['uncertain', 'dropped', 'delayed'],
  )
})

test('the reason of a refused Question stands until a Firing is admitted, and that of the calendar until it answers', async (t) => {
  const h = periodic(harness(t))
  const reason = (row: ScheduleService) => row.status()[0]!.reason
  const question = `${join(h.questions, 'a.yml')}: is not a YAML map`
  // No other Question can take its place.
  rmSync(join(h.questions, 'c.yml'))
  writeFileSync(join(h.questions, 'a.yml'), '- not a map\n')
  let row = await h.begin([threeHourly])
  await h.turn(row, '03')
  assert.equal(reason(row), question)
  const mistyped = "Failed to parse calendar specification 'x'"
  row = await h.begin([{ ...declaration, at: 'x' }])
  assert.equal(reason(row), `${question}; ${mistyped}`)
  row = await h.begin([threeHourly])
  assert.equal(reason(row), question, 'the calendar takes only its own reason away')
  const refused = readFileSync(h.state, 'utf8')
  await h.turn(row, '06')
  assert.equal(reason(row), question)
  writeFileSync(join(h.questions, 'a.yml'), 'title: repaired\n')
  await h.turn(row, '09')
  assert.equal(reason(row), undefined)

  // A release that keeps no `reasons` wrote the file last: it took the reason away, or has one of its own.
  h.at('04')
  for (const [change, before, after] of [
    [{ reason: undefined }, undefined, undefined],
    [{ reason: 'not admitted' }, 'not admitted', 'not admitted'],
    [{ reason: 'cannot run', nextAt: undefined }, 'cannot run', undefined],
  ] as const) {
    const { cadences: _, seal: __, ...rest } = { ...JSON.parse(refused), ...change }
    writeFileSync(h.state, JSON.stringify(rest))
    row = h.rows([threeHourly])
    assert.equal(reason(row), before)
    await row.tick()
    assert.equal(reason(row), after)
  }
})

test('while the state cannot be written nothing is submitted, and once it can the due time makes one Work', async (t) => {
  const h = periodic(harness(t))
  const row = await h.begin([threeHourly])
  // Refuse the atomic write even when the tests run as a user who can write the directory.
  const block = `${h.state}.${process.pid}.tmp`
  const second = async () => await h.pass(row, 1_000)
  let calls = 0
  const admit = h.io.work.submit
  h.io.work.submit = (params) => {
    calls++
    return admit(params)
  }
  h.at('03')
  mkdirSync(block)
  for (let i = 0; i < 90; i++) await second()
  assert.equal(calls, 0)
  assert.match(row.status()[0]!.reason!, /EISDIR/)
  assert.match((await row.history(day))[0]!.unknown!, /not settled yet: EISDIR/)
  rmSync(block, { recursive: true })
  for (let i = 0; i < 3; i++) await second()
  assert.deepEqual(
    h.submitted.map((params) => params.key),
    ['schedule/nightly/0'],
  )
  assert.equal(row.status()[0]!.reason, undefined, 'the reason goes with the fault')
  assert.deepEqual(
    (await told(row)).map(([kind]) => kind),
    ['delayed'],
  )

  // The receipt came and could not be written: that is no uncertain admission, and it is not asked again.
  h.works.get('w-1')!.status = 'succeeded'
  h.at('06')
  h.answer(() => {
    mkdirSync(block)
  })
  await row.tick()
  h.answer()
  await second()
  assert.match(row.status()[0]!.reason!, /EISDIR/)
  rmSync(block, { recursive: true })
  await second()
  assert.equal(calls, 2)
  assert.equal(row.status()[0]!.reason, undefined)
  assert.equal(h.saved().next, 2)
  assert.deepEqual(
    (await told(row)).map(([kind]) => kind),
    ['delayed'],
  )
})

test('a period with more due times than one answer of systemd holds is counted whole, or is unknown', async (t) => {
  const h = periodic(harness(t))
  const row = await h.begin([{ ...declaration, at: '15' }])
  h.advance(14 * 86_400_000)
  await row.tick()
  const [entry] = await row.history({ since: utc('00') })
  assert.deepEqual([entry!.due, entry!.unreported], [1344, 0])
  h.advance(1100 * 86_400_000)
  await row.tick()
  const [endless] = await row.history({ since: '2027-01-05T00:00:00.000Z' })
  assert.match(endless!.unknown!, /more than 100000 due times/)
})

test('the record is kept for 31 days and at most 1000 entries, and a period before what is left is unknown', async (t) => {
  const h = periodic(harness(t))
  rmSync(join(h.questions, 'c.yml'))
  let row = await h.begin([threeHourly])
  const saved = h.saved()
  const gap = (ms: number) => ({ kind: 'refused', since: new Date(ms).toISOString(), until: new Date(ms).toISOString() })
  const now = Date.parse(utc('03'))
  const old = now - 32 * 86_400_000
  const kept = now - 30 * 86_400_000
  const fire = async (gaps: object[]) => {
    writeFileSync(h.state, JSON.stringify({ ...saved, cadences: [{ at: '180', since: new Date(old - 1).toISOString() }], gaps }))
    writeFileSync(join(h.questions, 'a.yml'), '- not a map\n')
    h.at('03')
    row = await h.begin([threeHourly])
    return h.saved().gaps as { since: string }[]
  }
  assert.deepEqual(
    (await fire([gap(old), gap(kept)])).map((entry) => entry.since),
    [new Date(kept).toISOString(), utc('03')],
  )
  assert.match((await row.history({ since: new Date(old).toISOString() }))[0]!.unknown!, /recorded only since/)
  assert.equal((await row.history({ since: new Date(kept).toISOString() }))[0]!.unknown, undefined)
  const many = await fire(Array.from({ length: 1000 }, (_, i) => gap(kept + i * 60_000)))
  assert.deepEqual([many.length, many[0]!.since], [1000, new Date(kept + 60_000).toISOString()])
  const [entry] = await row.history({ since: new Date(kept + 30_000).toISOString() })
  assert.deepEqual([entry!.unknown, entry!.gaps.length, entry!.gapsOmitted], [undefined, 100, 900], 'the newest are shown')
})

test('the real Profile fires Schedules, refuses invalid edits before stopping, recovers a failed reload and drains a pending Firing', {
  timeout: 300_000,
  skip: process.platform === 'darwin' && 'needs Linux: it stands in for systemd-analyze, which macOS does not ask',
}, async (t) => {
  let stopHost: (() => Promise<void>) | undefined
  // Stop the Host before deleting files that its active rows may still use.
  t.after(() => stopHost?.())
  const { home, questions, state } = site(t)
  const attempts = mkdtempSync(join(tmpdir(), 'system-schedule-attempts-'))
  t.after(() => rmSync(attempts, { recursive: true, force: true }))
  // Fix the child Host's clock as well as its calendar output.
  // The Host reads `now.json` at any moment: once it runs, the file is replaced whole, never written in place.
  const clock = join(home, 'clock.mjs')
  writeFileSync(join(home, 'now.json'), JSON.stringify('2026-12-21T00:00:00.000Z'))
  const settingsFixture = pathToFileURL(resolve(import.meta.dirname, '../../host/tests/fixtures/schedule-settings.ts')).href
  writeFileSync(
    clock,
    `import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
Date.now = () => Date.parse(JSON.parse(readFileSync(${JSON.stringify(join(home, 'now.json'))}, 'utf8')))
registerHooks({ resolve(specifier, context, next) {
  if (specifier === '../src/settings.ts' && context.parentURL.endsWith('/host/bin/host.ts')) return { url: ${JSON.stringify(settingsFixture)}, shortCircuit: true }
  return next(specifier, context)
} })
`,
  )
  const bin = join(home, 'bin')
  mkdirSync(bin)
  writeFileSync(
    join(bin, 'systemd-analyze'),
    `#!${process.execPath}\nif (process.argv.length !== 4 || process.argv[2] !== 'calendar') process.exit(2)\nif (process.argv[3] === 'wrong') { process.stderr.write(process.env.SYSTEMD_LOG_COLOR === '0' ? 'Failed to parse calendar specification' : String.fromCharCode(27) + '[0;1;31mFailed to parse calendar specification' + String.fromCharCode(27) + '[0m'); process.exit(1) }\nconst year = Math.max(2999, Number(JSON.parse(require('node:fs').readFileSync(${JSON.stringify(join(home, 'now.json'))}, 'utf8')).slice(0, 4)) + 1)\nconsole.log('Next elapse: Tue ' + year + '-01-01 00:00:00 UTC')\n`,
    { mode: 0o755 },
  )
  mkdirSync(join(home, 'schedules'))
  writeFileSync(state, JSON.stringify({ next: 0, at: 'daily', nextAt: '2000-01-01T00:00:00.000Z' }))
  writeFileSync(join(questions, 'a.yml'), `title: Scheduled proposal\ngoal: 'FAKE {"mode":"text","text":"A proposal."}'\n`)
  writeFileSync(join(questions, 'c.yml'), `title: Another proposal\ngoal: 'FAKE {"mode":"text","text":"Another proposal."}'\n`)
  writeFileSync(join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  TEST: stand-in\n', { mode: 0o600 })
  mkdirSync(join(home, 'accounts', 'codex', '1'), { recursive: true })
  writeFileSync(join(home, 'accounts', 'codex', '1', 'auth.json'), '{}')
  writeFileSync(
    join(home, 'cordis.patch.yml'),
    JSON.stringify([
      { id: 'work', config: { workspaces: [{ name: 'P', path: home, check: { name: 'unused', run: 'node --test' } }] } },
      {
        id: 'claude-code',
        config: {
          command: resolve(import.meta.dirname, '../../runtime/tests/fixtures/fake-claude.mjs'),
          root: attempts,
          accounts: [
            { ref: 'claude-code/1', tokenRef: 'TEST', capabilities: ['brainstorm.idea', 'brainstorm.synthesis', 'research.investigate', 'research.synthesis'] },
          ],
        },
      },
      {
        id: 'codex',
        config: {
          command: resolve(import.meta.dirname, '../../runtime/tests/fixtures/fake-codex.mjs'),
          root: attempts,
          accounts: [{ ref: 'codex/1', capabilities: ['research.investigate'] }],
        },
      },
      {
        id: 'schedule',
        config: {
          schedules: [
            { name: 'nightly', project: 'P', workflow: 'brainstorm', at: 'daily' },
            { name: 'trouble', project: 'P', workflow: 'brainstorm', at: 'wrong' },
          ],
        },
      },
    ]),
  )
  const child = spawn(process.execPath, ['--import', clock, resolve(import.meta.dirname, '../../host/bin/host.ts'), 'serve'], {
    env: { ...process.env, SYSTEM_HOME: home, DSH_HOME: home, SYSTEMD_LOG_COLOR: '1', PATH: `${bin}:${process.env.PATH}` },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let stderr = ''
  child.stderr.on('data', (chunk) => {
    stderr += chunk
  })
  const closed = new Promise<void>((done) => child.once('close', () => done()))
  // A call that an ended Host did not answer fails with its exit and all it wrote, which `close` has read to the end.
  const ask = async <N extends OperationName>(name: N, params: Input<N>) => {
    try {
      return await call(socketPath(home), name, params)
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== 'not_connected') throw error
      await Promise.race([closed, delay(10_000, undefined, { ref: false })])
      throw new Error(`Host exit ${child.exitCode}, signal ${child.signalCode}: ${stderr}`, { cause: error })
    }
  }
  stopHost = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return
    const ended = new Promise<void>((done) => child.once('exit', () => done()))
    child.kill('SIGTERM')
    const timeout = setTimeout(() => child.kill('SIGKILL'), 60_000)
    try {
      await ended
    } finally {
      clearTimeout(timeout)
    }
  }
  await Promise.race([
    once(child.stdout, 'data', { signal: t.signal }),
    once(child, 'exit', { signal: t.signal }).then(([code]) => {
      throw new Error(`Host exited ${code}: ${stderr}`)
    }),
  ])
  type Status = Result<'host.status'>
  const named = (s: Status, name = 'nightly') => s.schedules.find((entry) => entry.name === name)
  async function waitFor(predicate: (s: Status) => boolean, reason: string) {
    let s = await ask('host.status', {})
    // Only the backstop against a hang: what is waited for says itself when it is there.
    const deadline = performance.now() + 120_000
    while (!predicate(s) && performance.now() < deadline) {
      t.signal.throwIfAborted()
      await delay(50, undefined, { signal: t.signal })
      s = await ask('host.status', {})
    }
    assert.ok(predicate(s), `${reason}: ${JSON.stringify(s)}`)
    return s
  }
  const status = await waitFor(
    (s) => named(s, 'trouble')?.reason !== undefined && named(s)?.last !== undefined && named(s)?.nextAt === '2999-01-01T00:00:00.000Z',
    'the due Schedule fires and the other gives its reason',
  )
  assert.equal(status.ready, true)
  assert.match(named(status, 'trouble')!.reason!, /Failed to parse/)
  assert.ok(!named(status, 'trouble')!.reason!.includes('\x1b'), 'calendar reasons contain no terminal escape character')
  const scheduled = named(status)!
  assert.deepEqual(scheduled.trouble, [
    {
      kind: 'missed',
      since: '2000-01-01T00:00:00.000Z',
      work: scheduled.last!.work,
      message: 'Firing due 2000-01-01T00:00:00.000Z was made more than one minute late.',
    },
  ])
  const { dueTimes } = await ask('work.report', { since: '1999-12-31', until: '2000-01-02' })
  const reported = dueTimes!.find((entry) => entry.name === 'nightly')!
  assert.deepEqual(
    reported.gaps.map((gap) => [gap.kind, gap.since]),
    [['missed', '2000-01-01T00:00:00.000Z']],
    'the report shows the record of a period',
  )
  assert.match(reported.unknown!, /recorded only since/, 'the state file named no start')
  assert.equal(scheduled.last!.retry, false)
  const patchPath = join(home, 'cordis.patch.yml')
  const eventsPath = join(home, 'settings-events.jsonl')
  const events = (): { event: string; key?: string; work?: string }[] =>
    readFileSync(eventsPath, 'utf8')
      .split('\n')
      .slice(0, -1)
      .map((line) => JSON.parse(line))
  const good = readFileSync(patchPath, 'utf8')
  /** The settings with this change of the first Schedule. */
  const edited = (change: object) => {
    const patches = JSON.parse(good)
    Object.assign(patches.find((row: { id: string }) => row.id === 'schedule').config.schedules[0], change)
    return JSON.stringify(patches)
  }
  // Each Work runs while the settings are edited, and has ended before the next due time, which it would skip.
  const succeeded = async (work: string) => {
    let view = await ask('work.show', { work })
    while (view.status === 'running') {
      t.signal.throwIfAborted()
      await delay(50, undefined, { signal: t.signal })
      view = await ask('work.show', { work })
    }
    assert.equal(view.status, 'succeeded', view.reason)
    return view
  }
  const applied = () => events().filter((event) => event.event !== 'submit')
  const untouched = applied()
  for (const [contents, reason] of [
    [edited({ unexpected: true }), /nightly.*unknown field unexpected/],
    ['[', /failed to parse/],
  ] as const) {
    writeFileSync(patchPath, contents)
    await waitFor((s) => reason.test(s.settings?.reason ?? ''), 'refused edit is reported')
    assert.deepEqual(applied(), untouched, 'invalid settings neither stop nor reconcile the row')
  }
  const view = await succeeded(scheduled.last!.work)
  assert.deepEqual([view.project, view.workflow.id], ['P', 'brainstorm'])
  assert.equal((await everyWork((params) => ask('work.list', params))).length, 1)
  assert.deepEqual(named(await ask('host.status', {}))!.last, { work: view.id, status: 'succeeded', retry: false })
  /** Set the clock to this year, and give the status once `nightly` has asked a new Work. */
  const fire = async (year: number, reason: string) => {
    const before = named(await ask('host.status', {}))!.last!.work
    writeState(join(home, 'now.json'), `${year}-01-01T00:00:00.000Z`)
    return await waitFor(
      (s) => named(s)?.last !== undefined && named(s)!.last!.work !== before && named(s)!.nextAt === `${year + 1}-01-01T00:00:00.000Z`,
      reason,
    )
  }
  const under = await fire(3000, 'Schedules keep firing under refused edits')
  assert.match(under.settings!.reason!, /failed to parse/)
  writeFileSync(patchPath, good)
  await waitFor((s) => s.settings?.reason === undefined, 'repair clears the refusal')

  writeFileSync(join(home, 'fail-reconcile'), '')
  writeFileSync(patchPath, edited({ at: 'hourly' }))
  await waitFor((s) => /injected pre-apply reconcile failure/.test(s.settings?.reason ?? ''), 'failed reconcile is reported')
  await succeeded(named(under)!.last!.work)
  const recovered = await fire(5000, 'Schedules keep firing after a pre-apply reconcile failure')
  assert.match(recovered.settings!.reason!, /injected pre-apply reconcile failure/)
  assert.equal(recovered.ready, true)

  // When the put-back fails too, what the row runs is not known: the config of before is reconciled when the file has it again.
  const reconciles = () => events().filter((event) => event.event === 'reconcile').length
  const failed = reconciles()
  writeFileSync(join(home, 'fail-reconcile'), 'twice')
  writeFileSync(patchPath, edited({ at: 'monthly' }))
  await waitFor(() => reconciles() === failed + 2, 'the edit and the put-back are both tried')
  writeFileSync(patchPath, good)
  await waitFor((s) => s.settings?.reason === undefined, 'the config of before is accepted')
  assert.equal(reconciles(), failed + 3, 'the row is reconciled to the config of before')
  await succeeded(named(recovered)!.last!.work)
  const beforePending = JSON.parse(readFileSync(state, 'utf8'))
  const count = (await everyWork((params) => ask('work.list', params))).length
  const hold = join(home, 'hold-admission')
  writeFileSync(hold, '')
  writeState(join(home, 'now.json'), '6000-01-01T00:00:00.000Z')
  await waitFor(() => {
    const disk = JSON.parse(readFileSync(state, 'utf8'))
    return disk.pending?.firing === beforePending.next && events().some((event) => event.key === `schedule/nightly/${beforePending.next}`)
  }, 'Firing is durable and admitted with its receipt held')
  const beforeReload = events().length
  const weekly = edited({ at: 'weekly' })
  writeFileSync(patchPath, weekly)
  try {
    await waitFor(
      () =>
        events()
          .slice(beforeReload)
          .some((event) => event.event === 'stop'),
      'reload waits for the held admission',
    )
    assert.deepEqual(
      events()
        .slice(beforeReload)
        .map((event) => event.event),
      ['stop'],
      'the row is not reconciled before its pending receipt',
    )
    assert.equal(JSON.parse(readFileSync(state, 'utf8')).next, beforePending.next, 'an unreceived admission does not advance the position')
  } finally {
    rmSync(hold, { force: true })
  }
  const reloaded = await waitFor(
    (s) => s.settings?.reason === undefined && JSON.parse(readFileSync(state, 'utf8')).at === 'weekly',
    'cadence edit completes after the receipt',
  )
  const saved = JSON.parse(readFileSync(state, 'utf8'))
  const submissions = events().filter((event) => event.key === `schedule/nightly/${beforePending.next}`)
  assert.equal(submissions.length, 1, 'reload submits the pending Firing exactly once')
  assert.equal((await everyWork((params) => ask('work.list', params))).length, count + 1, 'one Work was admitted for the Firing')
  assert.equal(saved.next, beforePending.next + 1, 'the position advances once')
  assert.equal(saved.pending, undefined)
  assert.equal(saved.last.firing, beforePending.next)
  assert.equal(saved.last.work, submissions[0]!.work)
  assert.equal(named(reloaded)!.last!.work, saved.last.work)

  // The number of reports is a setting like the cadence: the next Firing after an edit asks for the new one.
  const asks = join(home, 'projects', 'P', 'schedules', 'numbers')
  mkdirSync(asks)
  writeFileSync(join(asks, 'a.yml'), `title: Scheduled research\ndecides: A course\nevidence: Pages\ngoal: 'FAKE {"mode":"text","text":"A report."}'\n`)
  const lanes: number[] = []
  let asked: string | undefined
  for (const [reports, year] of [
    [2, 7000],
    [4, 7001],
  ] as const) {
    const edit = JSON.parse(good)
    edit.find((row: { id: string }) => row.id === 'schedule').config.schedules = [{ name: 'numbers', project: 'P', workflow: 'research', at: 'daily', reports }]
    if (reports === 2) writeState(join(home, 'now.json'), '6999-01-01T00:00:00.000Z')
    const before = events().length
    writeFileSync(patchPath, JSON.stringify(edit))
    await waitFor(
      (s) =>
        events()
          .slice(before)
          .some((event) => event.event === 'reconcile') &&
        s.schedules.length === 1 &&
        s.schedules[0]!.nextAt === `${year}-01-01T00:00:00.000Z`,
      'the number is applied live',
    )
    if (asked !== undefined) await succeeded(asked)
    writeState(join(home, 'now.json'), `${year}-01-01T00:00:00.000Z`)
    const fired = await waitFor((s) => s.schedules[0]?.last !== undefined && s.schedules[0].last.work !== asked, 'the Schedule fires with its number')
    asked = fired.schedules[0]!.last!.work
    lanes.push((await ask('work.show', { work: asked })).steps.filter((step) => step.id.endsWith('.report')).length)
    assert.equal(fired.pid, child.pid)
  }
  assert.deepEqual(lanes, [2, 4], 'each Firing asks for the number of its settings')

  // The stored time of a Schedule added again is long past, but this Host served all the while.
  await succeeded(saved.last.work)
  writeFileSync(patchPath, weekly)
  const back = await waitFor((s) => named(s)?.last !== undefined && named(s)!.last!.work !== saved.last.work, 'the Schedule added again fires')
  assert.equal(named(back)!.trouble, undefined, 'an edit does not begin the time the Host serves')
  await succeeded(asked!)
})

test('stopping the row prevents new Firings while the Host shuts down', { timeout: 300_000 }, async (t) => {
  const h = harness(t)
  const row = await h.begin()
  await row.stop()
  await h.turn(row, '03', '06')
  assert.equal(h.submitted.length, 0)

  const reading = h.rows()
  const read = reading.tick()
  await Promise.all([read, reading.stop()])
  assert.equal(h.submitted.length, 0, 'a stop while the Questions are read admits nothing')
  await h.begin()
  assert.equal(h.submitted.length, 1, 'and the due time is kept for the next start')

  const pending = harness(t)
  let resumed = await pending.begin()
  pending.answer(() => {
    throw new ApiError('internal', 'lost receipt')
  })
  await pending.turn(resumed, '03', '06')
  pending.answer()
  const alreadyStopped = pending.rows()
  await alreadyStopped.stop()
  await alreadyStopped.tick()
  assert.equal(pending.submitted.length, 1, 'a stopped row never resumes a pending admission')
  const admit = pending.io.work.submit
  let release!: () => void
  let arrived!: () => void
  const held = new Promise<void>((done) => {
    release = done
  })
  const entered = new Promise<void>((done) => {
    arrived = done
  })
  t.after(() => release())
  pending.io.work.submit = async (params) => {
    const receipt = await admit(params)
    if (params.key === 'schedule/nightly/0') {
      pending.works.get(receipt.work)!.status = 'failed'
      arrived()
      await held
    }
    return receipt
  }
  resumed = pending.rows()
  const turn = resumed.tick()
  await entered
  const during = resumed.tick()
  assert.equal(pending.submitted.length, 2, 'a tick while an admission waits sends no second request')
  const stopped = resumed.stop()
  release()
  await Promise.all([turn, during, stopped])
  assert.equal(pending.submitted.length, 2, 'an admission finishing during shutdown starts no retry')
})

test('a calendar command waiting for one Schedule does not delay another Schedule at its time, and a due time that fired does not fire again while its own command waits', async (t) => {
  const h = harness(t)
  h.ask('healthy')
  let release!: (output: string) => void
  const pending = new Promise<string>((done) => {
    release = done
  })
  let next = '03'
  let waits = 0
  h.calendar(async (at) => (at === 'stuck' || next === '06' ? (waits++, pending) : `Next elapse: Mon 2026-12-21 ${next}:00:00 UTC`))
  const daily = { ...declaration, name: 'healthy', at: 'daily' }
  const row = h.rows([{ ...declaration, at: 'stuck' }, daily])
  const turns = [row.tick()]
  await new Promise<void>((done) => setImmediate(done))
  h.at('03', '06')
  next = '06'
  turns.push(row.tick())
  try {
    // The Question is read from disk before it is asked.
    // The 20 s are the promise: a Firing that waits for the turn of the other Schedule comes later.
    for (const end = Date.now() + 20_000; !h.submitted.length && Date.now() < end; ) await delay(1)
    assert.equal(h.submitted.length, 1, 'healthy Schedule fires while the other calendar is still waiting')
    assert.equal(h.submitted[0]!.key, 'schedule/healthy/0')
    // The Host ends here, before the next time is known, and the next one reads what is on disk. A running Work would skip the Firing.
    h.works.get('w-1')!.status = 'succeeded'
    const before = waits
    turns.push(h.rows([daily]).tick())
    // It asks for the next time once it has dealt with the due one, which it would fire first.
    for (const end = Date.now() + 120_000; waits === before && h.submitted.length === 1 && Date.now() < end; ) await delay(1)
    assert.equal(waits, before + 1, 'the next Host asks for the next time')
    assert.equal(h.submitted.length, 1, 'the due time was taken when it fired')
  } finally {
    release('Next elapse: Mon 2026-12-21 06:00:00 UTC')
    await Promise.all(turns)
  }
})
