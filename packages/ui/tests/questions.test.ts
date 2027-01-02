/** The Questions as the page shows them: the turn of each Schedule. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Calendar } from '@system/schedule/calendar'
import { questionEntries } from '@system/api/questions'
import { parse } from 'yaml'
import { createSchedules } from '../src/schedules.ts'
import { createFeedback } from '../src/feedback.ts'
import { hostStatus } from './support/answers.ts'
import { answered, ask, linux, PAGE, READER, served, WRITER } from './support/press.ts'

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
  'a turn passes over the Questions of a direction that holds as the files are now, by the number that the Host tells, and an answer given on the page counts at the next reading',
  linux,
  async (t) => {
    const hours: Calendar = async (_, list) =>
      Array.from({ length: Math.min(list!.count, 10) }, (_, n) => `Next elapse: Thu 2026-01-15 ${n + 10}:00:00 UTC\n`).join('')
    const home = mkdtempSync(join(tmpdir(), 'system-ui-q-'))
    t.after(() => rmSync(home, { recursive: true, force: true }))
    const put = (path: string, text: string) => {
      mkdirSync(join(home, path, '..'), { recursive: true })
      writeFileSync(join(home, path), text)
    }
    put('cordis.patch.yml', SETTINGS)
    const schedules = createSchedules(home, { calendar: hours, now: () => Date.parse('2026-01-15T08:00:00Z') })
    let holdAt: number | undefined = 3
    const host = async (op: string) => (op === 'host.status' ? { ...hostStatus(), holdAt } : answered(op)) as never
    const options = { schedules, feedback: createFeedback(home), open: () => ({ ask: host, close: async () => {} }) }
    const { port } = await served(t, options)
    const view = async (at = port) => (await ask(at, '/view.json', READER)).body
    // The first of them is one that the Host would refuse, but does not ask now.
    put('projects/shop/schedules/weekly/tides--a.yml', 'title: a\n')
    put('projects/shop/schedules/weekly/u.yml', admitted('u'))
    put('projects/shop/schedules/weekly/v.yml', admitted('v'))
    put('schedules/weekly.json', JSON.stringify({ next: 3, at: 'weekly', nextAt: '2026-01-15T10:00:00.000Z' }))
    put('projects/shop/research/topics/tides.yml', 'title: Tides\ndirection: sea\n')
    put('projects/shop/research/directions/sea.yml', 'title: Sea\nstate: approved\n')
    const results = [1, 2, 3].map((n) => ({ id: `O${n}`, topic: 'tides', kind: 'development', what: `w${n}`, state: 'proposed', at: '2026-01-10' }))
    put('projects/shop/research/outcomes.yml', JSON.stringify(results))
    const told = ({ settings }: any) => [settings.turns[0].held, settings.turns[0].questions.map((one: any) => [one.title, one.at?.slice(11, 13)])]
    const why = "3 results of its direction wait for the operator's answer"
    const first = await view()
    assert.deepEqual(told(first), [
      [{ topic: 'tides', why }],
      [
        ['a', undefined],
        ['u', '10'],
        ['v', '11'],
      ],
    ])
    const going = [
      undefined,
      [
        ['a', undefined],
        ['u', undefined],
        ['v', undefined],
      ],
    ]
    assert.equal(first.settings.turns[0].questions[0].why, undefined, 'one that is passed over is not refused')
    // No Firing was between: the state file is as it was.
    const pressed = await ask(
      port,
      '/feedback',
      WRITER,
      JSON.stringify({
        token: first.feedback.token,
        kind: 'answer',
        project: 'shop',
        topic: 'tides',
        outcome: 'O2',
        said: 'later',
        shown: { title: 'w2', words: 'Later', state: 'proposed' },
      }),
    )
    assert.equal(pressed.status, 200, JSON.stringify(pressed.body))
    assert.deepEqual(told(await view()), going)
    // Nor does it hold for a Host that holds nothing, or a Schedule that is paused.
    rmSync(join(home, 'projects/shop/research/inbox'), { recursive: true })
    assert.equal(told(await view())[0].length, 1)
    put('cordis.patch.yml', SETTINGS.replace('at: weekly ', 'paused: true\n        at: weekly '))
    assert.equal(told(await view())[0], undefined)
    put('cordis.patch.yml', SETTINGS)
    for (holdAt of [0, undefined]) assert.equal(told(await view((await served(t, options)).port))[0], undefined)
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
