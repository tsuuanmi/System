/** `schedule.list`, `schedule.change` and `question.change`: on a real Host in a home of its own, but for what two writes at once do. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, describe, test, type TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { ApiError, type Input, type Result } from '@system/api'
import { call, request, socketPath } from '@system/api/socket'
import { scheduleOperations } from '@system/schedule/operations'

const launcher = resolve(import.meta.dirname, '..', 'bin', 'host.ts')
const EMAIL = 'ann@example.com'
const EVERY_2_S = '*-*-* *:*:0/2'

/** The directories go after all tests, when no Host writes in them any more. */
const dirs: string[] = []
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })))

/** `more` stands at the end of the list of Schedules. The one that is there has no Question, so it asks nothing and says so at each of its times. */
const settingsOf = (home: string, more = '') => `# Of ${EMAIL}.
- id: machines
  config: { names: [laptop] }
- id: work   # the shop
  config: { workspaces: [{ path: ${join(home, 'shop')}, check: { name: check, run: 'true' } }] }
- id: schedule
  config:
    schedules:
      # The beat.
      - name:   beat
        project: shop
        workflow: research
        at: '${EVERY_2_S}'   # often
${more}
      # Of no entry.

# The end, without an end of line.`

const task = (title: string) => ({ title, goal: 'Know it: # all of it.', decides: 'Whether to go on.', evidence: 'A source.' })

function site(more?: string) {
  const home = mkdtempSync(join(tmpdir(), 'system-schedule-operations-'))
  dirs.push(home)
  const file = join(home, 'cordis.patch.yml')
  writeFileSync(file, settingsOf(home, more))
  return { home, file, text: () => readFileSync(file, 'utf8'), questions: (name: string) => join(home, 'projects', 'shop', 'schedules', name) }
}

async function serve(t: TestContext, home: string) {
  const { DSH_HOME: _dsh, ...env } = process.env
  const child = spawn(process.execPath, [launcher, 'serve'], { env: { ...env, SYSTEM_HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] })
  const exited = new Promise<number | null>((done) => child.once('exit', done))
  t.after(() => (child.kill('SIGKILL'), exited))
  let said = ''
  child.stderr.setEncoding('utf8').on('data', (text) => (said += text))
  await new Promise<void>((listening, failed) => {
    child.stdout.once('data', () => listening())
    void exited.then((code) => failed(new Error(`the Host ended with ${code}: ${said}`)))
  })
}

async function until(what: string, holds: () => unknown) {
  // The limit ends only a hang.
  for (const end = Date.now() + 120_000; !(await holds()); await sleep(50)) assert.ok(Date.now() < end, what)
}

/** Every file, directory and link of a home that an operation could write, with what it holds. */
function held(home: string): string[] {
  const entries = (path: string): string[] =>
    readdirSync(join(home, path), { withFileTypes: true }).flatMap((entry) => {
      const at = join(path, entry.name)
      return entry.isDirectory() ? [at, ...entries(at)] : [`${at}: ${entry.isFile() ? readFileSync(join(home, at), 'utf8') : 'a link'}`]
    })
  return [readFileSync(join(home, 'cordis.patch.yml'), 'utf8'), ...['projects', 'outside'].filter((one) => existsSync(join(home, one))).flatMap(entries)]
}

