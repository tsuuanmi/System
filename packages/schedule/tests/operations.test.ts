/** The operations that list and change Schedules and Questions, asked of a real Host in a home of its own. */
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
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, test, type TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { machineOperations, type Input, type OperationName } from '@system/api'
import { call, request, socketPath } from '@system/api/socket'
import { parse } from 'yaml'

const SETTINGS = `# Mine
- id: machines
  config: { names: [ laptop ] } # of owner@example.com
- id: schedule
  config:
    schedules:
      # The beat.
      - name: beat
        project: shop
        workflow: research
        at: "*-*-* *:*:0/2" # often
        # under the beat
# after the list
- id: artifacts
  config: {}
`
const COMMENTS = ['# Mine', '# of owner@example.com', '# The beat.', '# often', '# under the beat', '# after the list']
const TASK = { title: 'Which retry method suits us?', goal: 'Open the manuals.', decides: 'The method.', evidence: 'Manuals count.' }
/** Of the form that macOS computes too, with no shorthand. */
const DAILY = '*-*-* 00:00:00'
const WEEKLY = 'Mon *-*-* 00:00:00'
const BY_HAND = '*-*-* 03:33:33'

const dirs: string[] = []
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })))

async function until<T>(what: string, tried: () => T | Promise<T>): Promise<NonNullable<Awaited<T>>> {
  for (const end = Date.now() + 20_000; Date.now() < end; await sleep(100)) {
    const found = await tried()
    if (found) return found as NonNullable<Awaited<T>>
  }
  throw new Error(`not in 20 s: ${what}`)
}

/** `more`: further rows of the settings. */
async function site(t: TestContext, more = '') {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'system-schedule-operations-')))
  dirs.push(home)
  const settings = join(home, 'cordis.patch.yml')
  // Two Accounts of stand-ins, without which no research is admitted.
  const fixture = (name: string) => resolve(import.meta.dirname, '../../runtime/tests/fixtures', name)
  const account = (id: string, command: string, more: string) =>
    `- id: ${id}\n  config: { command: ${fixture(command)}, root: ${join(home, 'attempts')}, accounts: [ { ref: ${id}/1, capabilities: [ research.investigate, research.synthesis ]${more} } ] }\n`
  const whole = SETTINGS + account('claude-code', 'fake-claude.mjs', ', tokenRef: TEST') + account('codex', 'fake-codex.mjs', '') + more
  writeFileSync(settings, whole, { mode: 0o640 })
  const questions = join(home, 'projects', 'shop', 'schedules')
  mkdirSync(join(home, 'projects', 'shop'), { recursive: true })
  // While this systemd is asked for one certain time, somebody edits the settings by hand.
  const bin = join(home, 'bin')
  mkdirSync(bin)
  writeFileSync(
    join(bin, 'systemd-analyze'),
    `#!/bin/sh\ncase "$*" in *'${BY_HAND}'*) echo '# by hand' >> '${settings}';; esac\nPATH="\${PATH#*:}" exec systemd-analyze "$@"\n`,
  )
  chmodSync(join(bin, 'systemd-analyze'), 0o755)
  const { DSH_HOME: _, ...env } = process.env
  const child = spawn(process.execPath, [resolve(import.meta.dirname, '../../host/bin/host.ts'), 'serve'], {
    env: { ...env, SYSTEM_HOME: home, PATH: `${bin}:${process.env.PATH}` },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let said = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => (said += chunk))
  const ended = new Promise<void>((done) => child.once('close', () => done()))
  t.after(async () => {
    child.kill('SIGTERM')
    await ended
  })
  const ask = <N extends OperationName>(name: N, params: Input<N>) => call(socketPath(home), name, params)
  await until('the Host serves', () => {
    assert.equal(child.exitCode, null, said)
    return ask('host.status', {}).catch(() => undefined)
  })
  const running = async (name: string) => (await ask('host.status', {})).schedules.find((one) => one.name === name)
  const listed = async (name: string) => (await ask('schedule.list', {})).schedules.find((one) => one.name === name)
  const state = (name: string) => readFileSync(join(home, 'schedules', `${name}.json`), 'utf8')
  return { home, settings, whole, questions, ask, running, listed, state, text: () => readFileSync(settings, 'utf8') }
}

