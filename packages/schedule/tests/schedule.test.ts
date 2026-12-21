/** The rules of a firing with a stand-in `call`, and the lost answer through a real Host in a temporary home. */
import assert from 'node:assert/strict'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { ApiError, type OperationName } from '@system/api'
import { call, request, socketPath } from '@system/api/socket'
import { run } from '../src/index.ts'

const TASKS = ['one', 'two']

/** A Host home with a declaration of two Tasks. */
function site(t: TestContext, declaration = 'name: nightly\nworkflow: development\nrepository: /repo\ntier: economy\ntasks: [one.yml, two.yml]\n') {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'system-schedule-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = join(dir, 'home')
  mkdirSync(home)
  for (const name of TASKS) writeFileSync(join(dir, `${name}.yml`), `title: ${name}\ngoal: do ${name}\n`)
  writeFileSync(join(dir, 'schedule.yml'), declaration)
  return { dir, home, file: join(dir, 'schedule.yml'), state: join(home, 'schedules', 'nightly.json') }
}

interface Seen { name: string; params: any }

/** Run one command with `answer` for every operation; the calls are recorded. */
async function go(home: string, argv: string[], answer: (name: OperationName, params: any) => unknown = () => ({})) {
  const seen: Seen[] = []
  let stdout = ''
  let stderr = ''
  const status = await run(argv, {
    home,
    call: async (name, params) => (seen.push({ name, params }), answer(name, params)),
    stdout: (text) => (stdout += text),
    stderr: (text) => (stderr += text),
  })
  return { status, seen, stdout: stdout ? JSON.parse(stdout) : undefined, stderr }
}

/** A Host that admits every submission under its key, and shows the previous Work with `status`. */
const host = (status = 'succeeded') => (name: OperationName, params: any) => name === 'work.submit' ? { work: `w-${params.key.split('/')[2]}`, status: 'running', key: params.key, duplicate: false } : { id: params.work, status }

test('each firing submits the next Task under the key of its position, with pending on disk first, and the list starts again', async (t) => {
  const { dir, home, file, state } = site(t)
  const plain = readFileSync(file, 'utf8')
  const onDisk = () => JSON.parse(readFileSync(state, 'utf8'))
  const fire = (status?: string) => go(home, ['fire', '--file', file], (name, params) => {
    if (name === 'work.submit') assert.equal(onDisk().pending.firing, Number(params.key.split('/')[2]), 'pending is written before the request is sent')
    return host(status)(name, params)
  })
  const keys: string[] = []
  for (const [index, expected] of ['one', 'two', 'one'].entries()) {
    writeFileSync(file, plain + ['at: daily\n', 'at: [daily, weekly]\n', ''][index])
    const fired = await fire()
    assert.equal(fired.status, 0, fired.stderr)
    const submit = fired.seen.find((seen) => seen.name === 'work.submit')!
    keys.push(submit.params.key)
    assert.deepEqual(submit.params, { workflow: 'development', repository: '/repo', tier: 'economy', task: { title: expected, goal: `do ${expected}` }, key: submit.params.key })
    assert.deepEqual(fired.stdout, { outcome: 'submitted', work: `w-${keys.length - 1}`, firing: keys.length - 1, task: join(dir, `${expected}.yml`) })
  }
  assert.deepEqual(keys, ['schedule/nightly/0', 'schedule/nightly/1', 'schedule/nightly/2'])
  assert.deepEqual(onDisk(), { next: 3, previous: 'w-2' })
})

test('a firing waits while the previous Work runs and leaves the state as it was', async (t) => {
  const { home, file, state } = site(t)
  await go(home, ['fire', '--file', file], host())
  const before = readFileSync(state)
  const waited = await go(home, ['fire', '--file', file], host('running'))
  assert.deepEqual([waited.status, waited.stdout, waited.seen.map((seen) => seen.name)], [0, { outcome: 'waiting', work: 'w-0' }, ['work.show']])
  assert.deepEqual(readFileSync(state), before)
})