describe('the operations of Schedules', { concurrency: true }, () => {
  test('a Schedule and its Questions are made, changed, paused, taken up, rested and deleted in the running Host, and each write leaves every other byte of the settings', {
    timeout: 300_000,
  }, async (t) => {
    const { home, text, questions } = site()
    await serve(t, home)
    const of = { project: 'shop', name: 'often' }
    const change = (fields: Omit<Input<'schedule.change'>, 'project' | 'name'>) => call(socketPath(home), 'schedule.change', { ...of, ...fields })
    const question = (file: string, fields: Partial<Input<'question.change'>>) =>
      call(socketPath(home), 'question.change', { project: 'shop', schedule: 'often', file, ...fields })
    const listed = async () => (await call(socketPath(home), 'schedule.list', { project: 'shop' })).schedules.find(({ name }) => name === 'often')
    const told = async () => (await call(socketPath(home), 'host.status', {})).schedules.find(({ name }) => name === 'often')
    const state = (name = 'often') => readFileSync(join(home, 'schedules', `${name}.json`), 'utf8')
    /** The settings with these lines of the Schedule. */
    const withLines = (...lines: string[]) =>
      settingsOf(home).replace(
        '# often\n',
        `# often\n${['- name: often', '  project: shop', '  workflow: research', ...lines.map((line) => `  ${line}`)].map((line) => `      ${line}\n`).join('')}`,
      )

    assert.deepEqual((await change({ at: '2099-01-01 00:00:00', paused: true })).schedule, {
      ...of,
      workflow: 'research',
      at: '2099-01-01 00:00:00',
      paused: true,
    })
    assert.equal(text(), withLines('at: 2099-01-01 00:00:00', 'paused: true'))
    assert.deepEqual(await question('b--two.yml', { task: task(`Two, for ${EMAIL}?`) }), {
      project: 'shop',
      schedule: 'often',
      file: 'b--two.yml',
      resting: false,
    })
    await question('a--one.yml', { task: task('One, wrongly?') })
    await question('a--one.yml', { task: task('One?') })
    await change({ paused: false, reports: 3, tier: 'economy' })
    assert.equal(text(), withLines('at: 2099-01-01 00:00:00', 'reports: 3', 'tier: economy'))
    await until('the Host takes the Schedule', async () => (await told())?.nextAt)
    assert.match((await listed())!.nextAt!, /^209[89]-/)

    await change({ at: EVERY_2_S })
    assert.equal(text(), withLines(`at: "${EVERY_2_S}"`, 'reports: 3', 'tier: economy'))
    // No Worker is set up here, so admission refuses the Question, which shows that it was asked.
    await until('it asks', async () => /needs 1 Account with research\.investigate/.test((await told())?.reason ?? ''))

    await change({ paused: true })
    assert.equal(text(), withLines(`at: "${EVERY_2_S}"`, 'reports: 3', 'tier: economy', 'paused: true'))
    await until('the Host lets it go', async () => !(await told()))
    const paused = state()
    // The other of the same times fires twice meanwhile.
    for (const n of [1, 2]) {
      const beat = state('beat')
      await until(`the other fires, ${n}`, () => state('beat') !== beat)
    }
    assert.equal(state(), paused, 'a paused Schedule asks nothing')
    const fields = { ...of, workflow: 'research', at: EVERY_2_S, tier: 'economy', reports: 3 }
    const [one, two] = [
      { file: 'a--one.yml', title: 'One?', resting: false },
      { file: 'b--two.yml', title: 'Two, for [email]?', resting: false },
    ]
    assert.deepEqual(await listed(), { ...fields, paused: true, questions: { items: [one, two], omitted: 0 } })

    // One that is paused may have no Question to ask.
    for (const { file } of [one, two]) await question(file, { resting: true })
    assert.deepEqual(
      (await listed())!.questions.items,
      [one, two].map((each) => ({ ...each, resting: true })),
    )
    for (const { file } of [one, two]) await question(file, { resting: false })

    await change({ paused: false })
    await until('it asks again', () => state() !== paused && JSON.parse(state()).cadences.at(-1).until === undefined)
    await until('it is served', told)

    await question('a--one.yml', { resting: true })
    assert.deepEqual((await listed())!.questions.items, [two, { ...one, resting: true }])

    const written = readFileSync(join(questions('often'), 'retired', 'a--one.yml'), 'utf8')
    assert.equal((await question('a--one.yml', { delete: true })).deleted, written)
    await question('b--two.yml', { delete: true })
    assert.deepEqual((await listed())!.questions, { items: [], omitted: 0 })
    const before = text()
    const { deleted } = await change({ delete: true })
    assert.equal(text(), settingsOf(home))
    assert.equal(before.replace(deleted!, ''), settingsOf(home), 'the answer holds the lines that were deleted')
    await until('the Host lets it go again', async () => !(await told()))
    assert.ok(existsSync(join(home, 'schedules', 'often.json')), 'the state file stays')
    assert.equal(await listed(), undefined)
    assert.equal((await call(socketPath(home), 'host.status', {})).settings?.reason, undefined)
  })

  const MORE = ['round', 'linked']
    .map((name) => `      - { name: ${name}, project: shop, workflow: research, at: daily${name === 'round' ? ', round: 7' : ''} }`)
    .join('\n')

  test('what the Host would not take, or leads outside the directory of the Schedule, is refused before anything is written, and no refusal repeats the settings', {
    timeout: 300_000,
  }, async (t) => {
    const { home, file, text, questions } = site(MORE)
    mkdirSync(questions('beat'), { recursive: true })
    mkdirSync(join(home, 'outside'))
    writeFileSync(join(home, 'outside', 'x.yml'), 'title: Outside\n')
    writeFileSync(join(questions('beat'), 'there.yml'), 'title: There?\n')
    symlinkSync(join(home, 'outside', 'x.yml'), join(questions('beat'), 'link.yml'))
    symlinkSync(join(home, 'outside'), questions('linked'))
    mkdirSync(questions('round'))
    writeFileSync(join(questions('round'), 'r.yml'), 'title: R?\n')
    symlinkSync(join(home, 'outside'), join(questions('round'), 'retired'))
    await serve(t, home)
    const refuses = async (operation: string, params: object, code: string, why: RegExp) => {
      const before = held(home)
      await assert.rejects(
        request(socketPath(home), operation, params),
        (error: unknown) => {
          assert.ok(error instanceof ApiError)
          assert.deepEqual(
            [error.code, why.test(error.message), error.message.includes('example.com')],
            [code, true, false],
            `${JSON.stringify(params)}: ${error.message}`,
          )
          return true
        },
        JSON.stringify(params),
      )
      assert.deepEqual(held(home), before, JSON.stringify(params))
    }
    const beat = { project: 'shop', name: 'beat' }
    for (const [params, code, why] of [
      [{ ...beat, at: 'at noon' }, 'refused', /at noon/],
      [{ ...beat, at: '1999-01-01' }, 'refused', /never elapses/],
      [{ ...beat, reports: 101 }, 'refused', /reports: expected a whole number/],
      [beat, 'invalid_params', /nothing to change/],
      [{ ...beat, delete: true, paused: true }, 'invalid_params', /delete/],
      [{ project: 'garden', name: 'beat', paused: true }, 'refused', /another Project/],
      [{ project: 'garden', name: 'new', at: 'daily' }, 'refused', /garden is not there/],
      [{ project: 'shop', name: 'new', paused: true }, 'not_found', /new/],
      [{ project: 'shop', name: '../beat', at: 'daily' }, 'invalid_params', /name/],
      [{ project: '../shop', name: 'new', at: 'daily' }, 'invalid_params', /project/],
    ] as const)
      await refuses('schedule.change', params, code, why)
    const question = { project: 'shop', schedule: 'beat', file: 'new.yml' }
    for (const [params, code, why] of [
      [{ task: { title: 'New?' } }, 'refused', /goal: missing/],
      [{ task: { ...task('New?'), extra: 1 } }, 'refused', /extra: not a field/],
      [{ task: task('There?') }, 'refused', /of this title/],
      [{ schedule: 'round', task: { ...task('New?'), round: 8 } }, 'refused', /round/],
      [{ schedule: 'nowhere', task: task('New?') }, 'not_found', /nowhere/],
      [{ delete: true }, 'not_found', /new\.yml/],
      [{ file: 'there.yml', resting: true }, 'refused', /last Question/],
      [{ schedule: 'round', file: 'r.yml', resting: true }, 'refused', /retired is a link/],
      [{}, 'invalid_params', /one of task, resting and delete/],
      [{ task: task('New?'), delete: true }, 'invalid_params', /one of task, resting and delete/],
      ...['../new.yml', '/tmp/new.yml', 'a\\new.yml', '..', 'new.txt', 'a\nb.yml'].map(
        (name) => [{ file: name, task: task('New?') }, 'invalid_params', /file/] as const,
      ),
      [{ schedule: '..', task: task('New?') }, 'invalid_params', /schedule/],
      [{ schedule: 'linked', task: task('New?') }, 'refused', /link/],
      [{ schedule: 'linked', file: 'x.yml', delete: true }, 'refused', /link/],
      [{ file: 'link.yml', task: task('New?') }, 'refused', /link/],
      [{ file: 'link.yml', delete: true }, 'refused', /link/],
    ] as const)
      await refuses('question.change', { ...question, ...params }, code, why)
    const whole = text()
    for (const [broken, why] of [
      [whole.replace('names: [laptop]', `names: [${EMAIL}`), /not YAML/],
      [whole.replace('        project: shop', `        project: shop\n        ${EMAIL}: 1`), /settings\.reason/],
      [whole.replace(/schedules:[^]*/, `schedules: ${EMAIL}\n`), /no list/],
    ] as const) {
      writeFileSync(file, broken)
      await refuses('schedule.change', { ...beat, at: 'daily' }, 'refused', why)
      await refuses('schedule.list', {}, 'refused', why)
    }
  })

  test('another machine that may submit is refused the two writes, and may ask for the list', { timeout: 300_000 }, async (t) => {
    const { home } = site()
    await serve(t, home)
    const before = held(home)
    const from = (operation: string, params: object) => request(socketPath(home), operation, params, undefined, 'laptop')
    for (const [operation, params] of [
      ['schedule.change', { project: 'shop', name: 'beat', paused: true }],
      ['question.change', { project: 'shop', schedule: 'beat', file: 'new.yml', task: task('New?') }],
    ] as const)
      await assert.rejects(from(operation, params), new RegExp(`another machine may not ask for ${operation}`))
    assert.deepEqual(held(home), before)
    assert.equal(((await from('schedule.list', {})) as Result<'schedule.list'>).schedules[0]!.name, 'beat')
  })

  test('a file that another program changed since it was read is not overwritten', async () => {
    const { home, file, text, questions } = site()
    let meanwhile = () => {}
    const { change, question } = scheduleOperations({ home, workspaces: () => ['shop'], step: () => meanwhile() })
    const one = { project: 'shop', schedule: 'beat', file: 'one.yml' }
    meanwhile = () => {
      throw new Error('stopped')
    }
    await assert.rejects(question({ ...one, task: task('One?') }), /could not be written/)
    assert.ok(!existsSync(join(home, 'projects')), 'a write that fails takes away the directories it made')
    meanwhile = () => {}
    await question({ ...one, task: task('One?') })
    const path = join(questions('beat'), 'one.yml')
    meanwhile = () => writeFileSync(path, 'title: By hand\n')
    await assert.rejects(question({ ...one, task: task('Two?') }), /changed by somebody else/)
    assert.equal(readFileSync(path, 'utf8'), 'title: By hand\n')
    meanwhile = () => writeFileSync(file, `${settingsOf(home)}\n# By hand.\n`)
    await assert.rejects(change({ project: 'shop', name: 'beat', paused: true }), /changed by somebody else/)
    assert.equal(text(), `${settingsOf(home)}\n# By hand.\n`)
    assert.deepEqual(readdirSync(questions('beat')), ['one.yml'], 'no copy is left behind')
  })

  test('an answer that could not hold everything counts the Questions it leaves out, and nothing is deleted that it could not give back; a home without Schedules has none', async () => {
    const { home, file, questions } = site()
    const { list, question } = scheduleOperations({ home, workspaces: () => [] })
    mkdirSync(questions('beat'), { recursive: true })
    for (let n = 100; n < 601; n++) writeFileSync(join(questions('beat'), `${n}.yml`), `title: ${n}?\n`)
    const long = join(questions('beat'), '100.yml')
    writeFileSync(long, `title: Long?\ngoal: ${'x'.repeat(950 * 1024)}\n`)
    const [beat] = (await list({})).schedules
    assert.deepEqual([beat!.questions.items.length, beat!.questions.omitted], [500, 1])
    await assert.rejects(question({ project: 'shop', schedule: 'beat', file: '100.yml', delete: true }), /too long for the answer/)
    assert.ok(existsSync(long))
    writeFileSync(file, '- { id: machines, config: {} }\n')
    assert.deepEqual(await list({}), { schedules: [] })
  })
})
