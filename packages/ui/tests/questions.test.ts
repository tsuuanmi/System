/** The Questions of the dashboard: adding one, to a Schedule or with a new one, and resting and waking them. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, test, type TestContext } from 'node:test'
import { setImmediate, setTimeout as sleep } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import type { Calendar } from '@system/schedule/calendar'
import { questionEntries } from '@system/api/questions'
import { call, socketPath } from '@system/api/socket'
import { parse } from 'yaml'
import { createQuestions } from '../src/questions.ts'
import { hostSession } from '../src/read.ts'
import { createSchedules } from '../src/schedules.ts'
import { answered, ask, linux, PAGE, READER, refusals, served, WRITER } from './support/press.ts'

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

const BRIEF = {
  title: 'Which retry method suits us?',
  goal: 'Open the manuals.',
  decides: 'The retry method.',
  evidence: 'Manuals count.',
  context: 'This brief is complete.',
  constraints: 'At most 700 words.\n\n  Cite what you opened.  ',
}

/** Every file and link below a directory, with what it holds. */
function tree(directory: string): Record<string, string> {
  return Object.fromEntries(
    readdirSync(directory, { recursive: true, encoding: 'utf8' })
      .sort()
      .flatMap((name) => {
        const stat = lstatSync(join(directory, name))
        return stat.isSymbolicLink() ? [[name, 'a link']] : stat.isFile() ? [[name, readFileSync(join(directory, name), 'utf8')]] : []
      }),
  )
}

/**
 * The directories go after all tests. A test's clean-ups run in the order they were asked for: one that removed the directory
 * of a Host that still writes there would fail, the Host would not be ended, and this file would never end.
 */
const dirs: string[] = []
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })))

function home(settings = SETTINGS) {
  const home = mkdtempSync(join(tmpdir(), 'system-ui-q-'))
  dirs.push(home)
  writeFileSync(join(home, 'cordis.patch.yml'), settings)
  return home
}

/** A brief that the Host admits. */
const admitted = (title: string) => `title: ${title}\ngoal: g\ndecides: d\nevidence: e\n`

async function site(t: TestContext, settings = SETTINGS, elapses?: Calendar) {
  const at = home(settings)
  const hooks: { step?: (name: string) => void; now?: string } = {}
  const calendar = async (expression: string) => {
    if (expression.includes('wrong')) throw new Error('Failed to parse calendar specification')
    return 'Next elapse: Mon 2026-01-19 00:00:00 UTC\n'
  }
  const schedules = createSchedules(at, {
    calendar: elapses ?? calendar,
    now: () => Date.parse(hooks.now ?? '2026-01-15T08:00:00Z'),
    step: (name) => hooks.step?.(name),
  })
  const dir = (schedule = 'weekly', project = 'shop') => join(at, 'projects', project, 'schedules', schedule)
  /** A Question file, or any other, in the directory of a Schedule. */
  const put = (name: string, text = admitted(name), schedule = 'weekly', project = 'shop') => {
    mkdirSync(join(dir(schedule, project), name, '..'), { recursive: true })
    writeFileSync(join(dir(schedule, project), name), text)
  }
  const settingsText = () => readFileSync(join(at, 'cordis.patch.yml'), 'utf8')
  const files = (schedule = 'weekly') => readdirSync(dir(schedule)).sort()
  const page = await served(t, { schedules, open: () => ({ ask: answered, close: async () => {} }) })
  const list = async (schedule: string) => (await ask(page.port, `/questions.json?schedule=${encodeURIComponent(schedule)}`, READER)).body
  return { home: at, hooks, dir, put, settingsText, files, list, ...page }
}

const chosen = (more: object = {}) => ({ do: 'ask', project: 'shop', schedule: 'weekly', ...BRIEF, ...more })
const fresh = (more: object = {}, added: object = {}) => ({
  do: 'ask',
  project: 'shop',
  added: { name: 'retries', at: '*-*-* 0/3:00:00', ...added },
  ...BRIEF,
  ...more,
})
const TASK = { ...BRIEF, constraints: ['At most 700 words.', 'Cite what you opened.'] }
const sameTitle = (schedule: string) =>
  `title: the Schedule ${schedule} of this Project has another Question, active or resting, of this title: choose another title`
const SAME_TITLE = sameTitle('weekly')