test('the position moves only with a receipt: a refusal drops pending and reads the file again, a missing Host keeps the request', async (t) => {
  const { dir, home, file, state } = site(t)
  const refused = await go(home, ['fire', '--file', file], () => { throw new ApiError('refused', 'no') })
  assert.deepEqual([refused.status, refused.stderr, JSON.parse(readFileSync(state, 'utf8'))], [1, 'refused: no\n', { next: 0 }])
  writeFileSync(join(dir, 'one.yml'), 'title: corrected\ngoal: g\n')
  const corrected = await go(home, ['fire', '--file', file], host())
  assert.equal(corrected.seen[0]!.params.task.title, 'corrected')

  writeFileSync(join(dir, 'two.yml'), 'title: first read\ngoal: g\n')
  const gone = await go(home, ['fire', '--file', file], (name) => { if (name === 'work.submit') throw new ApiError('not_connected', 'no Host'); return { status: 'succeeded' } })
  assert.equal(gone.status, 3)
  const pending = JSON.parse(readFileSync(state, 'utf8'))
  assert.deepEqual([pending.next, pending.pending.firing, pending.pending.request.task.title], [1, 1, 'first read'])
  const check = await go(home, ['check', '--file', file], host())
  assert.equal(check.stdout.action, 'resume')
  writeFileSync(join(dir, 'two.yml'), 'title: changed\ngoal: g\n')
  writeFileSync(file, 'name: nightly\nworkflow: development\nrepository: /repo\ntier: standard\ntasks: [one.yml, two.yml]\n')
  const again = await go(home, ['fire', '--file', file], host())
  assert.deepEqual(again.seen[0]!.params, gone.seen.find((seen) => seen.name === 'work.submit')!.params)
  assert.deepEqual([again.seen[0]!.params.tier, again.seen[0]!.params.key, JSON.parse(readFileSync(state, 'utf8')).next], ['economy', 'schedule/nightly/1', 2])

  const other = await go(home, ['fire', '--file', file], (name, params) => name === 'work.submit' ? { work: 'w-x', key: 'schedule/nightly/other', duplicate: false } : { status: 'succeeded' })
  const kept = JSON.parse(readFileSync(state, 'utf8'))
  assert.deepEqual([other.status, kept.next, kept.pending.firing], [1, 2, 2], 'a receipt for another key moves nothing')
  const invalid = await go(home, ['fire', '--file', file], (name) => { if (name === 'work.submit') throw new ApiError('invalid_params', 'bad'); return { status: 'succeeded' } })
  const dropped = JSON.parse(readFileSync(state, 'utf8'))
  assert.deepEqual([invalid.status, dropped.next, dropped.pending], [1, 2, undefined], 'invalid_params is a refusal')
})

