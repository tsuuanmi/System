/** The Questions as the page shows them: the list of a Schedule, and its turn. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Calendar } from '@system/schedule/calendar'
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
  const hooks: { now?: string } = {}
  const schedules = createSchedules(home, {
    calendar: elapses ?? (async () => 'Next elapse: Mon 2026-01-19 00:00:00 UTC\n'),
    now: () => Date.parse(hooks.now ?? '2026-01-15T08:00:00Z'),
  })
  const dir = (schedule = 'weekly', project = 'shop') => join(home, 'projects', project, 'schedules', schedule)
  /** A Question file, or any other, in the directory of a Schedule. */
  const put = (name: string, text = admitted(name), schedule = 'weekly', project = 'shop') => {
    mkdirSync(join(dir(schedule, project), name, '..'), { recursive: true })
    writeFileSync(join(dir(schedule, project), name), text)
  }
  const { port } = await served(t, { schedules, open: () => ({ ask: answered, close: async () => {} }) })
  const list = async (schedule: string) => (await ask(port, `/questions.json?schedule=${encodeURIComponent(schedule)}`, READER)).body
  return { home, hooks, dir, put, list, port }
}

test('the list gives the Questions in the order they are asked, what is none with why, and the resting ones, at most 200 of them', linux, async (t) => {
  const { home, dir, put, list } = await site(t, SETTINGS.replace('at: daily }', 'at: daily, round: 7 }'))
  assert.deepEqual(await list('weekly'), { questions: [], resting: [] })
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
  put('retired/r.yml', 'title: rests\n')
  const got = await list('weekly')
  assert.doesNotMatch(JSON.stringify(got), /example\.com/)
  assert.deepEqual(
    got.questions.map((one: any) => [one.file, one.title?.slice(0, 20), one.why?.replace(/ at line.*/, '')]),
    [
      ['B.yml', 'first', undefined],
      ['b.yml', '<b>second</b>', undefined],
      ['c.yml', undefined, 'has no title that is text'],
      ['d.yml', undefined, 'is not YAML that can be read: BAD_INDENT'],
      ['e.yml', undefined, 'is over 1 MiB'],
      ['f.yml', 'long long long long ', undefined],
      ['g.yml', undefined, 'is not a file'],
      ['h.yml', undefined, 'could not be read (ENOENT)'],
      ['i.yml', '<b>second</b>', undefined],
      ['j.yml', undefined, 'is a link out of the Schedules of this Project, which the page does not read'],
    ],
  )
  assert.equal(got.questions[5].title.length, 301)
  assert.deepEqual(got.resting, [{ file: 'r.yml', title: 'rests' }])

  // What the list takes for a Question is what the Host takes, but for the link out, which the page does not read.
  const host: string[] = []
  for await (const one of questionEntries(dir(), parse)) if (one.refusal === undefined) host.push(one.file)
  assert.deepEqual(
    got.questions.filter((one: any) => one.title).map((one: any) => one.file),
    host.filter((file) => file !== 'e.yml' && file !== 'j.yml'),
  )

  // The other Schedule has a round.
  put('a.yml', 'title: a\nround: 3\n', 'sorting')
  assert.deepEqual((await list('sorting')).questions, [{ file: 'a.yml', why: "holds round beside the Schedule's round" }])
  rmSync(join(dir('sorting'), 'a.yml'))
  for (let n = 0; n < 1000; n++) put(`q${String(n).padStart(4, '0')}.yml`, undefined, 'sorting')
  const { questions, more } = await list('sorting')
  assert.deepEqual([questions.length, more, questions.at(-1).file], [200, 800, 'q0199.yml'], 'very many files do not hold up the list')
  rmSync(dir('sorting'), { recursive: true })
  symlinkSync('gone', dir('sorting'))
  assert.match((await list('sorting')).failed, /is a link/, 'a directory that is a link to nothing')
})

