/** The Questions of the dashboard: adding one, to a Schedule or with a new one, and resting and waking them. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { request as httpRequest, type OutgoingHttpHeaders } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, test, type TestContext } from 'node:test'
import { setImmediate, setTimeout as sleep } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import { localCalendar, type Calendar } from '@system/schedule/calendar'
import { questionEntries } from '@system/api/questions'
import { call, socketPath } from '@system/api/socket'
import { parse } from 'yaml'
import { createQuestions } from '../src/questions.ts'
import { hostSession } from '../src/read.ts'
import { createSchedules } from '../src/schedules.ts'
import { createUi, type Options } from '../src/server.ts'
import { hostStatus, researchList, status, workerList, workList, workShow } from './support/answers.ts'

const LOGIN = 'a@example.com'
const PAGE = 'machine.example.ts.net'
const READER = { 'Tailscale-User-Login': LOGIN, Host: PAGE }
const WRITER = { ...READER, 'X-Forwarded-Host': PAGE, Origin: `https://${PAGE}`, 'content-type': 'application/json' }
const linux = { skip: process.platform !== 'linux' && 'a port writes on Linux alone' }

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

const BRIEF = { title: 'Which retry method suits us?', goal: 'Open the manuals.', decides: 'The retry method.', evidence: 'Manuals count.', context: 'This brief is complete.', constraints: 'At most 700 words.\n\n  Cite what you opened.  ' }

/** Every file and link below a directory, with what it holds. */
function tree(directory: string): Record<string, string> {
  return Object.fromEntries(readdirSync(directory, { recursive: true, encoding: 'utf8' }).sort().flatMap((name) => {
    const stat = lstatSync(join(directory, name))
    return stat.isSymbolicLink() ? [[name, 'a link']] : stat.isFile() ? [[name, readFileSync(join(directory, name), 'utf8')]] : []
  }))
}

const ask = (port: number, path: string, headers: OutgoingHttpHeaders, body?: string) => new Promise<{ status: number; body: any }>((done, failed) => {
  httpRequest({ host: '127.0.0.1', port, path, method: body === undefined ? 'GET' : 'POST', headers, agent: false }, (answer) => {
    let text = ''
    answer.setEncoding('utf8').on('data', (chunk) => (text += chunk)).on('end', () => done({ status: answer.statusCode!, body: text.startsWith('{') ? JSON.parse(text) : text }))
  }).on('error', failed).end(body)
})

