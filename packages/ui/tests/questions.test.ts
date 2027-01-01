/** The Questions as the page shows them: the turn of each Schedule. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { localCalendar, type Calendar } from '@system/schedule/calendar'
import { questionEntries } from '@system/api/questions'
import { parse } from 'yaml'
import { createSchedules } from '../src/schedules.ts'
import { answered, ask, linux, PAGE, READER, served } from './support/press.ts'

const SETTINGS = `# Mine
- id: work
  config:
    workspaces:
      - { name: shop, path: /srv/shop }
      - { path: /srv/library }

- id: schedule
  config:
    schedules:
      # The weekly one.
      - name: weekly
        project: shop
        workflow: research
        at: weekly   # on Monday
          # and a note under it
      - { name: sorting, project: shop, workflow: sort, at: daily }
# after the list
- id: ui
  config: {}
`

/** A brief that the Host admits. */
const admitted = (title: string) => `title: ${title}\ngoal: g\ndecides: d\nevidence: e\n`

async function site(t: TestContext, settings = SETTINGS, elapses?: Calendar) {
  const home = mkdtempSync(join(tmpdir(), 'system-ui-q-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  writeFileSync(join(home, 'cordis.patch.yml'), settings)
  const schedules = createSchedules(home, {
    calendar: elapses ?? (async () => 'Next elapse: Mon 2026-01-19 00:00:00 UTC\n'),
    now: () => Date.parse('2026-01-15T08:00:00Z'),
  })
  const dir = (schedule = 'weekly', project = 'shop') => join(home, 'projects', project, 'schedules', schedule)
  /** A Question file, or any other, in the directory of a Schedule. */
  const put = (name: string, text = admitted(name), schedule = 'weekly', project = 'shop') => {
    mkdirSync(join(dir(schedule, project), name, '..'), { recursive: true })
    writeFileSync(join(dir(schedule, project), name), text)
  }
  const { port } = await served(t, { schedules, open: () => ({ ask: answered, close: async () => {} }) })
  /** The turn of each Schedule of the settings. */
  const turns = async () => (await ask(port, '/view.json', READER)).body.settings.turns
  return { home, dir, put, turns, port }
}

test('a turn has the files that are a Question in their order, what is none with why, and how many rest, of at most 200 files', linux, async (t) => {
  const { home, dir, put, turns } = await site(t)
  assert.deepEqual((await turns())[0], { name: 'weekly', questions: [], refused: [], resting: 0 })
  put('b.yml', 'title: <b>second</b>\n')
  put('B.yml', 'title: first\n')
  put('c.yml', 'goal: a@example.com\n')
  put('d.yml', 'title: [a@example.com\n')
  put('e.yml', `title: big\ngoal: ${'x'.repeat(1024 * 1024)}\n`)
  put('f.yml', `title: ${'long '.repeat(200)}\n`)
  put('note.txt')
  mkdirSync(join(dir(), 'g.yml'))
  symlinkSync('gone', join(dir(), 'h.yml'))
  symlinkSync('b.yml', join(dir(), 'i.yml'))
  writeFileSync(join(home, 'secret.yml'), 'title: a@example.com\n')
  symlinkSync(join(home, 'secret.yml'), join(dir(), 'j.yml'))
  put('k.yml', 'title: one\ntitle: two\n')
  put('retired/r.yml', 'title: rests\n')
  const [got] = await turns()
  assert.doesNotMatch(JSON.stringify(got), /example\.com/)
  assert.deepEqual(
    got.questions.map((one: any) => one.title?.slice(0, 20) ?? [one.file, one.why]),
    [
      'first',
      '<b>second</b>',
      ['e.yml', 'is over 1 MiB'],
      'long long long long ',
      '<b>second</b>',
      ['j.yml', 'is a link out of the Schedules of this Project, which the page does not read'],
    ],
  )
  assert.equal(got.questions[3].title.length, 301)
  assert.deepEqual(
    got.refused.map((one: any) => [one.file, one.why.replace(/ at line.*/, '')]),
    [
      ['c.yml', 'has no title that is text'],
      ['d.yml', 'is not YAML that can be read: BAD_INDENT'],
      ['g.yml', 'is not a file'],
      ['h.yml', 'could not be read (ENOENT)'],
      ['k.yml', 'is not YAML that can be read: DUPLICATE_KEY'],
    ],
  )
  assert.equal(got.resting, 1)

  // What has a turn is what the Host takes for a Question.
  put('l.yml', '- a list\n')
  put('m.yml', 'title: " "\n')
  put('n.yml', 'title: 2026\n')
  const host: string[] = []
  const refused: string[][] = []
  for await (const one of questionEntries(dir(), parse))
    if (one.refusal === undefined) host.push(one.file)
    else refused.push([one.file, one.refusal.split(/[:\n]/)[0]!])
  assert.deepEqual(host, ['B.yml', 'b.yml', 'e.yml', 'f.yml', 'i.yml', 'j.yml'])
  assert.deepEqual(
    refused.filter(([file]) => !['d.yml', 'k.yml'].includes(file!)),
    [
      ['c.yml', 'has no title that is text'],
      ['g.yml', 'is not a file'],
      ['h.yml', 'ENOENT'],
      ['l.yml', 'is not a YAML map'],
      ['m.yml', 'has no title that is text'],
      ['n.yml', 'has no title that is text'],
    ],
  )

  for (let n = 0; n < 1000; n++) put(`q${String(n).padStart(4, '0')}.yml`, undefined, 'sorting')
  const { questions, more } = (await turns())[1]
  assert.deepEqual([questions.length, more, questions.at(-1).title], [200, 800, 'q0199.yml'], 'very many files do not hold up the page')
  rmSync(dir('sorting'), { recursive: true })
  symlinkSync('gone', dir('sorting'))
  assert.match((await turns())[1].failed, /is a link/, 'a directory that is a link to nothing')
})

test(
  'a turn goes from the Question after the last asked round to that one, with the topic of each and when it comes, up to one that the Host refuses',
  linux,
  async (t) => {
    /** Every even hour, in UTC. */
    const even: Calendar = async (_, list) => {
      const first = (Math.floor(Date.parse(list!.after) / 7_200_000) + 1) * 7_200_000
      return Array.from(
        { length: list!.count },
        (_, n) => `Next elapse: Thu ${new Date(first + n * 7_200_000).toISOString().slice(0, 19).replace('T', ' ')} UTC\n`,
      ).join('')
    }
    const { home, put, turns } = await site(t, SETTINGS, even)
    const hour = (n: number) => `2026-01-15T${n}:00:00.000Z`
    for (const name of ['a.yml', 'b.yml', 'tax--rounding.yml']) put(name)
    put('only.yml', undefined, 'sorting')
    mkdirSync(join(home, 'schedules'))
    const state = (more: object) => writeFileSync(join(home, 'schedules', 'weekly.json'), JSON.stringify({ next: 3, at: 'weekly', ...more }))
    const weekly = async () => (await turns())[0].questions.map((one: any) => [one.title, one.topic, one.at])
    const [a, b, tax] = [
      ['a.yml', 'weekly'],
      ['b.yml', 'weekly'],
      ['tax--rounding.yml', 'tax'],
    ]
    // Without a state it was never fired: from the first, at times that are not known.
    assert.deepEqual(
      await weekly(),
      [a, b, tax].map((one) => [...one!, undefined]),
    )
    state({ lastQuestion: 'b.yml', nextAt: hour(10) })
    assert.deepEqual(await weekly(), [
      [...tax!, hour(10)],
      [...a!, hour(12)],
      [...b!, hour(14)],
    ])
    // A stored time that the calendar does not give tells that one alone, and one of another cadence tells none.
    state({ lastQuestion: 'b.yml', nextAt: hour(11) })
    assert.deepEqual(
      (await weekly()).map(([, , at]: string[]) => at),
      [hour(11), undefined, undefined],
    )
    state({ lastQuestion: 'b.yml', nextAt: hour(10), at: 'daily' })
    assert.deepEqual(
      (await weekly()).map(([, , at]: string[]) => at),
      [undefined, undefined, undefined],
    )
    // The Host asks one that it refuses again and again, so none after it comes.
    state({ lastQuestion: 'b.yml', nextAt: hour(10) })
    put('a.yml', 'title: a.yml\n')
    assert.deepEqual(await weekly(), [
      [...tax!, hour(10)],
      [...a!, undefined],
      [...b!, undefined],
    ])
    assert.match((await turns())[0].questions[1].why, /^the Host refuses it, and asks none after it: goal: missing/)
  },
)

test(
  'a turn says how often in a week the same Question comes and on how many days, in the time zone of the machine, but not where the calendar or the Host stops',
  linux,
  async (t) => {
    const zone = process.env.TZ
    t.after(() => (zone === undefined ? delete process.env.TZ : (process.env.TZ = zone)))
    // A morning there is of two days in UTC.
    process.env.TZ = 'Asia/Tokyo'
    const { home, put, turns } = await site(t, SETTINGS, localCalendar(Date.now))
    const weekly = async (at: string) => {
      writeFileSync(join(home, 'cordis.patch.yml'), SETTINGS.replace('at: weekly   #', `at: "${at}"   #`))
      return (await turns())[0].weekly
    }
    assert.equal(await weekly('*-*-* *:00:00'), undefined, 'no Question')
    for (const name of ['a.yml', 'b.yml', 'c.yml', 'tax--rate.yml']) put(name)
    assert.deepEqual(await weekly('*-*-* *:00:00'), { each: 42, days: 7 })
    // The times that are known end before a week does.
    assert.deepEqual(await weekly('*-*-* *:00/15:00'), { each: 168, days: 7 })
    assert.deepEqual(await weekly('Mon *-*-* 08:00:00'), { each: 0.25, days: 1 })
    put('tax--sum.yml')
    assert.deepEqual(await weekly('Mon,Thu *-*-* 08..12:00:00'), { each: 2, days: 2 })
    // The 38 whole mornings of 40 months, in the 169 whole weeks between the first and the last.
    const month = await weekly('*-*-01 08..12:00:00')
    assert.deepEqual([month.each.toFixed(2), month.days.toFixed(2)], ['0.22', '0.22'])
    assert.equal(await weekly('2026-01-20 08:00:00'), undefined, 'one time')
    assert.deepEqual(await weekly('2026-01-20,21 08:00:00'), { each: 1.4, days: 7 }, 'two times')
    put('b.yml', 'title: b.yml\n')
    assert.equal(await weekly('*-*-* *:00:00'), undefined, 'one that the Host refuses')
  },
)

test('a turn follows no name and no link out of the Schedules of the Project, and only the login is given it', linux, async (t) => {
  const { home, dir, put, turns, port } = await site(t)
  put('a.yml')
  put('retired/r.yml')
  // Each directory on the way, in turn, a link to one elsewhere.
  const elsewhere = mkdtempSync(join(tmpdir(), 'system-ui-q-out-'))
  t.after(() => rmSync(elsewhere, { recursive: true, force: true }))
  const way = ['projects', 'shop', 'schedules', 'weekly', 'retired']
  for (const [n] of way.entries()) {
    const path = join(home, ...way.slice(0, n + 1))
    const kept = join(elsewhere, 'kept')
    renameSync(path, kept)
    symlinkSync(kept, path)
    const [got] = await turns()
    // Those that rest are only counted: a link there is not followed.
    if (n === way.length - 1) assert.equal(got.resting, 0)
    else assert.match(got.failed ?? '', /is a link/, path)
    rmSync(path)
    renameSync(kept, path)
  }
  // A link that stays below the schedules of the Project is followed.
  renameSync(dir(), dir('shared'))
  symlinkSync('shared', dir())
  assert.equal((await turns())[0].questions.length, 1, 'a link within the schedules')
  // A name or a Project of the settings that would lead out.
  for (const [from, to] of [
    ['name: weekly', 'name: "../../../out"'],
    ['name: weekly\n        project: shop', 'name: weekly\n        project: ".."'],
  ] as const) {
    const other = await site(t, SETTINGS.replace(from, to))
    mkdirSync(join(other.home, 'out'))
    writeFileSync(join(other.home, 'out', 'a.yml'), 'title: a@example.com\n')
    assert.match((await other.turns())[0].failed ?? '', /(name must be|project must be)/, to)
  }
  assert.equal((await ask(port, '/view.json', { Host: PAGE })).status, 403)
})