test(
  'the view gives each Schedule in use its Questions from the one after the last asked, round to that one, with the topic of each and when it comes',
  linux,
  async (t) => {
    let calls = 0
    let broken = false
    /** Every even hour, in UTC. */
    const even: Calendar = async (_, list) => {
      calls++
      if (broken) throw new Error('no calendar')
      const first = (Math.floor(Date.parse(list!.after) / 7_200_000) + 1) * 7_200_000
      return Array.from(
        { length: list!.count },
        (_, n) => `Next elapse: Thu ${new Date(first + n * 7_200_000).toISOString().slice(0, 19).replace('T', ' ')} UTC\n`,
      ).join('')
    }
    // Two Schedules of one cadence, with different numbers of Questions.
    const { home, port, put, dir, hooks } = await site(t, SETTINGS.replace('workflow: sort, at: daily', 'workflow: research, at: weekly'), even)
    const turns = async () => (await ask(port, '/view.json', READER)).body.settings.turns
    assert.deepEqual((await ask(port, '/view.json', READER)).body.learning, { topics: [], refused: [], more: [] })
    const hour = (n: number) => `2026-01-15T${n}:00:00.000Z`
    for (const name of ['a.yml', 'b.yml', 'd.yml', 'retired/x.yml', 'retired/y.yml']) put(name)
    put('c.yml', '[')
    put('only.yml', admitted('only'), 'sorting')
    mkdirSync(join(home, 'schedules'))
    const state = (name: string, more: object) => writeFileSync(join(home, 'schedules', `${name}.json`), JSON.stringify({ next: 3, ...more }))
    // Without a state it was never fired: from the first, at times that are not known.
    const [weekly, sorting] = await turns()
    assert.deepEqual(
      { ...weekly, refused: weekly.refused.map(({ file }: { file: string }) => file) },
      { name: 'weekly', questions: ['a.yml', 'b.yml', 'd.yml'].map((title) => ({ title, topic: 'weekly' })), refused: ['c.yml'], resting: 2 },
    )
    assert.deepEqual(sorting, { name: 'sorting', questions: [{ title: 'only', topic: 'sorting' }], refused: [], resting: 0 })
    const asked = calls
    state('weekly', { lastQuestion: 'b.yml', at: 'weekly', nextAt: hour(10) })
    state('sorting', { lastQuestion: 'only.yml', at: 'weekly', nextAt: hour(10) })
    const [after, one] = await turns()
    assert.deepEqual(
      [after.nextAt, after.questions],
      [
        hour(10),
        [
          { title: 'd.yml', topic: 'weekly', at: hour(10) },
          { title: 'a.yml', topic: 'weekly', at: hour(12) },
          { title: 'b.yml', topic: 'weekly', at: hour(14) },
        ],
      ],
    )
    assert.deepEqual(one.questions, [{ title: 'only', topic: 'sorting', at: hour(10) }], 'one Question comes again and again')
    const settings = join(home, 'cordis.patch.yml')
    const text = readFileSync(settings, 'utf8')
    writeFileSync(settings, text.replace('at: weekly }', 'at: weekly, paused: true }'))
    assert.deepEqual((await turns())[1].questions, [{ title: 'only', topic: 'sorting' }], 'a paused one asks at no time')
    writeFileSync(settings, text)
    assert.equal(calls, asked, 'the calendar is not asked again before its first time has passed')
    hooks.now = hour(10)
    await turns()
    assert.equal(calls, asked + 1, 'and once more for the cadence when it has')
    // A calendar that failed is asked again after a minute, and not before.
    broken = true
    hooks.now = hour(12)
    await turns()
    const failed = calls
    hooks.now = '2026-01-15T12:00:59.000Z'
    await turns()
    assert.equal(calls, failed)
    hooks.now = '2026-01-15T12:01:00.000Z'
    await turns()
    assert.equal(calls, failed + 1)
    broken = false
    delete hooks.now
    // A stored time the calendar does not give tells that one alone; one that passed, or is of another cadence, tells none.
    for (const [more, at] of [
      [{ nextAt: hour(11) }, [hour(11), undefined, undefined]],
      [{ nextAt: '2026-01-15T07:00:00.000Z' }, [undefined, undefined, undefined]],
      [{ nextAt: hour(10), at: 'daily' }, [undefined, undefined, undefined]],
    ] as const) {
      state('weekly', { lastQuestion: 'd.yml', at: 'weekly', ...more })
      assert.deepEqual(
        (await turns())[0].questions.map((x: { title: string; at?: string }) => [x.title, x.at]),
        ['a.yml', 'b.yml', 'd.yml'].map((title, n) => [title, at[n]]),
      )
    }
    // One the page does not read and the Host asks has its turn too.
    put('e-big.yml', `title: big\ngoal: ${'x'.repeat(1024 * 1024)}\n`)
    assert.deepEqual((await turns())[0].questions[0], { file: 'e-big.yml', why: 'is over 1 MiB', topic: 'weekly' })
    // The Host asks one that it refuses again and again, so neither it nor any after it comes, and no round ends.
    state('weekly', { lastQuestion: 'e-big.yml', at: 'weekly', nextAt: hour(10) })
    put('b.yml', 'title: b\n')
    assert.deepEqual((await turns())[0].questions, [
      { title: 'a.yml', topic: 'weekly', at: hour(10) },
      { title: 'b', topic: 'weekly', why: 'the Host refuses it, and asks none after it: goal: missing; decides: missing; evidence: missing' },
      { title: 'd.yml', topic: 'weekly' },
      { file: 'e-big.yml', why: 'is over 1 MiB', topic: 'weekly' },
    ])
    // Of more files than are read only the first has a time, and the rest are counted.
    put('b.yml')
    for (let n = 0; n < 200; n++) put(`f${String(n).padStart(3, '0')}.yml`)
    const many = (await turns())[0]
    assert.deepEqual([many.questions.length + many.refused.length, many.more], [200, 5])
    assert.deepEqual([many.questions[0], many.questions.filter((x: { at?: string }) => x.at).length], [{ title: 'f000.yml', topic: 'weekly', at: hour(10) }, 1])
    // The topic is the part of a file name before `--`, by the rule of `@system/reports`; else the name of the Schedule. A file that is not asked has one too.
    rmSync(dir(), { recursive: true })
    for (const name of ['tax--rounding.yml', 'a--b--c.yml', 'Tax--x.yml', 'tax--.yml', '--x.yml', 'tax-rates--by-state.yml']) put(name)
    put('tax--broken.yml', '[')
    const named = (await turns())[0]
    assert.deepEqual(Object.fromEntries([...named.questions, ...named.refused].map(({ title, file, topic }) => [title ?? file, topic])), {
      'tax--rounding.yml': 'tax',
      'a--b--c.yml': 'weekly',
      'Tax--x.yml': 'weekly',
      'tax--.yml': 'weekly',
      '--x.yml': 'weekly',
      'tax-rates--by-state.yml': 'tax-rates',
      'tax--broken.yml': 'tax',
    })
    rmSync(dir(), { recursive: true })
    symlinkSync(home, dir())
    assert.deepEqual((await turns())[0], { name: 'weekly', failed: 'the directory weekly is a link to another place, or no directory' })
  },
)