/** A page over a port of its own, and its presses. */
async function served(t: TestContext, options: Partial<Options>) {
  const ui = createUi({ open: () => ({ ask: async () => { throw new Error('no Host') }, close: async () => {} }), allow: LOGIN, ...options })
  await new Promise<void>((done) => ui.listen(0, '127.0.0.1', done))
  t.after(() => void ui.close())
  const port = (ui.address() as AddressInfo).port
  const token: string = (await ask(port, '/view.json', READER)).body.settings?.token
  const press = (body: object, headers: OutgoingHttpHeaders = WRITER) => ask(port, '/schedule', headers, JSON.stringify({ token, ...body }))
  const list = async (schedule: string) => (await ask(port, `/questions.json?schedule=${encodeURIComponent(schedule)}`, READER)).body
  return { port, token, press, list }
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

/** A Host that lists the Project shop. */
const answers: Record<string, () => unknown> = { status, 'host.status': hostStatus, 'worker.list': workerList, 'research.list': researchList, 'work.list': workList, 'work.show': () => workShow('w', []), 'todo.list': () => ({ project: 'shop', items: [], doneEarlier: 0 }) }
const listing = () => ({ ask: async (op: string) => answers[op]!() as never, close: async () => {} })

/** A brief that the Host admits. */
const admitted = (title: string) => `title: ${title}\ngoal: g\ndecides: d\nevidence: e\n`

async function site(t: TestContext, settings = SETTINGS, elapses?: Calendar) {
  const at = home(settings)
  const hooks: { step?: (name: string) => void; now?: string } = {}
  const calendar = async (expression: string) => {
    if (expression.includes('wrong')) throw new Error('Failed to parse calendar specification')
    return 'Next elapse: Mon 2026-01-19 00:00:00 UTC\n'
  }
  const schedules = createSchedules(at, { calendar: elapses ?? calendar, now: () => Date.parse(hooks.now ?? '2026-01-15T08:00:00Z'), step: (name) => hooks.step?.(name) })
  const dir = (schedule = 'weekly', project = 'shop') => join(at, 'projects', project, 'schedules', schedule)
  /** A Question file, or any other, in the directory of a Schedule. */
  const put = (name: string, text = admitted(name), schedule = 'weekly', project = 'shop') => {
    mkdirSync(join(dir(schedule, project), name, '..'), { recursive: true })
    writeFileSync(join(dir(schedule, project), name), text)
  }
  const settingsText = () => readFileSync(join(at, 'cordis.patch.yml'), 'utf8')
  const files = (schedule = 'weekly') => readdirSync(dir(schedule)).sort()
  return { home: at, hooks, dir, put, settingsText, files, ...await served(t, { schedules, open: listing }) }
}

const chosen = (more: object = {}) => ({ do: 'ask', project: 'shop', schedule: 'weekly', ...BRIEF, ...more })
const fresh = (more: object = {}, added: object = {}) => ({ do: 'ask', project: 'shop', added: { name: 'retries', at: '*-*-* 0/3:00:00', ...added }, ...BRIEF, ...more })
const TASK = { ...BRIEF, constraints: ['At most 700 words.', 'Cite what you opened.'] }
const sameTitle = (schedule: string) => `title: the Schedule ${schedule} of this Project has another Question, active or resting, of this title: choose another title`
const SAME_TITLE = sameTitle('weekly')

test('a Question added on the page, in a chosen Schedule and in a new one, is admitted by a real Host', { timeout: 300_000, ...linux }, async (t) => {
  const at = home('')
  const fake = (name: string) => resolve(import.meta.dirname, '../../runtime/tests/fixtures', name)
  writeFileSync(join(at, '.credentials.yaml'), 'version: 1\nrefs:\n  TEST: stand-in\n', { mode: 0o600 })
  mkdirSync(join(at, 'accounts', 'codex', '1'), { recursive: true })
  writeFileSync(join(at, 'accounts', 'codex', '1', 'auth.json'), '{}')
  writeFileSync(join(at, 'cordis.patch.yml'), `- id: work
  config: { workspaces: [{ name: P, path: ${JSON.stringify(at)}, check: { name: unused, run: 'true' } }] }
- id: claude-code
  config: { command: ${JSON.stringify(fake('fake-claude.mjs'))}, root: ${JSON.stringify(join(at, 'attempts'))}, accounts: [{ ref: claude-code/1, tokenRef: TEST, capabilities: [research.investigate, research.synthesis] }] }
- id: codex
  config: { command: ${JSON.stringify(fake('fake-codex.mjs'))}, root: ${JSON.stringify(join(at, 'attempts'))}, accounts: [{ ref: codex/1, capabilities: [research.investigate] }] }
- id: schedule
  config:
    schedules:
      - { name: chosen, project: P, workflow: research, at: '*:*:0/2' }
`)
  const child = spawn(process.execPath, [resolve(import.meta.dirname, '../../host/bin/host.ts'), 'serve'], { env: { ...process.env, SYSTEM_HOME: at, DSH_HOME: at }, stdio: ['ignore', 'pipe', 'pipe'] })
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
  assert.deepEqual([titles.get(admitted.get('chosen')!), titles.get(admitted.get('brand-new')!)], ['In a chosen Schedule', 'In a new Schedule'], JSON.stringify((await call(socketPath(at), 'host.status', {})).schedules))
})

test('a brief or a new Schedule that the Host would refuse writes nothing and names the field', linux, async (t) => {
  const { home, press } = await site(t)
  // What a Schedule of this name left, when its entry was taken out of the settings by hand.
  mkdirSync(join(home, 'schedules'))
  writeFileSync(join(home, 'schedules', 'gone.json'), '{}')
  const before = tree(home)
  const paused = await press({ do: 'pause', name: 'sorting' })
  assert.equal(paused.status, 200)
  const after = tree(home)
  assert.notDeepEqual(after, before)
  for (const [body, why] of [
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
  ] as const) {
    const answer = await press(body)
    assert.equal(answer.status, 422, JSON.stringify(body).slice(0, 200))
    assert.match(answer.body.refused, why, JSON.stringify(body).slice(0, 200))
    assert.deepEqual(tree(home), after, String(why))
  }
  // A name without such a file is free, beside the others.
  assert.equal((await press(fresh())).status, 200)
})

test('a Project that the settings name no workspace for gets no new Schedule, and a sort Schedule no research Question', linux, async (t) => {
  const settings = SETTINGS.replace('      - { path: /srv/library }\n', '').replace('- { name: sorting, project: shop', '- { name: sorting, project: library')
  const { home, press } = await site(t, settings)
  const before = tree(home)
  for (const [body, why] of [[fresh({ project: 'library' }), /project: library is not a workspace/], [chosen({ project: 'library', schedule: 'sorting' }), /only a research Schedule/]] as const) {
    assert.match((await press(body)).body.refused, why)
    assert.deepEqual(tree(home), before)
  }
})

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
  const both = await Promise.allSettled(['One.', 'Two.'].map((goal) => questions.ask({ project: 'shop', schedule: 'weekly', ...BRIEF, title: 'At once', goal }, [])))
  assert.deepEqual(both.map((one) => one.status), ['fulfilled', 'rejected'])
  assert.deepEqual(files().filter((name) => name.startsWith('at-once')), ['at-once.yml'])
  rmSync(join(dir(), 'at-once.yml'))
  // Also of a new Schedule whose directory holds it, with a round that the page's own list refuses.
  mkdirSync(dir('retries'), { recursive: true })
  writeFileSync(join(dir('retries'), 'older.yml'), `${admitted('Held')}round: 3\n`)
  assert.equal((await press(fresh({ title: 'Held' }))).body.refused, sameTitle('retries'))
  assert.deepEqual(readdirSync(dir('retries')), ['older.yml'])
  assert.equal(settingsText(), SETTINGS)

  // While it is written no name ends in .yml but those of whole files; a file that appears under the name stays.
  let seen: string[] = []
  hooks.step = (name) => { if (name === 'question') { seen = files(); put('cau-hoi-do-dai.yml', 'title: theirs\n') } }
  await press(chosen({ title: 'Câu hỏi: độ dài?' }))
  assert.deepEqual(seen.filter((name) => name.endsWith('.yml')), ['which-retry-method-suits-us-3.yml', 'which-retry-method-suits-us.yml'])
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
    ['retired/x.yml', 'weekly', 'shop', true], ['x.yml', 'sorting', 'shop', true], ['retired/x.yml', 'sorting', 'shop', true],
    // A Schedule that the settings do not hold now, as a paused one.
    ['x.yml', 'aside', 'shop', true], ['x.yml', 'weekly', 'library', false],
  ] as const) {
    rmSync(join(home, 'projects'), { recursive: true, force: true })
    put('stays.yml')
    put('active.yml', admitted('active'))
    put('retired/rests.yml', admitted('rests'))
    // No directory of a Schedule, and one that leads out: neither holds up the press.
    writeFileSync(join(dir(), '..', 'note.txt'), '')
    symlinkSync(join(home, 'elsewhere'), dir('out'))
    for (const [title, body] of [['new', chosen({ title: 'new' })], ['rests', { do: 'wake', name: 'weekly', file: 'rests.yml' }], ['active', { do: 'rest', name: 'weekly', file: 'active.yml' }]] as const) {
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
  assert.equal((await press(chosen({ title: 'New' , goal: 'Another.' }))).status, 422)
})