test('check says what a firing would do and changes nothing; a bad declaration or Task file is usage, with its path', async (t) => {
  const { dir, home, file, state } = site(t)
  const first = await go(home, ['check', '--file', file])
  assert.deepEqual(first.stdout, { schedule: 'nightly', firing: 0, task: join(dir, 'one.yml'), pending: false, action: 'submit' })
  assert.deepEqual(first.seen, [])
  await go(home, ['fire', '--file', file], host())
  const before = readFileSync(state)
  const second = await go(home, ['check', '--file', file], host('running'))
  assert.deepEqual([second.stdout.firing, second.stdout.task, second.stdout.previous, second.stdout.action], [1, join(dir, 'two.yml'), { work: 'w-0', status: 'running' }, 'wait'])
  assert.deepEqual(readFileSync(state), before)
  assert.deepEqual(readdirSync(join(home, 'schedules')), ['nightly.json'])

  const plain = readFileSync(file, 'utf8')
  const config = join(dir, 'config')
  const priorConfig = process.env.XDG_CONFIG_HOME
  const priorPath = process.env.PATH
  const bin = join(dir, 'bin')
  const systemdCalled = join(dir, 'systemd-called')
  mkdirSync(bin)
  for (const command of ['systemctl', 'systemd-analyze']) {
    writeFileSync(join(bin, command), `#!${process.execPath}\nimport { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(systemdCalled)}, 'called'); process.exit(99);\n`, { mode: 0o755 })
  }
  process.env.PATH = `${bin}:${priorPath}`
  process.env.XDG_CONFIG_HOME = config
  t.after(() => {
    if (priorConfig === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = priorConfig
    if (priorPath === undefined) delete process.env.PATH; else process.env.PATH = priorPath
  })
  const service = join(config, 'systemd', 'user', 'system-schedule-nightly.service')
  const timer = join(config, 'systemd', 'user', 'system-schedule-nightly.timer')
  for (const at of ['daily', ['daily', 'weekly']]) {
    writeFileSync(file, plain + `at: ${JSON.stringify(at)}\n`)
    const checked = await go(home, ['check', '--file', file], host('running'))
    assert.equal(checked.status, 0, checked.stderr)
    assert.deepEqual([checked.stdout.at, checked.stdout.units], [at, 'missing'])
    assert.deepEqual(checked.seen.map(({ name }) => name), ['work.show'])
    assert.equal(existsSync(config), false)
  }
  mkdirSync(join(config, 'systemd', 'user'), { recursive: true })
  writeFileSync(service, `[Unit]\nDescription=System schedule nightly: one firing\n\n[Service]\nType=oneshot\nExecStart=${home}/bin/system schedule fire --file ${file}\n`)
  writeFileSync(timer, '[Unit]\nDescription=System schedule nightly\n\n[Timer]\nOnCalendar=daily\nOnCalendar=weekly\nPersistent=true\n\n[Install]\nWantedBy=timers.target\n')
  assert.equal((await go(home, ['check', '--file', file], host())).stdout.units, 'declared')
  const serviceBefore = readFileSync(service)
  writeFileSync(service, 'different')
  assert.equal((await go(home, ['check', '--file', file], host())).stdout.units, 'different')
  writeFileSync(service, serviceBefore)
  writeFileSync(timer, 'different')
  assert.equal((await go(home, ['check', '--file', file], host())).stdout.units, 'different')
  assert.deepEqual(readFileSync(service), serviceBefore)
  assert.equal(readFileSync(timer, 'utf8'), 'different')
  rmSync(timer)
  assert.equal((await go(home, ['check', '--file', file], host())).stdout.units, 'missing')
  assert.deepEqual(readFileSync(state), before)
  for (const at of ['', '   ', [], 1, null, {}, ['daily', 1], [''], 'daily\nweekly', 'daily\rweekly']) {
    writeFileSync(file, plain + `at: ${JSON.stringify(at)}\n`)
    for (const command of ['check', 'fire', 'install']) {
      const refused = await go(home, [command, '--file', file], host())
      assert.equal(refused.status, 2, `${command} ${JSON.stringify(at)}`)
      assert.ok(refused.stderr.includes(file), refused.stderr)
      assert.deepEqual(refused.seen, [])
    }
  }

  assert.equal(existsSync(systemdCalled), false, 'check never asks systemd')
  const bad = [`name: ${'a'.repeat(41)}\nworkflow: development\ntasks: [one.yml]\n`, 'name: nightly\nworkflow: development\ntasks: [one.yml]\nbudget: 1\n', 'name: Night\nworkflow: development\ntasks: [one.yml]\n', 'name: nightly\nworkflow: development\ntasks: []\n', 'name: nightly\nworkflow: development\ntasks: [list.yml]\n']
  writeFileSync(join(dir, 'list.yml'), '- a\n')
  for (const text of bad) {
    writeFileSync(file, text)
    for (const command of ['check', 'fire']) {
      const refused = await go(join(dir, 'fresh'), [command, '--file', file], host())
      assert.equal(refused.status, 2, text)
      assert.match(refused.stderr, text.includes('list.yml') ? /list\.yml/ : new RegExp(file.replaceAll('/', '\\/')))
      assert.deepEqual(refused.seen.filter((seen) => seen.name === 'work.submit'), [])
    }
  }
  writeFileSync(file, 'name: nightly\nworkflow: development\ntasks: [one.yml, list.yml]\n')
  const listed = await go(join(dir, 'fresh'), ['check', '--file', file], host())
  assert.equal(listed.status, 2)
  assert.match(listed.stderr, /list\.yml/)
  const fired = await go(join(dir, 'other'), ['fire', '--file', file], host())
  assert.deepEqual([fired.status, fired.seen[0]!.params.task.title], [0, 'one'])
  assert.equal(existsSync(join(dir, 'fresh')), false, 'a refused declaration writes no state')
})

test('install writes the declared units, reloads and try-restarts, and an unchanged install only checks activity', async (t) => {
  const { dir, home, file, state } = site(t)
  const plain = readFileSync(file, 'utf8')
  const config = join(dir, 'config')
  const bin = join(dir, 'bin')
  const log = join(dir, 'commands.jsonl')
  const active = join(dir, 'active')
  mkdirSync(bin)
  const saved = { PATH: process.env.PATH, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, HOME: process.env.HOME }
  Object.assign(process.env, { PATH: `${bin}:${process.env.PATH}`, XDG_CONFIG_HOME: config, HOME: dir })
  t.after(() => { for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value } })
  for (const command of ['systemctl', 'systemd-analyze']) {
    writeFileSync(join(bin, command), `#!${process.execPath}
import { appendFileSync, existsSync } from 'node:fs';
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(log)}, JSON.stringify([${JSON.stringify(command)}, ...args]) + '\\n');
if (${JSON.stringify(command)} === 'systemd-analyze') {
  if (args.length !== 2 || args[0] !== 'calendar') process.exit(99);
  process.exit(args[1] === 'invalid-calendar' ? 1 : 0);
}
if (args[0] !== '--user') process.exit(99);
if (args[1] === 'is-active') process.exit(existsSync(${JSON.stringify(active)}) ? 0 : 3);
if (!['daemon-reload', 'try-restart'].includes(args[1])) process.exit(99);
`, { mode: 0o755 })
  }
  const commands = () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []
  const install = () => go(home, ['install', '--file', file])
  const service = join(config, 'systemd', 'user', 'system-schedule-nightly.service')
  const timer = join(config, 'systemd', 'user', 'system-schedule-nightly.timer')
  writeFileSync(file, plain + 'at: [daily, weekly]\n')
  const first = await install()
  assert.equal(first.status, 0, first.stderr)
  assert.deepEqual(first.seen, [], 'install does not contact the Host')
  assert.deepEqual(first.stdout, { schedule: 'nightly', service, timer, written: true, active: false, message: 'Enable the timer with systemctl --user enable --now system-schedule-nightly.timer' })
  assert.equal(readFileSync(service, 'utf8'), `[Unit]\nDescription=System schedule nightly: one firing\n\n[Service]\nType=oneshot\nExecStart=${home}/bin/system schedule fire --file ${file}\n`)
  assert.equal(readFileSync(timer, 'utf8'), '[Unit]\nDescription=System schedule nightly\n\n[Timer]\nOnCalendar=daily\nOnCalendar=weekly\nPersistent=true\n\n[Install]\nWantedBy=timers.target\n')
  assert.deepEqual(commands(), [['systemd-analyze', 'calendar', 'daily'], ['systemd-analyze', 'calendar', 'weekly'], ['systemctl', '--user', 'daemon-reload'], ['systemctl', '--user', 'try-restart', 'system-schedule-nightly.timer'], ['systemctl', '--user', 'is-active', 'system-schedule-nightly.timer']])
  const original = [statSync(service).ino, statSync(timer).ino]
  writeFileSync(active, '')
  writeFileSync(log, '')
  const unchanged = await install()
  assert.deepEqual(unchanged.stdout, { schedule: 'nightly', service, timer, written: false, active: true, message: 'Units are unchanged' })
  assert.deepEqual([statSync(service).ino, statSync(timer).ino], original)
  assert.deepEqual(commands(), [['systemctl', '--user', 'is-active', 'system-schedule-nightly.timer']])
  rmSync(active)
  const inactive = await install()
  assert.deepEqual([inactive.stdout.written, inactive.stdout.active], [false, false])
  assert.match(inactive.stdout.message, /unchanged.*enable --now/)
  writeFileSync(file, plain + 'at: monthly\n')
  assert.equal((await install()).status, 0)
  assert.match(readFileSync(timer, 'utf8'), /OnCalendar=monthly\nPersistent=true/)
  assert.notEqual(statSync(service).ino, original[0], 'the service is replaced by rename')
  assert.notEqual(statSync(timer).ino, original[1], 'the timer is replaced by rename')
  const texts = [readFileSync(service, 'utf8'), readFileSync(timer, 'utf8')]
  for (const at of ['', 'at: [daily, invalid-calendar]\n']) {
    writeFileSync(file, plain + at)
    writeFileSync(log, '')
    const refused = await install()
    assert.equal(refused.status, 2)
    assert.ok(refused.stderr.includes(file), refused.stderr)
    if (at) assert.match(refused.stderr, /invalid-calendar/)
    assert.deepEqual([readFileSync(service, 'utf8'), readFileSync(timer, 'utf8')], texts)
    assert.ok(commands().every(([command]) => command === 'systemd-analyze'))
  }
  writeFileSync(file, plain + 'at: daily\n')
  for (const special of [' ', '%', '$', '"', "'", '\\', '\t', '\n']) {
    const badFile = join(dir, `bad${special}.yml`)
    writeFileSync(badFile, readFileSync(file))
    for (const [hostHome, declaration] of [[home + special, file], [home, badFile]]) {
      writeFileSync(log, '')
      const refused = await go(hostHome!, ['install', '--file', declaration!])
      assert.equal(refused.status, 2, JSON.stringify(special))
      assert.ok(refused.stderr.includes(declaration!), refused.stderr)
      assert.deepEqual(commands(), [])
    }
  }
  delete process.env.XDG_CONFIG_HOME
  assert.equal((await install()).stdout.service, join(dir, '.config/systemd/user/system-schedule-nightly.service'))
  assert.equal(existsSync(state), false)
  assert.deepEqual(readdirSync(join(config, 'systemd/user')).sort(), ['system-schedule-nightly.service', 'system-schedule-nightly.timer'])
})