test('a Question of very many keys does not hold up the page, and a key that stands twice refuses it as the Host does', linux, async (t) => {
  const { put, list } = await site(t)
  put('many.yml', `title: many\n${Array.from({ length: 30_000 }, (_, n) => `k${n}: 1\n`).join('')}`)
  put('twice.yml', 'title: a\nmore: { x: 1, x: 2 }\n')
  // The parser's check of keys looks through the keys before at each key: it is asked for none, however busy the machine.
  const require = createRequire(import.meta.resolve('yaml'))
  const includes = t.mock.method(
    require('./compose/util-map-includes.js') as { mapIncludes: (context: { options: { uniqueKeys?: unknown } }) => boolean },
    'mapIncludes',
  )
  const got = await list('weekly')
  const many = includes.mock.calls
    .filter((call) => (call.arguments as unknown as [unknown, unknown[]])[1].length > 1000)
    .map((call) => call.arguments[0].options.uniqueKeys)
  assert.ok(many.length >= 28_000, `${many.length}`)
  assert.equal(many.filter((unique) => unique !== false).length, 0)
  assert.deepEqual(got.questions, [
    { file: 'many.yml', title: 'many' },
    { file: 'twice.yml', why: 'is not YAML that can be read: DUPLICATE_KEY' },
  ])
})

test('the list follows no name and no link out of the Schedules of the Project, and only the login is given it', linux, async (t) => {
  const { home, dir, put, list, port } = await site(t)
  put('a.yml')
  put('retired/r.yml')
  for (const name of ['none', '../weekly', '.']) assert.match((await list(name)).failed, /no Schedule of this name/)
  // Each directory on the way, in turn, a link to one elsewhere.
  const elsewhere = mkdtempSync(join(tmpdir(), 'system-ui-q-out-'))
  t.after(() => rmSync(elsewhere, { recursive: true, force: true }))
  const way = ['projects', 'shop', 'schedules', 'weekly', 'retired']
  for (const [n] of way.entries()) {
    const path = join(home, ...way.slice(0, n + 1))
    const kept = join(elsewhere, 'kept')
    renameSync(path, kept)
    symlinkSync(kept, path)
    assert.match((await list('weekly')).failed ?? '', /is a link/, path)
    rmSync(path)
    renameSync(kept, path)
  }
  // A link that stays below the schedules of the Project is followed.
  renameSync(dir(), dir('shared'))
  symlinkSync('shared', dir())
  assert.equal((await list('weekly')).questions.length, 1, 'a link within the schedules')
  // A name or a Project of the settings that would lead out.
  for (const [from, to, name] of [
    ['name: weekly', 'name: "../../../out"', '../../../out'],
    ['name: weekly\n        project: shop', 'name: weekly\n        project: ".."', 'weekly'],
  ] as const) {
    const other = await site(t, SETTINGS.replace(from, to))
    mkdirSync(join(other.home, 'out'))
    writeFileSync(join(other.home, 'out', 'a.yml'), 'title: a@example.com\n')
    assert.match((await other.list(name)).failed ?? '', /(name must be|project must be)/, to)
  }
  assert.equal((await ask(port, '/questions.json?schedule=weekly', { Host: PAGE })).status, 403)
  // Without the setting no Question is shown.
  assert.equal((await ask((await served(t, {})).port, '/questions.json?schedule=weekly', READER)).status, 404)
})