test('a directory of another Schedule that the page may not open holds up no press, and what it may open there counts', { skip: linux.skip || (process.getuid?.() === 0 && 'root opens every directory') }, async (t) => {
  const { dir, put, press } = await site(t)
  put('stays.yml')
  put('x.yml', admitted('held'), 'sorting')
  put('retired/x.yml', admitted('rests there'), 'sorting')
  const got: Record<string, unknown> = {}
  // Closed, one that gives its names and nothing in it, and one whose resting Questions are closed.
  for (const [what, closed, mode] of [['closed', dir('sorting'), 0o000], ['names only', dir('sorting'), 0o400], ['retired closed', join(dir('sorting'), 'retired'), 0o000]] as const) {
    put('rests.yml', admitted(`rests, ${what}`))
    put('retired/wakes.yml', admitted(`wakes, ${what}`))
    chmodSync(closed, mode)
    try {
      for (const body of [chosen({ title: `new, ${what}` }), { do: 'rest', name: 'weekly', file: 'rests.yml' }, { do: 'wake', name: 'weekly', file: 'wakes.yml' }]) got[`${what}: ${body.do}`] = (await press(body)).body.refused
      if (what === 'retired closed') assert.equal((await press(chosen({ title: 'held' }))).body.refused, sameTitle('sorting'))
    } finally {
      chmodSync(closed, 0o700)
      for (const file of ['wakes.yml', 'retired/rests.yml']) rmSync(join(dir(), file), { force: true })
    }
  }
  assert.deepEqual(got, Object.fromEntries(Object.keys(got).map((press) => [press, undefined])))
})

test('a press is refused with the name of the directory where the schedules/ of the Project cannot be listed', { skip: linux.skip || (process.getuid?.() === 0 && 'root opens every directory') }, async (t) => {
  const { home, dir, put, press } = await site(t)
  for (const name of ['a.yml', 'b.yml', 'retired/r.yml']) put(name)
  const before = tree(home)
  const got: unknown[] = []
  // Closed, one whose names cannot be read, and one that gives its names and nothing in it.
  for (const mode of [0o000, 0o300, 0o400]) {
    chmodSync(join(dir(), '..'), mode)
    try {
      for (const body of [chosen(), fresh(), { do: 'rest', name: 'weekly', file: 'a.yml' }, { do: 'wake', name: 'weekly', file: 'r.yml' }]) got.push((await press(body)).body.refused)
    } finally {
      chmodSync(join(dir(), '..'), 0o700)
    }
  }
  assert.deepEqual(got, Array(12).fill('the directory schedules of the Project shop cannot be listed (EACCES)'))
  assert.deepEqual(tree(home), before)
})