test('round is written into each Task as a line of digits, kept in a pending request, named by check, and its misuse is usage', async (t) => {
  const withRound = (round: string) => `name: nightly\nworkflow: development\nproject: P\nround: ${round}\ntasks: [one.yml, two.yml]\n`
  const { dir, home, file } = site(t, withRound('7'))
  const submitted = (fired: Awaited<ReturnType<typeof go>>) => fired.seen.find((seen) => seen.name === 'work.submit')!.params
  assert.equal((await go(home, ['check', '--file', file], host())).stdout.round, '7')
  const gone = await go(home, ['fire', '--file', file], (name) => { if (name === 'work.submit') throw new ApiError('not_connected', 'no Host'); return {} })
  assert.deepEqual([gone.status, submitted(gone).task.round, submitted(gone).project], [3, '7', 'P'])
  writeFileSync(file, withRound('9'))
  assert.equal((await go(home, ['check', '--file', file], host())).stdout.round, '7', 'check names the round of the pending request')
  const again = await go(home, ['fire', '--file', file], host())
  assert.deepEqual(submitted(again), submitted(gone))
  const next = await go(home, ['fire', '--file', file], host())
  assert.equal(submitted(next).task.round, '9')
  assert.equal((await go(home, ['check', '--file', file], host())).stdout.round, '9')
  writeFileSync(file, 'name: nightly\nworkflow: development\ntasks: [one.yml, two.yml]\n')
  const plain = await go(home, ['fire', '--file', file], host())
  assert.deepEqual([submitted(plain).task, (await go(home, ['check', '--file', file], host())).stdout.round], [{ title: 'one', goal: 'do one' }, undefined])

  writeFileSync(join(dir, 'held.yml'), 'title: t\nround: 3\n')
  const bad = [
    ['round without project', 'name: nightly\nworkflow: development\nround: 7\ntasks: [one.yml]\n', /project/],
    ['a Task file that holds round', withRound('7').replace('two.yml', 'held.yml'), /held\.yml.*round/],
    ...['0', '-1', '1.5', '"7"', 'x'].map((round) => [`round ${round}`, withRound(round), /round/] as const),
  ] as const
  for (const [label, text, pattern] of bad) {
    writeFileSync(file, text)
    for (const command of ['check', 'fire']) {
      const fresh = join(dir, 'fresh')
      const refused = await go(fresh, [command, '--file', file], host())
      assert.equal(refused.status, 2, `${label} ${command}`)
      assert.match(refused.stderr, pattern)
      assert.deepEqual(refused.seen.filter((seen) => seen.name === 'work.submit'), [])
      assert.equal(existsSync(fresh), false)
    }
  }
})

