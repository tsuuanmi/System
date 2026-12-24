/** The Questions of the dashboard: adding one, to a Schedule or with a new one, and resting and waking them. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { request as httpRequest, type OutgoingHttpHeaders } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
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

function home(t: TestContext, settings = SETTINGS) {
  const home = mkdtempSync(join(tmpdir(), 'system-ui-q-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  writeFileSync(join(home, 'cordis.patch.yml'), settings)
  return home
}

/** A Host that lists the Project shop. */
const answers: Record<string, () => unknown> = { status, 'host.status': hostStatus, 'worker.list': workerList, 'research.list': researchList, 'work.list': workList, 'work.show': () => workShow('w', []), 'todo.list': () => ({ project: 'shop', items: [], doneEarlier: 0 }) }
const listing = () => ({ ask: async (op: string) => answers[op]!() as never, close: async () => {} })

async function site(t: TestContext, settings = SETTINGS) {
  const at = home(t, settings)
  const hooks: { step?: (name: string) => void } = {}
  const calendar = async (expression: string) => {
    if (expression.includes('wrong')) throw new Error('Failed to parse calendar specification')
    return 'Next elapse: Mon 2026-01-19 00:00:00 UTC\n'
  }
  const schedules = createSchedules(at, { calendar, now: () => Date.parse('2026-01-15T08:00:00Z'), step: (name) => hooks.step?.(name) })
  const dir = (schedule = 'weekly', project = 'shop') => join(at, 'projects', project, 'schedules', schedule)
  /** A Question file, or any other, in the directory of a Schedule. */
  const put = (name: string, text = `title: ${name}\n`, schedule = 'weekly') => {
    mkdirSync(join(dir(schedule), name, '..'), { recursive: true })
    writeFileSync(join(dir(schedule), name), text)
  }
  const settingsText = () => readFileSync(join(at, 'cordis.patch.yml'), 'utf8')
  const files = (schedule = 'weekly') => readdirSync(dir(schedule)).sort()
  return { home: at, hooks, dir, put, settingsText, files, ...await served(t, { schedules, open: listing }) }
}

const chosen = (more: object = {}) => ({ do: 'ask', project: 'shop', schedule: 'weekly', ...BRIEF, ...more })
const fresh = (more: object = {}, added: object = {}) => ({ do: 'ask', project: 'shop', added: { name: 'retries', at: '*-*-* 0/3:00:00', ...added }, ...BRIEF, ...more })
const TASK = { ...BRIEF, constraints: ['At most 700 words.', 'Cite what you opened.'] }

test('a Question added on the page, in a chosen Schedule and in a new one, is admitted by a real Host', { timeout: 180_000, ...linux }, async (t) => {
  const at = home(t, '')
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

  // The same title again, also when the first one rests, and with the mode of its neighbours.
  chmodSync(file, 0o640)
  await press(chosen({ goal: 'Another.' }))
  mkdirSync(join(dir(), 'retired'))
  renameSync(join(dir(), 'which-retry-method-suits-us-2.yml'), join(dir(), 'retired', 'which-retry-method-suits-us-2.yml'))
  await press(chosen({ goal: 'A third.', context: '', constraints: ' \n' }))
  assert.deepEqual(files(), ['retired', 'which-retry-method-suits-us-3.yml', 'which-retry-method-suits-us.yml'])
  assert.deepEqual(parse(readFileSync(file, 'utf8')), TASK)
  assert.equal(statSync(join(dir(), 'which-retry-method-suits-us-3.yml')).mode & 0o777, 0o640)
  assert.deepEqual(Object.keys(parse(readFileSync(join(dir(), 'which-retry-method-suits-us-3.yml'), 'utf8'))), ['title', 'goal', 'decides', 'evidence'])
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
  const { home, put, press } = await site(t)
  for (const name of ['b.yml', 'd.yml', 'z.yml']) put(name)
  put('broken.yml', '[')
  assert.equal((await press(chosen({ title: 'm one' }))).body.before, 2, 'from the first, when none was asked')
  mkdirSync(join(home, 'schedules'))
  writeFileSync(join(home, 'schedules', 'weekly.json'), JSON.stringify({ next: 3, lastQuestion: 'd.yml' }))
  assert.equal((await press(chosen({ title: 'n two' }))).body.before, 1, 'after the one asked last: m-one')
  // m-one, n-two and z stand after the last; a, the first of the next round, stands before it.
  put('a.yml')
  assert.equal((await press(chosen({ title: 'c three' }))).body.before, 5)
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
  const start = performance.now()
  const got = await list('weekly')
  assert.ok(performance.now() - start < 4_000, `${performance.now() - start} ms`)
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
  assert.equal(readFileSync(join(dir(), rested[0]!), 'utf8'), `title: ${rested[0]}\n`)

  // Neither way over another file.
  put('retired/a.yml', 'title: an older one\n')
  for (const verb of ['rest', 'wake']) assert.match((await move(verb, 'a.yml')).body.refused, /there is a file of this name/)
  assert.equal(readFileSync(join(dir(), 'a.yml'), 'utf8'), 'title: a.yml\n')
  assert.equal(readFileSync(join(dir(), 'retired', 'a.yml'), 'utf8'), 'title: an older one\n')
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