test('where the files are numbered the new one gets the number after the highest, also past the width', linux, async (t) => {
  const { files, put, press } = await site(t)
  put('02-b.yml')
  put('retired/07-old.yml')
  await press(chosen({ title: 'Next' }))
  assert.ok(files().includes('08-next.yml'), files().join())
  put('99-last.yml')
  for (const title of ['Over', 'And on']) await press(chosen({ title }))
  assert.deepEqual(files().filter((name) => name.endsWith('.yml')), ['02-b.yml', '08-next.yml', '99-last.yml', 'z100-over.yml', 'z101-and-on.yml'])
})

test('the answer counts the Questions that stand before the new one in the turn', linux, async (t) => {
  const { home, dir, put, press } = await site(t)
  for (const name of ['b.yml', 'd.yml', 'z.yml']) put(name)
  put('broken.yml', '[')
  assert.equal((await press(chosen({ title: 'm one' }))).body.before, 2, 'from the first, when none was asked')
  mkdirSync(join(home, 'schedules'))
  writeFileSync(join(home, 'schedules', 'weekly.json'), JSON.stringify({ next: 3, lastQuestion: 'd.yml' }))
  assert.equal((await press(chosen({ title: 'n two' }))).body.before, 1, 'after the one asked last: m-one')
  // m-one, n-two and z stand after the last; a, the first of the next round, stands before it.
  put('a.yml')
  assert.equal((await press(chosen({ title: 'c three' }))).body.before, 5)
  // The Host also asks a file the page does not read: one over 1 MiB, and a link out of the Schedules. No other entry.
  put('e-big.yml', `title: big\ngoal: ${'x'.repeat(1024 * 1024)}\n`)
  writeFileSync(join(home, 'out.yml'), 'title: out\n')
  symlinkSync(join(home, 'out.yml'), join(dir(), 'f-out.yml'))
  symlinkSync(home, join(dir(), 'g-directory.yml'))
  assert.equal((await press(chosen({ title: 'o four' }))).body.before, 4, 'e-big, f-out, m-one and n-two stand after d, the last asked')
})

test('a new Schedule is written after its Question, at the end of the list, with every other byte kept', linux, async (t) => {
  const { dir, files, press, settingsText, hooks } = await site(t)
  let atSettings: string[] | undefined
  hooks.step = (name) => { if (name === 'settings') { atSettings = files('retries'); throw new Error('stopped') } }
  assert.equal((await press(fresh())).status, 422)
  assert.deepEqual(atSettings, ['which-retry-method-suits-us.yml'])
  assert.equal(settingsText(), SETTINGS)
  hooks.step = undefined
  const answer = await press(fresh())
  assert.deepEqual(answer.body, { name: 'retries', at: '2026-01-19T00:00:00.000Z', before: 0 })
  assert.deepEqual(files('retries'), ['which-retry-method-suits-us.yml'], 'the Question of the stopped press is not written twice')
  assert.equal(settingsText(), SETTINGS.replace('# after the list\n', `      - name: retries\n        project: shop\n        workflow: research\n        at: "*-*-* 0/3:00:00"\n# after the list\n`))
  assert.deepEqual(parse(readFileSync(join(dir('retries'), files('retries')[0]!), 'utf8')), TASK)
})

test('a new Schedule goes into an empty list, and into a file of other line ends and none at its end', linux, async (t) => {
  const bare = '- id: work\n  config: { workspaces: [{ name: shop, path: /s }] }\n- id: schedule\n  config:\n    schedules: []'
  for (const [settings, expected] of [
    [bare, bare.replace(' []', '\n      - name: "true"\n        project: shop\n        workflow: research\n        at: daily')],
    [SETTINGS.replaceAll('\n', '\r\n'), SETTINGS.replace('# after the list\n', '      - name: "true"\n        project: shop\n        workflow: research\n        at: daily\n# after the list\n').replaceAll('\n', '\r\n')],
  ] as const) {
    const { press, settingsText } = await site(t, settings)
    const answer = await press(fresh({}, { name: 'true', at: 'daily' }))
    assert.equal(answer.status, 200, JSON.stringify(answer.body))
    assert.equal(settingsText(), expected)
  }
})