// The one test with a real Host: a request that arrives and whose answer is lost is not a second Work.
const launcher = resolve(import.meta.dirname, '..', '..', 'host', 'bin', 'host.ts')

test('a firing whose answer is lost is sent again under the same key and finds its Work', { timeout: 120_000 }, async (t) => {
  const { dir, home, file, state } = site(t)
  const repo = join(dir, 'repo')
  mkdirSync(repo)
  for (const args of [['init', '--quiet', '--initial-branch=main'], ['add', '--all'], ['-c', 'user.name=Test', '-c', 'user.email=test@localhost', 'commit', '--quiet', '--allow-empty', '-m', 'first']]) assert.equal(spawnSync('git', args, { cwd: repo }).status, 0)
  writeFileSync(file, `name: nightly\nworkflow: development\nrepository: ${repo}\ntasks: [one.yml]\n`)
  const fakeClaude = resolve(import.meta.dirname, '..', '..', 'runtime', 'tests', 'fixtures', 'fake-claude.mjs')
  writeFileSync(join(home, 'cordis.patch.yml'), JSON.stringify([
    { id: 'work', config: { slots: 1, workspaces: [{ path: repo, check: { name: 'tests', run: 'node --test', timeoutSeconds: 60 } }] } },
    { id: 'claude-code', config: { command: fakeClaude, root: join(dir, 'attempts'), accounts: [] } },
  ]))
  const { SYSTEM_HOME: _system, DSH_HOME: _dsh, ...rest } = process.env
  const child: ChildProcess = spawn(process.execPath, [launcher, 'serve'], { env: { ...rest, SYSTEM_HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] })
  t.after(() => void child.kill('SIGKILL'))
  let stderr = ''
  child.stderr!.on('data', (chunk) => (stderr += chunk))
  await new Promise<void>((ready, fail) => {
    child.stdout!.once('data', () => ready())
    child.once('exit', (code) => fail(new Error(`the Host exited with ${code}: ${stderr}`)))
  })
  writeFileSync(join(dir, 'one.yml'), 'title: A Task\ngoal: g\nacceptance:\n  - { id: a, requirement: r }\n')

  const send = (lose: boolean) => run(['fire', '--file', file], {
    home,
    call: async (name, params) => {
      const answer = await request(socketPath(home), name, params)
      if (lose && name === 'work.submit') throw new ApiError('not_answering', 'the answer was thrown away')
      return answer
    },
    stdout: (text) => (out += text),
    stderr: (text) => (err += text),
  })
  let out = ''
  let err = ''
  assert.equal(await send(true), 1, err)
  assert.match(err, /answer was thrown/)
  const lost = JSON.parse(readFileSync(state, 'utf8'))
  assert.deepEqual([lost.next, lost.pending.firing], [0, 0])
  assert.equal(await send(false), 0, err)
  const found = JSON.parse(out)
  assert.equal(found.outcome, 'found')
  assert.equal(JSON.parse(readFileSync(state, 'utf8')).next, 1)
  assert.deepEqual((await call(socketPath(home), 'work.list', {})).works.map((work) => work.id), [found.work])
})