test('a Schedule and its Questions are made, changed, paused, taken up, rested, woken and deleted by operations alone, and the comments of the settings stay', {
  timeout: 300_000,
}, async (t) => {
  const { home, settings, whole, questions, ask, running, listed, state, text } = await site(t)
  // The settings file is a link, as of one that is kept elsewhere.
  renameSync(settings, join(home, 'mine.yml'))
  symlinkSync('mine.yml', settings)
  const often = { project: 'shop', name: 'often' }
  const made = { ...often, workflow: 'research', at: '2099-01-01 00:00:00' } as const
  assert.deepEqual(await ask('schedule.change', { ...made, tier: 'economy', reports: 3 }), {
    schedule: { ...made, tier: 'economy', reports: 3, paused: false },
  })
  const path = join(questions, 'often', 'first.yml')
  assert.deepEqual(await ask('question.change', { project: 'shop', schedule: 'often', file: 'first.yml', task: TASK }), { path, resting: false })
  assert.deepEqual(parse(readFileSync(path, 'utf8')), TASK)
  assert.equal(statSync(path).mode & 0o777, 0o600)
  const again = { ...TASK, title: 'Which one, of owner@example.com?' }
  const { replaced } = await ask('question.change', { project: 'shop', schedule: 'often', file: 'first.yml', task: again })
  assert.deepEqual(parse(replaced!), TASK, 'what was written over is answered')

  // An empty tier and 0 reports take the two out.
  const every = { ...made, at: '*-*-* *:*:0/2' }
  assert.deepEqual(await ask('schedule.change', { ...often, at: every.at, tier: '', reports: 0 }), { schedule: { ...every, paused: false } })
  await until('it asks', async () => (await running('often'))?.last)
  assert.deepEqual((await listed('often'))!.questions, [{ file: 'first.yml', title: 'Which one, of [email]?', resting: false }])

  await ask('schedule.change', { ...often, paused: true })
  assert.deepEqual([(await listed('often'))!.paused, (await listed('beat'))!.paused], [true, false])
  await until('the Host pauses it', async () => (await running('often'))?.paused)
  // Its state is written once more, then a Schedule of the same times fires twice.
  let still = ''
  for (let n = 0; n < 3; n++) {
    const beat = state('beat')
    await until('the other fires', () => state('beat') !== beat)
    if (n === 0) still = state('often')
  }
  assert.equal(state('often'), still, 'a paused Schedule asks nothing')
  assert.deepEqual([(await running('often'))!.nextAt, (await listed('often'))!.nextAt], [undefined, undefined])

  // One call takes out the last field, which the pause wrote, and gives a new one.
  await ask('schedule.change', { ...often, paused: false, tier: 'economy' })
  assert.equal(text().includes('paused'), false, 'what an earlier release refuses is gone')
  await until('it is taken up', async () => (await listed('often'))?.nextAt)

  for (const resting of [true, false]) {
    assert.deepEqual(await ask('question.change', { project: 'shop', schedule: 'often', file: 'first.yml', resting }), {
      path: resting ? join(questions, 'often', 'retired', 'first.yml') : path,
      resting,
    })
    assert.equal(existsSync(path), !resting)
    assert.deepEqual(
      (await listed('often'))!.questions.map((one) => one.resting),
      [resting],
    )
  }

  assert.deepEqual(await ask('schedule.change', { ...often, delete: true }), { schedule: { ...every, tier: 'economy', paused: false }, deleted: true })
  await until('the Host drops it', async () => !(await running('often')))
  assert.equal((await ask('host.status', {})).settings?.reason, undefined)
  assert.ok(existsSync(join(home, 'schedules', 'often.json')) && existsSync(path), 'its state and its Questions stay')
  for (const comment of COMMENTS) assert.ok(text().includes(comment), comment)
  assert.deepEqual(parse(text()), parse(whole))
  assert.equal(statSync(settings).mode & 0o777, 0o640)
  assert.ok(lstatSync(settings).isSymbolicLink(), 'a link stays a link')
  await ask('schedule.change', { project: 'shop', name: 'beat', delete: true })
  assert.deepEqual(await ask('schedule.list', {}), { schedules: [] })
  for (const comment of ['# The beat.', '# after the list']) assert.ok(text().includes(comment), `${comment} stays, outside the deleted entry`)
  await ask('schedule.change', made)
  assert.match(text(), /\n +- name: often\n/, 'an emptied list is written in lines again')
  // Of two sent at once neither is refused or lost.
  await Promise.all([ask('schedule.change', { ...made, name: 'last' }), ask('schedule.change', { ...often, at: DAILY })])
  assert.deepEqual(
    (await ask('schedule.list', {})).schedules.map(({ name, at }) => [name, at]),
    [
      ['often', DAILY],
      ['last', made.at],
    ],
  )
  writeFileSync(settings, text().replace(/( +)- name: last/, '$1# Over the last.\n$&'))
  await ask('schedule.change', { project: 'shop', name: 'last', delete: true })
  assert.match(text(), /# Over the last\./, 'also above one that follows another')

  // The comments of a field stay when it is taken out, between others and at the end, and those of a value that is set.
  const row = `- id: schedule
  config:
    schedules:
      - name: often
        project: shop
        # why it is paused
        paused: true # until May
        workflow: research
        at: &at '${DAILY}' # each day
        # why economy
        tier: economy # for now
      - name: beat
        project: shop
        workflow: research
        at: *at # as the other
`
  writeFileSync(settings, row)
  await ask('schedule.change', { ...often, paused: false, tier: '' })
  await ask('schedule.change', { project: 'shop', name: 'beat', at: WEEKLY })
  assert.deepEqual(
    (await ask('schedule.list', {})).schedules.map(({ questions: _, nextAt: __, ...one }) => one),
    [
      { ...often, workflow: 'research', at: DAILY, paused: false },
      { project: 'shop', name: 'beat', workflow: 'research', at: WEEKLY, paused: false },
    ],
  )
  const comments = (yaml: string) => [...yaml.matchAll(/# ?(.*)/g)].map(([, words]) => words)
  assert.deepEqual(comments(text()), comments(row))
})

test('what does not fit is refused, no reason quotes the settings, and nothing is written; another machine may only list', { timeout: 300_000 }, async (t) => {
  const { home, settings, questions, ask, text } = await site(t)
  const outside = mkdtempSync(join(tmpdir(), 'system-schedule-outside-'))
  dirs.push(outside)
  for (const name of ['linked', 'rests']) await ask('schedule.change', { project: 'shop', name, workflow: 'research', at: DAILY })
  for (const [file, resting] of [
    ['one.yml', false],
    ['two.yml', true],
  ] as const) {
    await ask('question.change', { project: 'shop', schedule: 'beat', file, task: TASK })
    if (resting) await ask('question.change', { project: 'shop', schedule: 'beat', file, resting })
  }
  writeFileSync(join(outside, 'secret.yml'), 'title: secret\n')
  mkdirSync(join(questions, 'rests'))
  symlinkSync(outside, join(questions, 'linked'))
  symlinkSync(outside, join(questions, 'rests', 'retired'))
  symlinkSync(join(outside, 'secret.yml'), join(questions, 'beat', 'link.yml'))
  const files = () =>
    [questions, outside].flatMap((directory) =>
      (readdirSync(directory, { recursive: true, encoding: 'utf8' }) as string[])
        .sort()
        .map((file) => [file, statSync(join(directory, file)).isFile() ? readFileSync(join(directory, file), 'utf8') : '']),
    )
  for (const [n, directory] of ['.', 'retired'].entries()) writeFileSync(join(questions, 'beat', directory, 'both.yml'), `title: both ${n}\n`)
  // Its text would not fit into an answer.
  writeFileSync(join(questions, 'beat', 'big.yml'), `title: big\ngoal: ${'x'.repeat(1024 * 1024)}\n`)
  const before = files()
  const refuses = async <N extends OperationName>(name: N, params: Input<N>, why: RegExp) => {
    const kept = text()
    await assert.rejects(ask(name, params), (error: Error) => {
      assert.match(error.message, why, JSON.stringify(params))
      assert.doesNotMatch(error.message, /example\.com/)
      return true
    })
    assert.equal(text(), kept, JSON.stringify(params))
    assert.deepEqual(files(), before, JSON.stringify(params))
  }
  const beat = { project: 'shop', name: 'beat' }
  const fresh = { project: 'shop', name: 'fresh', workflow: 'research', at: DAILY } as const
  for (const [params, why] of [
    [{ ...beat, at: 'no time' }, /at: /],
    [{ ...beat, at: '--help' }, /at: one line/],
    [{ ...beat, at: '2001-01-01 00:00:00' }, /at: .*never/],
    [{ ...beat, reports: 101 }, /reports: /],
    [beat, /nothing to change/],
    [{ ...beat, delete: true, at: DAILY }, /delete/],
    [{ ...beat, name: 'other', at: DAILY }, /has no Schedule other/],
    [{ ...beat, project: 'library', at: DAILY }, /library has no Schedule beat/],
    [{ ...fresh, name: 'beat' }, /used twice/],
    [{ ...fresh, name: '../fresh' }, /name must be/],
    [{ ...fresh, at: undefined }, /at is required/],
    [{ ...fresh, project: 'nowhere' }, /Project nowhere is not there/],
  ] as [Input<'schedule.change'>, RegExp][])
    await refuses('schedule.change', params, why)
  const one = { project: 'shop', schedule: 'beat', file: 'one.yml' }
  for (const [params, why] of [
    [{ ...one, task: { ...TASK, budget: 1 } }, /budget: not a field/],
    [{ ...one, task: { title: 'Only a title' } }, /goal: missing/],
    [{ ...one, file: '../beat/one.yml', task: TASK }, /file/],
    [{ ...one, file: '.one.yml', task: TASK }, /file/],
    [{ ...one, schedule: '../beat', task: TASK }, /has no Schedule/],
    [{ ...one, project: '..', task: TASK }, /project/],
    [{ ...one, schedule: 'linked', task: TASK }, /linked is a link/],
    [{ ...one, file: 'link.yml', task: TASK }, /link\.yml is a link/],
    [{ ...one, file: 'link.yml', resting: true }, /link\.yml is a link/],
    [{ ...one, schedule: 'rests', file: 'secret.yml', resting: false }, /retired is a link/],
    [{ ...one, file: 'two.yml', task: TASK }, /two\.yml rests/],
    [{ ...one, file: 'none.yml', resting: true }, /no Question none\.yml/],
    [{ ...one, file: 'both.yml', resting: true }, /both resting and not/],
    [{ ...one, file: 'both.yml', resting: false }, /both resting and not/],
    [{ ...one, file: 'big.yml', task: TASK }, /big\.yml is too long/],
    [one, /task or resting/],
  ] as [Input<'question.change'>, RegExp][])
    await refuses('question.change', params, why)
  const { schedules } = await ask('schedule.list', { project: 'shop' })
  assert.match(schedules.find(({ name }) => name === 'linked')!.unknown!, /is a link/)
  assert.deepEqual(schedules[0]!.questions, [
    { file: 'big.yml', title: 'big', resting: false },
    { file: 'both.yml', title: 'both 0', resting: false },
    { file: 'link.yml', title: 'secret', resting: false },
    { file: 'one.yml', title: TASK.title, resting: false },
    { file: 'both.yml', title: 'both 1', resting: true },
    { file: 'two.yml', title: TASK.title, resting: true },
  ])
  // Of very many as many are told as a reply has room for, and how many more there are.
  for (let n = 0; n < 1000; n++) writeFileSync(join(questions, 'rests', `q${n}.yml`), `title: "${'\\x01'.repeat(300)}"\n`)
  const { schedules: many } = await ask('schedule.list', {})
  assert.deepEqual([many[0]!.questions.length, many[0]!.omitted], [6, undefined])
  assert.ok(many[2]!.omitted! > 0)
  assert.equal(many[2]!.questions.length + many[2]!.omitted!, 1000)
  for (let n = 0; n < 1000; n++) rmSync(join(questions, 'rests', `q${n}.yml`))

  for (const operation of ['schedule.change', 'question.change'] as const) {
    assert.equal(machineOperations.includes(operation), false)
    await assert.rejects(request(socketPath(home), operation, {}, 10_000, 'laptop'), /another machine may not ask/)
  }
  assert.equal(((await request(socketPath(home), 'schedule.list', {}, 10_000, 'laptop')) as { schedules: unknown[] }).schedules.length, 3)

  if (process.platform === 'linux') {
    await assert.rejects(ask('schedule.change', { ...beat, at: BY_HAND }), /changed by somebody else/)
    assert.ok(text().endsWith('# by hand\n') && !text().includes(BY_HAND), 'the edit made meanwhile stays')
  }
  const row = '- id: schedule\n  config:\n    schedules:\n'
  const entry = `      - { name: beat, project: shop, workflow: research, at: '${DAILY}' }\n`
  for (const contents of [
    '- id: machines # owner@example.com\n',
    `${row}${entry}${row}${entry}`,
    '- id: schedule\n  config: {}\n',
    '- [ owner@example.com\n',
    `${row}${entry}      - { name: owner@example.com }\n`,
    Buffer.from(`${row}${entry}# caf\xe9\n`, 'latin1'),
    `${row}${entry.replace('at: ', 'at: &at ')}${entry.replace('beat', 'two').replace(`'${DAILY}'`, '*at')}`,
  ]) {
    writeFileSync(settings, contents)
    await refuses('schedule.change', { ...beat, at: WEEKLY }, /change it by hand/)
  }
  // Without its check a file that cannot be read would be listed as one with no Schedules.
  writeFileSync(settings, '- [ owner@example.com\n')
  await assert.rejects(ask('schedule.list', {}), /is not YAML that can be read/)
  // `!!js` would give the new text another meaning.
  writeFileSync(settings, `${row}${entry.replace(`'${DAILY}'`, '!!js process.env.AT')}`)
  await ask('schedule.change', { ...beat, at: WEEKLY })
  assert.doesNotMatch(text(), /js/)
  assert.deepEqual(
    readdirSync(home).filter((file) => file.endsWith('.tmp')),
    [],
  )
})

test('a Schedule whose Questions are all of a direction with three results that wait asks nothing, says that it rests and why, and asks again once one is answered; with holdAt 0 it never rests', {
  timeout: 300_000,
}, async (t) => {
  const give = ({ home }: { home: string }) => {
    const put = (path: string, text: string) => {
      mkdirSync(join(home, 'projects/shop', path, '..'), { recursive: true })
      writeFileSync(join(home, 'projects/shop', path), text)
    }
    // The Project has no `flow.yml`: it is not given to the rounds.
    put('research/directions/tides.yml', 'title: Tides\nstate: approved\n')
    put('research/topics/tables.yml', 'title: Tables\ndirection: tides\n')
    const outcome = (n: number) => `- { id: O${n}, topic: tables, kind: development, what: Print ${n}, state: proposed, at: 2026-12-30 }\n`
    put('research/outcomes.yml', outcome(1) + outcome(2) + outcome(3))
    put('schedules/beat/tables--one.yml', JSON.stringify(TASK))
    return put
  }
  const resting = await site(t)
  const { ask, running, listed, state } = resting
  const put = give(resting)
  const held = await until('the Schedule rests', async () => (await running('beat'))?.held)
  const topics = [{ topic: 'tables', why: "3 results of its direction wait for the operator's answer" }]
  assert.deepEqual(held.topics, topics)
  assert.ok(Date.parse(held.restsSince!) <= Date.now())
  assert.equal((await ask('host.status', {})).holdAt, 3)
  const now = (await running('beat'))!
  assert.deepEqual([now.last, now.reason, now.trouble], [undefined, undefined, undefined], 'it is no fault')
  assert.deepEqual((await listed('beat'))!.held, held)
  assert.deepEqual((await ask('status', {})).schedules, { total: 1, troubled: { items: [], omitted: 0 } })
  await until('a second due time rests', () => JSON.parse(state('beat')).rests[0].count > 1)
  const report = (await ask('work.report', { since: held.restsSince! })).dueTimes!.find(({ name }) => name === 'beat')!
  assert.deepEqual([report.unreported, report.gaps.map(({ kind }) => kind)], [0, ['resting']], JSON.stringify(report))
  // As the operator answers it: a word that waits in the inbox.
  put(
    'research/inbox/p-0000000000000001.json',
    JSON.stringify({ id: 'p-0000000000000001', at: new Date().toISOString(), kind: 'answer', outcome: 'O2', topic: 'tables', said: 'later' }),
  )
  const again = await until('it asks again', async () => {
    const one = await running('beat')
    return one?.last && one
  })
  assert.equal(again.held, undefined)
  const never = await site(t, '- id: research-flow\n  config: { holdAt: 0 }\n')
  give(never)
  const first = await until('the first due time', async () => {
    const one = await never.running('beat')
    return (one?.last ?? one?.held) && one
  })
  assert.deepEqual([first.held, first.last !== undefined], [undefined, true])
})