test('a Question added on the page, in a chosen Schedule and in a new one, is admitted by a real Host', { timeout: 300_000, ...linux }, async (t) => {
  const at = home('')
  const fake = (name: string) => resolve(import.meta.dirname, '../../runtime/tests/fixtures', name)
  writeFileSync(join(at, '.credentials.yaml'), 'version: 1\nrefs:\n  TEST: stand-in\n', { mode: 0o600 })
  mkdirSync(join(at, 'accounts', 'codex', '1'), { recursive: true })
  writeFileSync(join(at, 'accounts', 'codex', '1', 'auth.json'), '{}')
  writeFileSync(
    join(at, 'cordis.patch.yml'),
    `- id: work
  config: { workspaces: [{ name: P, path: ${JSON.stringify(at)}, check: { name: unused, run: 'true' } }] }
- id: claude-code
  config: { command: ${JSON.stringify(fake('fake-claude.mjs'))}, root: ${JSON.stringify(join(at, 'attempts'))}, accounts: [{ ref: claude-code/1, tokenRef: TEST, capabilities: [research.investigate, research.synthesis] }] }
- id: codex
  config: { command: ${JSON.stringify(fake('fake-codex.mjs'))}, root: ${JSON.stringify(join(at, 'attempts'))}, accounts: [{ ref: codex/1, capabilities: [research.investigate] }] }
- id: schedule
  config:
    schedules:
      - { name: chosen, project: P, workflow: research, at: '*:*:0/2' }
`,
  )
  const child = spawn(process.execPath, [resolve(import.meta.dirname, '../../host/bin/host.ts'), 'serve'], {
    env: { ...process.env, SYSTEM_HOME: at, DSH_HOME: at },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let said = ''
  child.stderr.setEncoding('utf8').on('data', (text) => (said += text))
  const exited = new Promise<void>((done) => child.once('exit', () => done()))
  t.after(async () => {
    child.kill('SIGTERM')
    const late = setTimeout(() => child.kill('SIGKILL'), 30_000)
    await exited
    clearTimeout(late)
  })
  await new Promise<void>((done, failed) => {
    child.stdout.once('data', () => done())
    void exited.then(() => failed(new Error(`the Host ended: ${said}`)))
  })
  const { press } = await served(t, { schedules: createSchedules(at), open: () => hostSession(at) })

  const one = await press({ do: 'ask', project: 'P', schedule: 'chosen', ...BRIEF, title: 'In a chosen Schedule' })
  assert.equal(one.status, 200, JSON.stringify(one.body))
  const two = await press({ do: 'ask', project: 'P', added: { name: 'brand-new', at: '*:*:0/2' }, ...BRIEF, title: 'In a new Schedule' })
  assert.equal(two.status, 200, JSON.stringify(two.body))
  assert.ok(Date.parse(two.body.at) > Date.now() - 60_000)

  const admitted = new Map<string, string>()
  for (const end = Date.now() + 120_000; admitted.size < 2 && Date.now() < end; await sleep(200)) {
    for (const { name, last } of (await call(socketPath(at), 'host.status', {})).schedules) {
      if (!last) continue
      const work = await call(socketPath(at), 'work.show', { work: last.work })
      assert.deepEqual([work.workflow.id, work.project], ['research', 'P'])
      admitted.set(name, work.id)
    }
  }
  const titles = new Map((await call(socketPath(at), 'work.list', {})).works.map(({ id, title }) => [id, title]))
  assert.deepEqual(
    [titles.get(admitted.get('chosen')!), titles.get(admitted.get('brand-new')!)],
    ['In a chosen Schedule', 'In a new Schedule'],
    JSON.stringify((await call(socketPath(at), 'host.status', {})).schedules),
  )
})

test(
  'a brief or a new Schedule that the Host would refuse writes nothing and names the field, also where the settings name no workspace for its Project',
  linux,
  async (t) => {
    type Case = readonly [body: object, why: RegExp]
    const refuses = async ({ home, press }: Awaited<ReturnType<typeof site>>, cases: readonly Case[]) => {
      const before = tree(home)
      for (const [body, why] of cases) {
        const what = `${why} ${JSON.stringify(body).slice(0, 200)}`
        const answer = await press(body)
        assert.equal(answer.status, 422, what)
        assert.match(answer.body.refused, why, what)
        assert.deepEqual(tree(home), before, what)
      }
    }
    const usual = await site(t)
    // What a Schedule of this name left, when its entry was taken out of the settings by hand.
    mkdirSync(join(usual.home, 'schedules'))
    writeFileSync(join(usual.home, 'schedules', 'gone.json'), '{}')
    assert.equal((await usual.press({ do: 'pause', name: 'sorting' })).status, 200, 'a Schedule is paused')
    await refuses(usual, [
      [chosen({ title: ' ' }), /title: empty/],
      [chosen({ title: 'two\nlines' }), /title: not one line/],
      [chosen({ goal: '' }), /goal: empty/],
      [chosen({ decides: '' }), /decides: empty/],
      [chosen({ evidence: '' }), /evidence: empty/],
      [chosen({ goal: 7 }), /goal: not a text/],
      [chosen({ title: 'x'.repeat(301) }), /title: at most 300 characters/],
      [chosen({ context: 'x'.repeat(20_001) }), /context: at most 20000 characters/],
      [chosen({ schedule: 'none' }), /no Schedule of this name/],
      [chosen({ schedule: undefined }), /no Schedule of this name/],
      [chosen({ project: 'library' }), /project: /],
      [fresh({}, { name: 'No Good' }), /name must be 1 to 40/],
      [fresh({}, { name: '../out' }), /name must be 1 to 40/],
      // The entry is checked before the calendar is asked.
      [fresh({}, { name: 'No Good', at: 'wrong' }), /name must be 1 to 40/],
      [fresh({}, { name: 'weekly' }), /name: /],
      [fresh({}, { name: 'gone' }), /^name: the Host home has a state file of this name: take another name$/],
      [fresh({}, { name: 'sorting' }), /name: a paused or deleted Schedule/],
      [fresh({}, { at: 'wrong' }), /at: Failed to parse/],
      [fresh({}, { at: '--help' }), /at: that is not a calendar expression/],
      [fresh({ project: 'nowhere' }), /project: /],
      [fresh({ project: '..' }), /project: /],
      [fresh({ goal: '' }), /goal: empty/],
    ])
    // A name without such a file is free, beside the others.
    assert.equal((await usual.press(fresh())).status, 200, 'a free name')

    // The page offers the Projects that the settings name a workspace for: here two, then one, then none, without a list or a row.
    for (const [settings, workspaces, cases] of [
      [SETTINGS, ['shop', 'library'], []],
      [
        SETTINGS.replace('      - { path: /srv/library }\n', '').replace('- { name: sorting, project: shop', '- { name: sorting, project: library'),
        ['shop'],
        [
          [fresh({ project: 'library' }), /project: library is not a workspace/],
          [chosen({ project: 'library', schedule: 'sorting' }), /only a research Schedule/],
        ],
      ],
      ...[SETTINGS.replace(/    workspaces:\n(      .*\n)+/, '    slots: 2\n'), SETTINGS.replace(/- id: work\n[\s\S]*?\n\n/, '')].map(
        (none) => [none, [], [[fresh(), /project: shop is not a workspace/]]] as const,
      ),
    ] as const) {
      assert.deepEqual(createSchedules(home(settings)).view().workspaces, workspaces, settings)
      await refuses(await site(t, settings), cases)
    }
  },
)

test('an added Question is a new file after the others, that holds the brief and is never written over another', linux, async (t) => {
  const { home, dir, files, put, press, settingsText, hooks } = await site(t)
  const first = await press(chosen())
  assert.deepEqual([first.status, first.body], [200, { name: 'weekly', at: '2026-01-19T00:00:00.000Z', before: 0 }])
  assert.deepEqual(files(), ['which-retry-method-suits-us.yml'])
  const file = join(dir(), files()[0]!)
  assert.deepEqual(parse(readFileSync(file, 'utf8')), TASK)
  assert.equal(statSync(file).mode & 0o777, 0o600)

  // The title of an active Question is refused, whatever else the brief says: a result is matched to a Question by it.
  chmodSync(file, 0o640)
  const before = tree(home)
  const taken = await press(chosen({ title: ` ${BRIEF.title} `, goal: 'Another.' }))
  assert.deepEqual([taken.status, taken.body.refused], [422, SAME_TITLE])
  assert.deepEqual(tree(home), before)
  // Another title of the same file name gets a number, also when the file of that name rests, and the mode of its neighbours.
  // How many the directory held is said of a new Schedule alone.
  assert.deepEqual(Object.keys((await press(chosen({ title: 'Which retry method suits us!' }))).body).sort(), ['at', 'before', 'name'])
  mkdirSync(join(dir(), 'retired'))
  renameSync(join(dir(), 'which-retry-method-suits-us-2.yml'), join(dir(), 'retired', 'which-retry-method-suits-us-2.yml'))
  assert.equal((await press(chosen({ title: 'Which retry method suits us.', goal: 'A third.', context: '', constraints: ' \n' }))).status, 200)
  assert.deepEqual(files(), ['retired', 'which-retry-method-suits-us-3.yml', 'which-retry-method-suits-us.yml'])
  assert.deepEqual(parse(readFileSync(file, 'utf8')), TASK)
  assert.equal(statSync(join(dir(), 'which-retry-method-suits-us-3.yml')).mode & 0o777, 0o640)
  assert.deepEqual(Object.keys(parse(readFileSync(join(dir(), 'which-retry-method-suits-us-3.yml'), 'utf8'))), ['title', 'goal', 'decides', 'evidence'])
  // Two presses at once: one of the two makes its file.
  const questions = createQuestions(createSchedules(home))
  const both = await Promise.allSettled(
    ['One.', 'Two.'].map((goal) => questions.ask({ project: 'shop', schedule: 'weekly', ...BRIEF, title: 'At once', goal }, [])),
  )
  assert.deepEqual(
    both.map((one) => one.status),
    ['fulfilled', 'rejected'],
  )
  assert.deepEqual(
    files().filter((name) => name.startsWith('at-once')),
    ['at-once.yml'],
  )
  rmSync(join(dir(), 'at-once.yml'))
  // Also of a new Schedule whose directory holds it, with a round that the page's own list refuses.
  mkdirSync(dir('retries'), { recursive: true })
  writeFileSync(join(dir('retries'), 'older.yml'), `${admitted('Held')}round: 3\n`)
  assert.equal((await press(fresh({ title: 'Held' }))).body.refused, sameTitle('retries'))
  assert.deepEqual(readdirSync(dir('retries')), ['older.yml'])
  assert.equal(settingsText(), SETTINGS)

  // While it is written no name ends in .yml but those of whole files; a file that appears under the name stays.
  let seen: string[] = []
  hooks.step = (name) => {
    if (name === 'question') {
      seen = files()
      put('cau-hoi-do-dai.yml', 'title: theirs\n')
    }
  }
  await press(chosen({ title: 'Câu hỏi: độ dài?' }))
  assert.deepEqual(
    seen.filter((name) => name.endsWith('.yml')),
    ['which-retry-method-suits-us-3.yml', 'which-retry-method-suits-us.yml'],
  )
  assert.equal(seen.filter((name) => name.endsWith('.tmp')).length, 1)
  assert.equal(readFileSync(join(dir(), 'cau-hoi-do-dai.yml'), 'utf8'), 'title: theirs\n')
  assert.ok(files().includes('cau-hoi-do-dai-2.yml'), files().join())
  assert.equal(files().filter((name) => name.endsWith('.tmp')).length, 0)
  assert.ok(existsSync(join(home, 'projects')))
})

test('a title that another Question of the Project has, active or resting, is refused to a new, a waking and a resting one', linux, async (t) => {
  const { home, dir, put, press } = await site(t)
  mkdirSync(join(home, 'elsewhere'))
  const [got, wanted]: Record<string, unknown>[] = [{}, {}]
  for (const [file, schedule, project, taken] of [
    ['retired/x.yml', 'weekly', 'shop', true],
    ['x.yml', 'sorting', 'shop', true],
    ['retired/x.yml', 'sorting', 'shop', true],
    // A Schedule that the settings do not hold now, as a paused one.
    ['x.yml', 'aside', 'shop', true],
    ['x.yml', 'weekly', 'library', false],
  ] as const) {
    rmSync(join(home, 'projects'), { recursive: true, force: true })
    put('stays.yml')
    put('active.yml', admitted('active'))
    put('retired/rests.yml', admitted('rests'))
    // No directory of a Schedule, and one that leads out: neither holds up the press.
    writeFileSync(join(dir(), '..', 'note.txt'), '')
    symlinkSync(join(home, 'elsewhere'), dir('out'))
    for (const [title, body] of [
      ['new', chosen({ title: 'new' })],
      ['rests', { do: 'wake', name: 'weekly', file: 'rests.yml' }],
      ['active', { do: 'rest', name: 'weekly', file: 'active.yml' }],
    ] as const) {
      put(file, admitted(title), schedule, project)
      const before = tree(home)
      const answer = await press(body)
      const what = `${title} beside ${project}/${schedule}/${file}`
      got![what] = [answer.status, answer.body.refused, isDeepStrictEqual(tree(home), before)]
      wanted![what] = taken ? [422, sameTitle(schedule), true] : [200, undefined, false]
    }
  }
  assert.deepEqual(got, wanted)
  // Compared character for character.
  assert.equal((await press(chosen({ title: 'New' }))).status, 200)
  assert.equal((await press(chosen({ title: 'New', goal: 'Another.' }))).status, 422)
})

test('a directory of another Schedule that the page may not open holds up no press, and what it may open there counts; a schedules/ that cannot be listed refuses each by name', {
  skip: linux.skip || (process.getuid?.() === 0 && 'root opens every directory'),
}, async (t) => {
  const { home, dir, put, press } = await site(t)
  put('stays.yml')
  put('x.yml', admitted('held'), 'sorting')
  put('retired/x.yml', admitted('rests there'), 'sorting')
  const got: Record<string, unknown> = {}
  // Closed, one that gives its names and nothing in it, and one whose resting Questions are closed.
  for (const [what, closed, mode] of [
    ['closed', dir('sorting'), 0o000],
    ['names only', dir('sorting'), 0o400],
    ['retired closed', join(dir('sorting'), 'retired'), 0o000],
  ] as const) {
    put('rests.yml', admitted(`rests, ${what}`))
    put('retired/wakes.yml', admitted(`wakes, ${what}`))
    chmodSync(closed, mode)
    try {
      for (const body of [
        chosen({ title: `new, ${what}` }),
        { do: 'rest', name: 'weekly', file: 'rests.yml' },
        { do: 'wake', name: 'weekly', file: 'wakes.yml' },
      ])
        got[`${what}: ${body.do}`] = (await press(body)).body.refused
      if (what === 'retired closed') assert.equal((await press(chosen({ title: 'held' }))).body.refused, sameTitle('sorting'))
    } finally {
      chmodSync(closed, 0o700)
      for (const file of ['wakes.yml', 'retired/rests.yml']) rmSync(join(dir(), file), { force: true })
    }
  }
  assert.deepEqual(got, Object.fromEntries(Object.keys(got).map((press) => [press, undefined])))

  put('retired/r.yml')
  const before = tree(home)
  // Closed, one whose names cannot be read, and one that gives its names and nothing in it.
  for (const mode of [0o000, 0o300, 0o400]) {
    chmodSync(join(dir(), '..'), mode)
    try {
      for (const body of [chosen(), fresh(), { do: 'rest', name: 'weekly', file: 'stays.yml' }, { do: 'wake', name: 'weekly', file: 'r.yml' }])
        assert.equal(
          (await press(body)).body.refused,
          'the directory schedules of the Project shop cannot be listed (EACCES)',
          `${mode.toString(8)} ${JSON.stringify(body)}`,
        )
    } finally {
      chmodSync(join(dir(), '..'), 0o700)
    }
  }
  assert.deepEqual(tree(home), before, 'a press that was refused so writes nothing')
})

test('where the files are numbered the new one gets the number after the highest, also past the width, and the number of a title is none', linux, async (t) => {
  for (const [held, titles, expected] of [
    [[], ['2026 plans', 'Beta', '7'], ['beta.yml', 'q-2026-plans.yml', 'q-7.yml']],
    // Numbered on purpose, with one digit: the new file is after the highest, and sorts after it.
    [['beta.yml', 'q-2026-plans.yml', 'q-7.yml', '1-a.yml'], ['After a'], ['1-a.yml', '2-after-a.yml', 'beta.yml', 'q-2026-plans.yml', 'q-7.yml']],
    [['02-b.yml', 'retired/07-old.yml'], ['Next'], ['02-b.yml', '08-next.yml']],
    [
      ['02-b.yml', '08-next.yml', '99-last.yml', 'retired/07-old.yml'],
      ['Over', 'And on'],
      ['02-b.yml', '08-next.yml', '99-last.yml', 'z100-over.yml', 'z101-and-on.yml'],
    ],
  ] as const) {
    const { files, put, press } = await site(t)
    for (const name of held) put(name)
    for (const title of titles) await press(chosen({ title }))
    assert.deepEqual(
      files().filter((name) => name.endsWith('.yml')),
      expected,
      `${titles} beside ${held}`,
    )
  }
})

test('the answer counts the Questions that stand before the new one in the turn, and for a new Schedule those that its directory held', linux, async (t) => {
  const { home, dir, put, press } = await site(t)
  for (const name of ['b.yml', 'd.yml', 'z.yml']) put(name)
  put('broken.yml', '[')
  assert.equal((await press(chosen({ title: 'm one' }))).body.before, 2, 'from the first, when none was asked')
  mkdirSync(join(home, 'schedules'))
  writeFileSync(join(home, 'schedules', 'weekly.json'), JSON.stringify({ next: 3, lastQuestion: 'd.yml' }))
  assert.equal((await press(chosen({ title: 'n two' }))).body.before, 1, 'after the one asked last: m-one')
  // m-one, n-two and z stand after the last; a, the first of the next round, stands before it.
  put('a.yml')
  assert.equal((await press(chosen({ title: 'c three' }))).body.before, 5, 'round from the first again')
  // The Host also asks a file the page does not read: one over 1 MiB, and a link out of the Schedules. No other entry.
  put('e-big.yml', `title: big\ngoal: ${'x'.repeat(1024 * 1024)}\n`)
  writeFileSync(join(home, 'out.yml'), 'title: out\n')
  symlinkSync(join(home, 'out.yml'), join(dir(), 'f-out.yml'))
  symlinkSync(home, join(dir(), 'g-directory.yml'))
  assert.equal((await press(chosen({ title: 'o four' }))).body.before, 4, 'e-big, f-out, m-one and n-two stand after d, the last asked')

  put('a-older.yml', 'title: a\n', 'retries')
  put('z-later.yml', 'title: z\n', 'retries')
  put('broken.yml', '- no map\n', 'retries')
  assert.deepEqual((await press(fresh())).body, { name: 'retries', at: '2026-01-19T00:00:00.000Z', before: 1, there: 2 }, 'a new Schedule')
})

test(
  'a new Schedule is written after its Question, at the end of the list, with every other byte kept, also into an empty list and a file of other line ends',
  linux,
  async (t) => {
    const { dir, files, press, settingsText, hooks } = await site(t)
    let atSettings: string[] | undefined
    hooks.step = (name) => {
      if (name === 'settings') {
        atSettings = files('retries')
        throw new Error('stopped')
      }
    }
    assert.equal((await press(fresh())).status, 422, 'stopped before the settings')
    assert.deepEqual(atSettings, ['which-retry-method-suits-us.yml'], 'the Question is there before the Schedule')
    assert.equal(settingsText(), SETTINGS, 'a stopped press leaves the settings')
    hooks.step = undefined
    const answer = await press(fresh())
    assert.deepEqual(answer.body, { name: 'retries', at: '2026-01-19T00:00:00.000Z', before: 0 })
    assert.deepEqual(files('retries'), ['which-retry-method-suits-us.yml'], 'the Question of the stopped press is not written twice')
    assert.equal(
      settingsText(),
      SETTINGS.replace(
        '# after the list\n',
        `      - name: retries\n        project: shop\n        workflow: research\n        at: "*-*-* 0/3:00:00"\n# after the list\n`,
      ),
    )
    assert.deepEqual(parse(readFileSync(join(dir('retries'), files('retries')[0]!), 'utf8')), TASK)

    const bare = '- id: work\n  config: { workspaces: [{ name: shop, path: /s }] }\n- id: schedule\n  config:\n    schedules: []'
    for (const [settings, expected] of [
      [bare, bare.replace(' []', '\n      - name: "true"\n        project: shop\n        workflow: research\n        at: daily')],
      [
        SETTINGS.replaceAll('\n', '\r\n'),
        SETTINGS.replace(
          '# after the list\n',
          '      - name: "true"\n        project: shop\n        workflow: research\n        at: daily\n# after the list\n',
        ).replaceAll('\n', '\r\n'),
      ],
    ] as const) {
      const { press, settingsText } = await site(t, settings)
      const answer = await press(fresh({}, { name: 'true', at: 'daily' }))
      assert.equal(answer.status, 200, JSON.stringify(answer.body))
      assert.equal(settingsText(), expected, settings)
    }
  },
)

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
    const { home, port, put, dir, hooks, press } = await site(t, SETTINGS.replace('workflow: sort, at: daily', 'workflow: research, at: weekly'), even)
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
    // One that is paused has no turn, and keeps its Questions with their topics.
    await press({ do: 'pause', name: 'weekly' })
    const kept = async () => (await ask(port, '/view.json', READER)).body.settings
    const { turns: used, aside } = await kept()
    assert.deepEqual(
      used.map(({ name }: { name: string }) => name),
      ['sorting'],
    )
    const topics = Object.fromEntries([...named.questions, ...named.refused].map(({ title, file, topic }) => [title ?? file, topic]))
    assert.deepEqual(Object.fromEntries(aside[0].questions.map(({ title, file, topic }: any) => [title ?? file, topic])), topics)
    // The settings may change while its files are read: the entries and their turns are of one moment.
    const settings = join(home, 'cordis.patch.yml')
    const before = readFileSync(settings, 'utf8')
    const schedules = createSchedules(home, { calendar: even })
    let change = false
    const changing = {
      ...schedules,
      view() {
        if (change) queueMicrotask(() => writeFileSync(settings, before.replace('name: sorting', 'name: sorted')))
        return schedules.view()
      },
    }
    const other = await served(t, { schedules: changing, open: () => ({ ask: answered, close: async () => {} }) })
    change = true
    const moment = (await ask(other.port, '/view.json', READER)).body.settings
    assert.match(readFileSync(settings, 'utf8'), /name: sorted/)
    assert.deepEqual(
      [moment.entries, moment.turns].map((list) => list.map(({ name }: { name: string }) => name)),
      [['sorting'], ['sorting']],
    )
    writeFileSync(settings, before)
    // Files beyond those that are read are counted, and their names tell whether they have another topic, in use too.
    rmSync(dir(), { recursive: true })
    for (let n = 0; n < 200; n++) put(`f${String(n).padStart(3, '0')}.yml`)
    put('z.yml')
    const beyond = ({ questions, more, split }: any) => [questions.length, more, split]
    assert.deepEqual(beyond((await kept()).aside[0]), [200, 1, undefined])
    put('tax--last.yml')
    assert.deepEqual(beyond((await kept()).aside[0]), [200, 2, true])
    await press({ do: 'restore', id: aside[0].id })
    assert.deepEqual(beyond((await turns())[0]), [200, 2, true])
    await press({ do: 'pause', name: 'weekly' })
    rmSync(dir(), { recursive: true })
    symlinkSync(home, dir())
    const unread = (await kept()).aside[0]
    assert.deepEqual([unread.questions, unread.failed], [undefined, 'the directory weekly is a link to another place, or no directory'])
    await press({ do: 'restore', id: unread.id })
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

test('a Question rests and wakes, and the last one of a Schedule does not rest', linux, async (t) => {
  const { home, dir, files, put, press } = await site(t)
  put('a.yml')
  put('b.yml')
  put('broken.yml', '[')
  const move = (verb: string, file: string) => press({ do: verb, name: 'weekly', file })
  // Two begun at once: one of the two stays.
  const questions = createQuestions(createSchedules(home))
  const both = await Promise.allSettled([questions.move('weekly', 'a.yml', 'rest'), questions.move('weekly', 'b.yml', 'rest')])
  assert.deepEqual(
    both.map((one) => one.status),
    ['fulfilled', 'rejected'],
  )
  assert.match((await move('rest', 'b.yml')).body.refused, /the last Question of a Schedule cannot rest: pause the Schedule instead/)
  const rested = readdirSync(join(dir(), 'retired'))
  assert.equal(rested.length, 1)
  assert.equal((await move('wake', rested[0]!)).status, 200)
  assert.deepEqual(files(), ['a.yml', 'b.yml', 'broken.yml', 'retired'])
  assert.equal(readFileSync(join(dir(), rested[0]!), 'utf8'), admitted(rested[0]!))

  // Neither way over another file.
  put('retired/a.yml', 'title: an older one\n')
  for (const verb of ['rest', 'wake']) assert.match((await move(verb, 'a.yml')).body.refused, /there is a file of this name/)
  assert.equal(readFileSync(join(dir(), 'a.yml'), 'utf8'), admitted('a.yml'))
  assert.equal(readFileSync(join(dir(), 'retired', 'a.yml'), 'utf8'), 'title: an older one\n')
  // A resting one does not wake beside an active one of its title.
  put('retired/c.yml', admitted('a.yml'))
  const before = tree(home)
  assert.deepEqual((await move('wake', 'c.yml')).body, { refused: SAME_TITLE })
  assert.deepEqual(tree(home), before)
  // A wake and a new Question of one title, sent at once in either order, make one active Question.
  // The one looks for its title while the other moves or writes its file, where it begins some turns later.
  for (let n = 0; n < 20; n++) put(`other-${n}.yml`)
  for (const later of ['ask', 'wake'] as const)
    for (const turns of [0, 8, 16, 24, 32, 40, 60, 80]) {
      const title = `${later} ${turns}`
      put('retired/one.yml', admitted(title))
      const sends = { wake: () => questions.move('weekly', 'one.yml', 'wake'), ask: () => questions.ask(chosen({ title }), []) }
      const first = sends[later === 'ask' ? 'wake' : 'ask']()
      for (let n = 0; n < turns; n++) await setImmediate()
      const ends = await Promise.allSettled([first, sends[later]()])
      const active = files().filter((file) => file.endsWith('.yml') && readFileSync(join(dir(), file), 'utf8').startsWith(`title: ${title}\n`))
      assert.deepEqual([title, ends.filter(({ status }) => status === 'fulfilled').length, active.length], [title, 1, 1])
      for (const file of active) rmSync(join(dir(), file))
    }
  // A link stays where it is: a relative one would point elsewhere from retired/.
  symlinkSync('a.yml', join(dir(), 'link.yml'))
  assert.match((await move('rest', 'link.yml')).body.refused, /is a link/)
})

test('a press that a stop left halfway is done by the next one', linux, async (t) => {
  const { dir, files, put, press, hooks } = await site(t)
  put('a.yml')
  put('b.yml')
  hooks.step = (name) => {
    if (name === 'moved') throw new Error('stopped')
  }
  assert.equal((await press({ do: 'rest', name: 'weekly', file: 'a.yml' })).status, 422)
  assert.deepEqual([files(), readdirSync(join(dir(), 'retired'))], [['a.yml', 'b.yml', 'retired'], ['a.yml']])
  // The same file under both names is one Question, which wakes beside itself.
  hooks.step = undefined
  assert.equal((await press({ do: 'wake', name: 'weekly', file: 'a.yml' })).status, 200)
  assert.deepEqual([files(), readdirSync(join(dir(), 'retired'))], [['a.yml', 'b.yml', 'retired'], []])
  hooks.step = (name) => {
    if (name === 'moved') throw new Error('stopped')
  }
  assert.equal((await press({ do: 'rest', name: 'weekly', file: 'a.yml' })).status, 422)
  hooks.step = undefined
  assert.equal((await press({ do: 'rest', name: 'weekly', file: 'a.yml' })).status, 200)
  assert.deepEqual([files(), readdirSync(join(dir(), 'retired'))], [['b.yml', 'retired'], ['a.yml']])
})

test('a name from the page or the settings reaches no file outside the schedules of the Project, and no directory that is a link out', linux, async (t) => {
  const { home, dir, put, press, list } = await site(t)
  put('a.yml')
  put('b.yml')
  put('retired/r.yml')
  writeFileSync(join(home, 'projects', 'shop', 'outside.yml'), 'title: a@example.com\n')
  writeFileSync(join(dir(), 'note.txt'), 'x')
  const before = tree(home)
  for (const file of ['../../outside.yml', '..', 'retired/r.yml', join(home, 'projects', 'shop', 'outside.yml'), 'note.txt', 'none.yml', 7]) {
    for (const verb of ['rest', 'wake']) assert.equal((await press({ do: verb, name: 'weekly', file })).status, 422, `${verb} ${file}`)
  }
  for (const name of ['none', '../weekly', '.']) {
    assert.match((await list(name)).failed, /no Schedule of this name/)
    assert.equal((await press({ do: 'rest', name, file: 'a.yml' })).status, 422, name)
  }
  assert.deepEqual(tree(home), before, 'no name moved a file')

  // Each directory on the way, in turn, a link to one elsewhere.
  const elsewhere = mkdtempSync(join(tmpdir(), 'system-ui-q-out-'))
  t.after(() => rmSync(elsewhere, { recursive: true, force: true }))
  for (const part of [
    ['projects'],
    ['projects', 'shop'],
    ['projects', 'shop', 'schedules'],
    ['projects', 'shop', 'schedules', 'weekly'],
    ['projects', 'shop', 'schedules', 'weekly', 'retired'],
  ]) {
    const path = join(home, ...part)
    const kept = join(elsewhere, 'kept')
    renameSync(path, kept)
    symlinkSync(kept, path)
    const held = tree(kept)
    const got = await list('weekly')
    assert.match(got.failed ?? '', /is a link/, part.join('/'))
    for (const body of [{ do: 'rest', name: 'weekly', file: 'a.yml' }, { do: 'wake', name: 'weekly', file: 'r.yml' }, chosen()])
      assert.match((await press(body)).body.refused ?? '', /is a link/, `${part.join('/')} ${body.do}`)
    assert.deepEqual(tree(kept), held, part.join('/'))
    rmSync(path)
    renameSync(kept, path)
  }
  // A link that stays below the schedules of the Project is followed.
  renameSync(dir(), dir('shared'))
  symlinkSync('shared', dir())
  assert.equal((await list('weekly')).questions.length, 2, 'a link within the schedules')

  // A name or a Project of the settings that would lead out.
  for (const [from, to] of [
    ['name: weekly', 'name: "../../../out"'],
    ['name: weekly\n        project: shop', 'name: weekly\n        project: ".."'],
  ] as const) {
    const { home, press, list } = await site(t, SETTINGS.replace(from, to))
    mkdirSync(join(home, 'out'))
    writeFileSync(join(home, 'out', 'a.yml'), 'title: a@example.com\n')
    const name = to.includes('out') ? '../../../out' : 'weekly'
    const before = tree(home)
    assert.match((await list(name)).failed ?? '', /(name must be|project must be)/, to)
    for (const body of [{ do: 'rest', name, file: 'a.yml' }, chosen({ schedule: name, project: to.includes('.."') && !to.includes('out') ? '..' : 'shop' })])
      assert.match((await press(body)).body.refused ?? '', /(name must be|project must be)/, `${to} ${body.do}`)
    assert.deepEqual(tree(home), before, to)
  }
})

test('the server takes a Question, a rest and a wake only with the setting, the login, the origin and the token', linux, async (t) => {
  const { home, put, press, port, token } = await site(t)
  put('a.yml')
  put('b.yml')
  put('retired/r.yml')
  const before = tree(home)
  const bodies = [chosen(), fresh(), { do: 'rest', name: 'weekly', file: 'a.yml' }, { do: 'wake', name: 'weekly', file: 'r.yml' }]
  for (const body of bodies) {
    for (const [headers, status, more] of refusals(token))
      assert.equal((await press({ ...body, ...more }, headers)).status, status, JSON.stringify([body.do, headers, more]))
  }
  for (const options of [{}, { schedules: createSchedules(home), platform: 'darwin' as const }]) {
    const off = await served(t, options)
    for (const body of bodies) assert.equal((await ask(off.port, '/schedule', WRITER, JSON.stringify({ token, ...body }))).status, 405)
  }
  assert.deepEqual(tree(home), before)
  // Without the setting no Question is shown either.
  const off = await served(t, {})
  assert.equal((await ask(off.port, '/questions.json?schedule=weekly', READER)).status, 404)
  assert.equal((await ask(port, '/questions.json?schedule=weekly', { Host: PAGE })).status, 403)
})

test('a long brief is taken whole, without its carriage returns, and one over the limit of a request is not', linux, async (t) => {
  const { dir, files, press } = await site(t)
  assert.equal((await press(chosen({ goal: 'one\r\ntwo\rthree'.padEnd(20_000, 'x'), context: 'é'.repeat(20_000) }))).status, 200, 'a long brief')
  const { goal, context } = parse(readFileSync(join(dir(), files()[0]!), 'utf8'))
  assert.deepEqual([goal, context], ['one\ntwo\nthree'.padEnd(19_999, 'x'), 'é'.repeat(20_000)])
  assert.equal((await press(chosen({ goal: 'x'.repeat(600_000) }))).status, 400, 'over the limit')
})

test('the same brief sent again adds nothing twice, and is answered as the first press, for a chosen and for a new Schedule', linux, async (t) => {
  const { home, files, put, press, settingsText } = await site(t)
  put('a.yml')
  const first = await press(chosen())
  const again = await press(chosen())
  assert.deepEqual([again.status, again.body], [200, first.body])
  assert.deepEqual(files(), ['a.yml', 'which-retry-method-suits-us.yml'])

  const one = await press(fresh({ title: 'Another' }))
  const written = settingsText()
  // The Host has a state file of it by now.
  mkdirSync(join(home, 'schedules'))
  writeFileSync(join(home, 'schedules', 'retries.json'), '{}')
  const two = await press(fresh({ title: 'Another' }))
  assert.deepEqual([two.status, two.body], [200, one.body])
  assert.deepEqual([files('retries'), settingsText()], [['another.yml'], written])
  // Another brief, or the same with another entry, is a new Schedule of a name that is taken.
  for (const body of [fresh({ title: 'Another', goal: 'Another.' }), fresh({ title: 'Another' }, { at: 'daily' })])
    assert.match((await press(body)).body.refused, /name: the settings have a Schedule of this name/)
  assert.deepEqual([files('retries'), settingsText()], [['another.yml'], written])
})

test('a write of the settings that is refused leaves no file of this press and no directory it made, and takes no other', linux, async (t) => {
  const { home, dir, put, press, hooks } = await site(t)
  const settings = join(home, 'cordis.patch.yml')
  const meanwhile = () => {
    hooks.step = (name) => {
      if (name === 'settings') writeFileSync(settings, `${SETTINGS}# more\n`)
    }
  }
  const refusedAndAsBefore = async (why: RegExp) => {
    const before = tree(home)
    const directories = () => readdirSync(home, { recursive: true, encoding: 'utf8' }).sort()
    const held = directories()
    assert.match((await press(fresh())).body.refused, why)
    const now = tree(home)
    delete now['cordis.patch.yml'], delete before['cordis.patch.yml']
    assert.deepEqual([now, directories()], [before, held], String(why))
    writeFileSync(settings, SETTINGS)
  }
  // Changed meanwhile, with no directory there yet.
  meanwhile()
  await refusedAndAsBefore(/changed by somebody else/)
  assert.ok(!existsSync(join(home, 'projects')))
  // A file of somebody else, one of the same brief that a stopped press left, and one that appears during the press stay.
  hooks.step = undefined
  put('theirs.yml', 'title: theirs\n', 'retries')
  meanwhile()
  await refusedAndAsBefore(/changed by somebody else/)
  const wrote = hooks.step!
  hooks.step = (name) => {
    if (name === 'settings') put('late.yml', 'title: late\n', 'retries'), wrote(name)
  }
  assert.match((await press(fresh())).body.refused, /changed by somebody else/)
  assert.deepEqual(readdirSync(dir('retries')).sort(), ['late.yml', 'theirs.yml'])
  writeFileSync(settings, SETTINGS)
  hooks.step = undefined
  assert.equal((await press(fresh())).status, 200)
  writeFileSync(settings, SETTINGS)
  meanwhile()
  await refusedAndAsBefore(/changed by somebody else/)
  const file = join(dir('retries'), 'which-retry-method-suits-us.yml')
  assert.ok(existsSync(file), 'a file that was there before the press stays')
  // Somebody else put another file under the name of this press's one.
  rmSync(file)
  writeFileSync(settings, SETTINGS)
  hooks.step = (name) => {
    if (name === 'settings') put('other.tmp', 'title: theirs\n', 'retries'), renameSync(join(dir('retries'), 'other.tmp'), file), wrote(name)
  }
  assert.match((await press(fresh())).body.refused, /changed by somebody else/)
  assert.equal(readFileSync(file, 'utf8'), 'title: theirs\n')
  // Somebody else wrote this very entry meanwhile: the Schedule is there, and keeps its Question.
  rmSync(file)
  writeFileSync(settings, SETTINGS)
  const taken = SETTINGS.replace(
    '# after the list\n',
    '      - { name: retries, project: shop, workflow: research, at: "*-*-* 0/3:00:00" }\n# after the list\n',
  )
  hooks.step = (name) => {
    if (name === 'settings') writeFileSync(settings, taken)
  }
  assert.match((await press(fresh())).body.refused, /changed by somebody else/)
  assert.ok(existsSync(file))
  writeFileSync(settings, SETTINGS)
  // Too large with the entry, and not writable.
  rmSync(dir('retries'), { recursive: true })
  hooks.step = undefined
  writeFileSync(settings, `${SETTINGS}#${'x'.repeat(1024 * 1024 - SETTINGS.length - 3)}\n`)
  await refusedAndAsBefore(/would be over 1 MiB/)
  const locked = join(home, 'locked')
  mkdirSync(locked)
  renameSync(settings, join(locked, 'settings.yml'))
  symlinkSync('locked/settings.yml', settings)
  chmodSync(locked, 0o500)
  try {
    if (process.getuid!() !== 0) assert.match((await press(fresh())).body.refused, /could not be written \(EACCES\)/)
    assert.ok(!existsSync(dir('retries')))
  } finally {
    chmodSync(locked, 0o700)
  }
})

test('a Question rests only beside one that the Host would admit for the Workflow of the Schedule', linux, async (t) => {
  const { dir, put, press } = await site(t)
  put('a.yml')
  symlinkSync('a.yml', join(dir(), 'link.yml'))
  symlinkSync('link.yml', join(dir(), 'link-2.yml'))
  put('short.yml', 'title: only a title\n')
  put('lines.yml', `title: |\n  two\n  lines\ngoal: g\ndecides: d\nevidence: e\n`)
  put('more.yml', `${admitted('more')}other: x\n`)
  const rest = () => press({ do: 'rest', name: 'weekly', file: 'a.yml' })
  assert.match((await rest()).body.refused, /the last Question of a Schedule cannot rest/)
  put('b.yml')
  assert.equal((await rest()).status, 200)
  // The round of the Schedule is part of what is admitted.
  const sorting = await site(t, SETTINGS.replace('at: weekly   # on Monday\n', 'at: weekly\n        round: 7\n'))
  sorting.put('a.yml')
  sorting.put('b.yml')
  assert.equal((await sorting.press({ do: 'rest', name: 'weekly', file: 'a.yml' })).status, 200)
  // A Task of `sort` has other fields than one of `research`, and no round.
  const brief = 'title: t\ngoal: g\nknown: k\nresults: r\n'
  for (const [round, taken] of [
    ['', 200],
    ['\n        round: 7', 422],
  ] as const) {
    const other = await site(t, SETTINGS.replace('workflow: research\n        at: weekly   # on Monday\n', `workflow: sort\n        at: weekly${round}\n`))
    other.put('a.yml')
    other.put('b.yml')
    const move = () => other.press({ do: 'rest', name: 'weekly', file: 'a.yml' })
    assert.equal((await move()).status, 422, 'a brief of research is none of sort')
    other.put('c.yml', brief)
    assert.equal((await move()).status, taken, round)
  }
})