test('the list gives the Questions in the order they are asked, what is none with why, and the resting ones', linux, async (t) => {
  const { home, dir, put, list } = await site(t)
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
  assert.deepEqual(got.questions.map((one: any) => [one.file, one.title?.slice(0, 20), one.why?.replace(/ at line.*/, '')]), [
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
  ])
  assert.equal(got.questions[5].title.length, 301)
  assert.deepEqual(got.resting, [{ file: 'r.yml', title: 'rests' }])

  // What the list takes for a Question is what the Host takes, but for the link out, which the page does not read.
  const host: string[] = []
  for await (const one of questionEntries(dir(), parse)) if (one.refusal === undefined) host.push(one.file)
  assert.deepEqual(got.questions.filter((one: any) => one.title).map((one: any) => one.file), host.filter((file) => file !== 'e.yml' && file !== 'j.yml'))
})

test('the view gives each Schedule in use its Questions from the one after the last asked, round to that one, with when each comes and how long a round takes', linux, async (t) => {
  let calls = 0
  /** Every even hour, in UTC. */
  const even: Calendar = async (_, list) => {
    calls++
    const first = (Math.floor(Date.parse(list!.after) / 7_200_000) + 1) * 7_200_000
    return Array.from({ length: list!.count }, (_, n) => `Next elapse: Thu ${new Date(first + n * 7_200_000).toISOString().slice(0, 19).replace('T', ' ')} UTC\n`).join('')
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
  assert.deepEqual({ ...weekly, refused: weekly.refused.map(({ file }: { file: string }) => file) }, { name: 'weekly', questions: [{ title: 'a.yml' }, { title: 'b.yml' }, { title: 'd.yml' }], refused: ['c.yml'], resting: 2, every: 6 * 3_600_000 })
  assert.deepEqual(sorting, { name: 'sorting', questions: [{ title: 'only' }], refused: [], resting: 0, every: 2 * 3_600_000 })
  const asked = calls
  state('weekly', { lastQuestion: 'b.yml', at: 'weekly', nextAt: hour(10) })
  state('sorting', { lastQuestion: 'only.yml', at: 'weekly', nextAt: hour(10) })
  const [after, one] = await turns()
  assert.deepEqual([after.nextAt, after.questions], [hour(10), [{ title: 'd.yml', at: hour(10) }, { title: 'a.yml', at: hour(12) }, { title: 'b.yml', at: hour(14) }]])
  assert.deepEqual(one.questions, [{ title: 'only', at: hour(10) }], 'one Question comes again and again')
  assert.equal(calls, asked, 'the calendar is not asked again before its first time has passed')
  hooks.now = hour(10)
  assert.deepEqual((await turns()).map((x: { every: number }) => x.every / 3_600_000), [6, 2])
  assert.equal(calls, asked + 1, 'and once more for the cadence when it has')
  delete hooks.now
  // A stored time the calendar does not give tells that one alone; one that passed, or is of another cadence, tells none.
  for (const [more, at] of [[{ nextAt: hour(11) }, [hour(11), undefined, undefined]], [{ nextAt: '2026-01-15T07:00:00.000Z' }, [undefined, undefined, undefined]], [{ nextAt: hour(10), at: 'daily' }, [undefined, undefined, undefined]]] as const) {
    state('weekly', { lastQuestion: 'd.yml', at: 'weekly', ...more })
    assert.deepEqual((await turns())[0].questions.map((x: { title: string; at?: string }) => [x.title, x.at]), ['a.yml', 'b.yml', 'd.yml'].map((title, n) => [title, at[n]]))
  }
  // One the page does not read and the Host asks has its turn too.
  put('e-big.yml', `title: big\ngoal: ${'x'.repeat(1024 * 1024)}\n`)
  assert.deepEqual((await turns())[0].questions[0], { file: 'e-big.yml', why: 'is over 1 MiB' })
  // The Host asks one that it refuses again and again, so neither it nor any after it comes, and no round ends.
  state('weekly', { lastQuestion: 'e-big.yml', at: 'weekly', nextAt: hour(10) })
  put('b.yml', 'title: b\n')
  const { questions, every } = (await turns())[0]
  assert.deepEqual([questions, every], [[{ title: 'a.yml', at: hour(10) }, { title: 'b', why: 'the Host refuses it, and asks none after it: goal: missing; decides: missing; evidence: missing' }, { title: 'd.yml' }, { file: 'e-big.yml', why: 'is over 1 MiB' }], undefined])
  // Of more files than are read only the first has a time, and the rest are counted.
  put('b.yml')
  for (let n = 0; n < 200; n++) put(`f${String(n).padStart(3, '0')}.yml`)
  const many = (await turns())[0]
  assert.deepEqual([many.questions.length + many.refused.length, many.more, many.every], [200, 5, undefined])
  assert.deepEqual([many.questions[0], many.questions.filter((x: { at?: string }) => x.at).length], [{ title: 'f000.yml', at: hour(10) }, 1])
  rmSync(dir(), { recursive: true })
  symlinkSync(home, dir())
  assert.deepEqual((await turns())[0], { name: 'weekly', failed: 'the directory weekly is a link to another place, or no directory' })
})

test('how often a Question comes back is the average of the cadence over whole weeks, whatever the hour of the reading, and is left out where the calendar does not tell it', linux, async (t) => {
  let broken = false
  const calendar: Calendar = async (at, list) => {
    if (broken) throw new Error('no calendar')
    return localCalendar(Date.now)(at, list)
  }
  const { home, port, put, hooks } = await site(t, SETTINGS, calendar)
  /** The hours after which each Question comes back, of one Schedule with 2 Questions and one with 20. */
  const hours = async (two: string, twenty = two) => {
    writeFileSync(join(home, 'cordis.patch.yml'), SETTINGS.replace('at: weekly ', `at: '${two}' `).replace('workflow: sort, at: daily', `workflow: research, at: '${twenty}'`))
    return (await ask(port, '/view.json', READER)).body.settings.turns.map(({ every }: { every?: number }) => every && Math.round(every / 3_600_000))
  }
  for (let n = 0; n < 20; n++) put(`q${n + 10}.yml`, undefined, n < 2 ? 'weekly' : 'sorting')
  for (let n = 0; n < 2; n++) put(`r${n}.yml`, undefined, 'sorting')
  // 5 times a week, and 14 times a day. A Thursday in the daytime, one in the night, and a Monday between two of the five.
  for (const now of ['2026-01-15T10:30:00Z', '2026-01-15T23:30:00Z', '2026-01-19T09:30:00Z']) {
    hooks.now = now
    assert.deepEqual(await hours('Mon *-*-* 08..12:20:00', '*-*-* 09..22:00:00'), [67, 34], now)
  }
  // Less than weekly: over a year.
  assert.deepEqual(await hours('*-*-01 08:00:00'), [1460, 14600])
  // Too often for a whole week of times, and all its times on one day of the month.
  assert.deepEqual(await hours('*-*-* *:*:00', '*-*-01 *:*:00'), [undefined, undefined])
  // A calendar that failed is asked again after a minute, and not before.
  broken = true
  assert.deepEqual(await hours('*-*-* 00/2:00:00'), [undefined, undefined])
  broken = false
  hooks.now = '2026-01-19T09:30:59Z'
  assert.deepEqual(await hours('*-*-* 00/2:00:00'), [undefined, undefined])
  hooks.now = '2026-01-19T09:31:00Z'
  assert.deepEqual(await hours('*-*-* 00/2:00:00'), [4, 40])
})

test('a directory with very many files does not hold up the list', linux, async (t) => {
  const { put, list } = await site(t)
  for (let n = 0; n < 1000; n++) put(`q${String(n).padStart(4, '0')}.yml`)
  const got = await list('weekly')
  assert.deepEqual([got.questions.length, got.more, got.questions.at(-1).file], [200, 800, 'q0199.yml'])
})

test('a Question of very many keys does not hold up the page, and a key that stands twice refuses it as the Host does', linux, async (t) => {
  const { put, list } = await site(t)
  put('many.yml', `title: many\n${Array.from({ length: 30_000 }, (_, n) => `k${n}: 1\n`).join('')}`)
  put('twice.yml', 'title: a\nmore: { x: 1, x: 2 }\n')
  // The parser's check of keys looks through the keys before at each key: it is asked for none, however busy the machine.
  const require = createRequire(import.meta.resolve('yaml'))
  const includes = t.mock.method(require('./compose/util-map-includes.js') as { mapIncludes: (context: { options: { uniqueKeys?: unknown } }) => boolean }, 'mapIncludes')
  const got = await list('weekly')
  const many = includes.mock.calls.filter((call) => (call.arguments as unknown as [unknown, unknown[]])[1].length > 1000).map((call) => call.arguments[0].options.uniqueKeys)
  assert.ok(many.length >= 28_000, `${many.length}`)
  assert.equal(many.filter((unique) => unique !== false).length, 0)
  assert.deepEqual(got.questions, [{ file: 'many.yml', title: 'many' }, { file: 'twice.yml', why: 'is not YAML that can be read: DUPLICATE_KEY' }])
})

test('a directory of a Schedule that is a link to nothing is said to be one', linux, async (t) => {
  const { dir, list } = await site(t)
  mkdirSync(join(dir(), '..'), { recursive: true })
  symlinkSync('gone', dir())
  assert.match((await list('weekly')).failed, /is a link/)
})

test('a round of the Schedule refuses a Question that holds its own', linux, async (t) => {
  const { put, list } = await site(t, SETTINGS.replace('at: weekly   # on Monday\n', 'at: weekly\n        round: 7\n'))
  put('a.yml', 'title: a\nround: 3\n')
  assert.deepEqual((await list('weekly')).questions, [{ file: 'a.yml', why: "holds round beside the Schedule's round" }])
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
  assert.deepEqual(both.map((one) => one.status), ['fulfilled', 'rejected'])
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
  for (const later of ['ask', 'wake'] as const) for (const turns of [0, 8, 16, 24, 32, 40, 60, 80]) {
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
  hooks.step = (name) => { if (name === 'moved') throw new Error('stopped') }
  assert.equal((await press({ do: 'rest', name: 'weekly', file: 'a.yml' })).status, 422)
  assert.deepEqual([files(), readdirSync(join(dir(), 'retired'))], [['a.yml', 'b.yml', 'retired'], ['a.yml']])
  // The same file under both names is one Question, which wakes beside itself.
  hooks.step = undefined
  assert.equal((await press({ do: 'wake', name: 'weekly', file: 'a.yml' })).status, 200)
  assert.deepEqual([files(), readdirSync(join(dir(), 'retired'))], [['a.yml', 'b.yml', 'retired'], []])
  hooks.step = (name) => { if (name === 'moved') throw new Error('stopped') }
  assert.equal((await press({ do: 'rest', name: 'weekly', file: 'a.yml' })).status, 422)
  hooks.step = undefined
  assert.equal((await press({ do: 'rest', name: 'weekly', file: 'a.yml' })).status, 200)
  assert.deepEqual([files(), readdirSync(join(dir(), 'retired'))], [['b.yml', 'retired'], ['a.yml']])
})

test('a name from the page reaches no file outside the schedules of the Project, and no directory that is a link out', linux, async (t) => {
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
    assert.equal((await press({ do: 'rest', name, file: 'a.yml' })).status, 422)
  }
  assert.deepEqual(tree(home), before)

  // Each directory on the way, in turn, a link to one elsewhere.
  const elsewhere = mkdtempSync(join(tmpdir(), 'system-ui-q-out-'))
  t.after(() => rmSync(elsewhere, { recursive: true, force: true }))
  for (const part of [['projects'], ['projects', 'shop'], ['projects', 'shop', 'schedules'], ['projects', 'shop', 'schedules', 'weekly'], ['projects', 'shop', 'schedules', 'weekly', 'retired']]) {
    const path = join(home, ...part)
    const kept = join(elsewhere, 'kept')
    renameSync(path, kept)
    symlinkSync(kept, path)
    const held = tree(kept)
    const got = await list('weekly')
    assert.match(got.failed ?? '', /is a link/, part.join('/'))
    for (const body of [{ do: 'rest', name: 'weekly', file: 'a.yml' }, { do: 'wake', name: 'weekly', file: 'r.yml' }, chosen()]) assert.match((await press(body)).body.refused ?? '', /is a link/, `${part.join('/')} ${body.do}`)
    assert.deepEqual(tree(kept), held)
    rmSync(path)
    renameSync(kept, path)
  }
  // A link that stays below the schedules of the Project is followed.
  renameSync(dir(), dir('shared'))
  symlinkSync('shared', dir())
  assert.equal((await list('weekly')).questions.length, 2)
})

test('a name or Project of the settings that would lead out of the schedules is followed nowhere', linux, async (t) => {
  for (const [from, to] of [['name: weekly', 'name: "../../../out"'], ['name: weekly\n        project: shop', 'name: weekly\n        project: ".."']] as const) {
    const { home, press, list } = await site(t, SETTINGS.replace(from, to))
    mkdirSync(join(home, 'out'))
    writeFileSync(join(home, 'out', 'a.yml'), 'title: a@example.com\n')
    const name = to.includes('out') ? '../../../out' : 'weekly'
    const before = tree(home)
    assert.match((await list(name)).failed ?? '', /(name must be|project must be)/)
    for (const body of [{ do: 'rest', name, file: 'a.yml' }, chosen({ schedule: name, project: to.includes('..\"') && !to.includes('out') ? '..' : 'shop' })]) assert.match((await press(body)).body.refused ?? '', /(name must be|project must be)/)
    assert.deepEqual(tree(home), before)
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
    for (const [headers, status, more] of [
      [{ ...WRITER, 'Tailscale-User-Login': 'b@example.com' }, 403, {}],
      [{ ...WRITER, Origin: 'https://other.example.ts.net' }, 403, {}],
      [{ ...WRITER, 'content-type': 'text/plain' }, 400, {}],
      [WRITER, 403, { token: 'x'.repeat(token.length) }],
    ] as const) assert.equal((await press({ ...body, ...more }, headers)).status, status)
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

test('a long brief is taken, and one over the limit of a request is not', linux, async (t) => {
  const { press } = await site(t)
  assert.equal((await press(chosen({ goal: 'x'.repeat(20_000), context: 'é'.repeat(20_000) }))).status, 200)
  assert.equal((await press(chosen({ goal: 'x'.repeat(600_000) }))).status, 400)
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
  for (const body of [fresh({ title: 'Another', goal: 'Another.' }), fresh({ title: 'Another' }, { at: 'daily' })]) assert.match((await press(body)).body.refused, /name: the settings have a Schedule of this name/)
  assert.deepEqual([files('retries'), settingsText()], [['another.yml'], written])
})

test('a write of the settings that is refused leaves no file of this press and no directory it made, and takes no other', linux, async (t) => {
  const { home, dir, put, press, hooks } = await site(t)
  const settings = join(home, 'cordis.patch.yml')
  const meanwhile = () => { hooks.step = (name) => { if (name === 'settings') writeFileSync(settings, `${SETTINGS}# more\n`) } }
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
  hooks.step = (name) => { if (name === 'settings') put('late.yml', 'title: late\n', 'retries'), wrote(name) }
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
  hooks.step = (name) => { if (name === 'settings') put('other.tmp', 'title: theirs\n', 'retries'), renameSync(join(dir('retries'), 'other.tmp'), file), wrote(name) }
  assert.match((await press(fresh())).body.refused, /changed by somebody else/)
  assert.equal(readFileSync(file, 'utf8'), 'title: theirs\n')
  // Somebody else wrote this very entry meanwhile: the Schedule is there, and keeps its Question.
  rmSync(file)
  writeFileSync(settings, SETTINGS)
  const taken = SETTINGS.replace('# after the list\n', '      - { name: retries, project: shop, workflow: research, at: "*-*-* 0/3:00:00" }\n# after the list\n')
  hooks.step = (name) => { if (name === 'settings') writeFileSync(settings, taken) }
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

test('a title that begins with a number neither counts as a number nor makes one, and files numbered by hand go on', linux, async (t) => {
  const { dir, files, put, press } = await site(t)
  for (const title of ['2026 plans', 'Beta', '7']) await press(chosen({ title }))
  assert.deepEqual(files(), ['beta.yml', 'q-2026-plans.yml', 'q-7.yml'])
  // Numbered on purpose, with one digit: the new file is after the highest, and sorts after it.
  put('1-a.yml')
  await press(chosen({ title: 'After a' }))
  assert.deepEqual(files().filter((name) => /^\d/.test(name)), ['1-a.yml', '2-after-a.yml'])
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
  for (const [round, taken] of [['', 200], ['\n        round: 7', 422]] as const) {
    const other = await site(t, SETTINGS.replace('workflow: research\n        at: weekly   # on Monday\n', `workflow: sort\n        at: weekly${round}\n`))
    other.put('a.yml')
    other.put('b.yml')
    const move = () => other.press({ do: 'rest', name: 'weekly', file: 'a.yml' })
    assert.equal((await move()).status, 422, 'a brief of research is none of sort')
    other.put('c.yml', brief)
    assert.equal((await move()).status, taken, round)
  }
})

test('a brief keeps no carriage return', linux, async (t) => {
  const { dir, files, press } = await site(t)
  await press(chosen({ goal: 'one\r\ntwo\rthree' }))
  assert.equal(parse(readFileSync(join(dir(), files()[0]!), 'utf8')).goal, 'one\ntwo\nthree')
})

test('a work row that names no workspaces, and no work row, admit no new Schedule', linux, async (t) => {
  // The page offers those that do.
  assert.deepEqual(createSchedules(home(SETTINGS)).view().workspaces, ['shop', 'library'])
  for (const settings of [SETTINGS.replace(/    workspaces:\n(      .*\n)+/, '    slots: 2\n'), SETTINGS.replace(/- id: work\n[\s\S]*?\n\n/, '')]) {
    const { home, press } = await site(t, settings)
    assert.deepEqual(createSchedules(home).view().workspaces, [])
    const before = tree(home)
    assert.match((await press(fresh())).body.refused ?? '', /project: shop is not a workspace/, settings)
    assert.deepEqual(tree(home), before)
  }
})

test('a new Schedule whose directory already holds Questions is answered with how many are there', linux, async (t) => {
  const { dir, press } = await site(t)
  mkdirSync(dir('retries'), { recursive: true })
  writeFileSync(join(dir('retries'), 'a-older.yml'), 'title: a\n')
  writeFileSync(join(dir('retries'), 'z-later.yml'), 'title: z\n')
  writeFileSync(join(dir('retries'), 'broken.yml'), '- no map\n')
  assert.deepEqual((await press(fresh())).body, { name: 'retries', at: '2026-01-19T00:00:00.000Z', before: 1, there: 2 })
})
