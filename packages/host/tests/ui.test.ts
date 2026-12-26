/** The `ui` row of a real Host, booted by the launcher in a home of its own: the page it runs beside the Host. */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type AddressInfo, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, describe, test, type TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { call, socketPath } from '@system/api/socket'
import { followSettings } from '../src/settings.ts'

const launcher = resolve(import.meta.dirname, '..', 'bin', 'host.ts')
const LOGIN = 'a@example.com'
const SECRET = 'invented-secret-of-the-host'

/**
 * The directories go after all tests. A test's clean-ups run in the order they were asked for: one that removed the directory
 * of a Host that still writes there would fail, the Host would not be ended, and this file would never end.
 */
const dirs: string[] = []
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })))

function site() {
  const home = mkdtempSync(join(tmpdir(), 'system-host-ui-'))
  dirs.push(home)
  const settings = (config?: object) => writeFileSync(join(home, 'cordis.patch.yml'), JSON.stringify(config === undefined ? [] : [{ id: 'ui', config }]))
  const { DSH_HOME: _dsh, ...rest } = process.env
  return { home, settings, env: { ...rest, SYSTEM_HOME: home, INVENTED_TOKEN: SECRET } }
}

/** A Host that serves: what it has said so far, and its end. `detached` gives it a process group, as a terminal does. */
async function serve(t: TestContext, env: NodeJS.ProcessEnv, detached = false) {
  const child = spawn(process.execPath, [launcher, 'serve'], { env, stdio: ['ignore', 'pipe', 'pipe'], detached })
  const exited = new Promise<number | null>((done) => child.once('exit', done))
  t.after(() => (child.kill('SIGKILL'), exited))
  let said = ''
  child.stderr.setEncoding('utf8').on('data', (text) => (said += text))
  await new Promise<void>((listening, failed) => {
    child.stdout.once('data', () => listening())
    void exited.then((code) => failed(new Error(`the Host ended with ${code}: ${said}`)))
  })
  /** The process of each page the Host said it runs, the latest last. */
  const pages = () => [...said.matchAll(/^ui: the page runs at .*, process (\d+)$/gm)].map((match) => Number(match[1]))
  return { said: () => said, pages, pid: child.pid!, kill: (signal: NodeJS.Signals) => (child.kill(signal), exited) }
}

/** Waits until `ready` gives a value. */
async function until<T>(what: string, ready: () => T | Promise<T>, ms = 120_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) {
    const value = await ready()
    if (value) return value
  }
  throw new Error(`not in ${ms} ms: ${what}`)
}

const listen = (port: number) => new Promise<Server>((done, failed) => {
  const server = createServer().once('error', failed).listen(port, '127.0.0.1', () => done(server))
})
const close = (server: Server) => new Promise((done) => server.close(done))
async function freePort(): Promise<number> {
  const server = await listen(0)
  const { port } = server.address() as AddressInfo
  await close(server)
  return port
}
const lives = (pid: number) => {
  try {
    // A process that ended and was not yet waited for is gone too.
    return process.platform === 'linux' ? !/^\d+ \(.*\) Z/s.test(readFileSync(`/proc/${pid}/stat`, 'utf8')) : process.kill(pid, 0)
  } catch {
    return false
  }
}
const get = (port: number, path: string) => fetch(`http://127.0.0.1:${port}${path}`, { headers: { 'Tailscale-User-Login': LOGIN } })

// Each test has a Host of its own and mostly waits for it.
// Not indented, so that the texts of several lines in it stay as they are.
describe('the row ui of a Host', { concurrency: 3 }, () => {
test('the row runs the page beside the Host and ends it with the Host, also a killed one; without its config there is none', { timeout: 300_000 }, async (t) => {
  const { home, settings, env } = site()
  const bare = await serve(t, env)
  await sleep(500)
  assert.doesNotMatch(bare.said(), /^ui: /m)
  assert.equal(existsSync(join(home, 'ui')), false)
  assert.equal(await bare.kill('SIGTERM'), 0)

  const port = await freePort()
  settings({ port, allow: LOGIN })
  const host = await serve(t, env)
  const pid = await until('the page runs', () => host.pages()[0])
  assert.equal((await get(port, '/')).status, 200)
  const view = await (await get(port, '/view.json')).json() as { accounts?: unknown[]; error?: string }
  assert.deepEqual([view.error, Array.isArray(view.accounts)], [undefined, true], 'the data of this Host')

  const names = join(home, 'ui', 'names.json')
  assert.equal(readFileSync(names, 'utf8'), '{}\n')
  assert.equal(statSync(names).mode & 0o777, 0o600)
  assert.equal(statSync(join(home, 'ui')).mode & 0o777, 0o700)
  if (process.platform === 'linux') {
    const args = readFileSync(`/proc/${pid}/cmdline`, 'utf8')
    assert.match(args, /names\.json/)
    assert.doesNotMatch(args, new RegExp(`${LOGIN}|${SECRET}`))
    assert.doesNotMatch(readFileSync(`/proc/${pid}/environ`, 'utf8'), new RegExp(SECRET), 'the page is given none of the environment of the Host')
  }

  assert.equal(await host.kill('SIGTERM'), 0)
  // A process that is gone listens on nothing; who has the port by now is not asked, since any program may take it.
  assert.equal(lives(pid), false, 'the Host waited for the end of the page')

  writeFileSync(names, '{"claude-code/1": {"label": "Night work"}}')
  const killed = await serve(t, env)
  const left = await until('the page runs', () => killed.pages()[0])
  await killed.kill('SIGKILL')
  await until('the page of a killed Host ends', () => !lives(left))
  assert.match(readFileSync(names, 'utf8'), /Night work/, 'a names file that is there is left as it is')
})

test('a port that is taken does not stop the Host, and a page that ended by itself is started again after a pause', { timeout: 300_000 }, async (t) => {
  const { home, settings, env } = site()
  const port = await freePort()
  const taken = await listen(port)
  t.after(() => void taken.close())
  settings({ port, allow: LOGIN })
  const host = await serve(t, env)
  await until('the reason is said', () => /^ui: the page does not run.*EADDRINUSE/m.test(host.said()))
  assert.equal((await call(socketPath(home), 'host.status', {})).ready, true)
  // Past the next start, which fails for the same reason.
  await sleep(11_000)
  assert.equal(host.said().match(/the page does not run/g)!.length, 1, 'one reason is said once')
  await close(taken)
  const first = await until('the page runs', () => host.pages()[0])

  const ended = Date.now()
  process.kill(first, 'SIGKILL')
  const second = await until('the page runs again', () => host.pages()[1])
  const paused = Date.now() - ended
  assert.ok(paused >= 9_000, `started again after ${paused} ms`)
  assert.notEqual(second, first)
  assert.equal((await get(port, '/')).status, 200)
  assert.equal(await host.kill('SIGTERM'), 0)
})

test('a wrong config of the row is refused with a reason, at the boot and by the running Host, which applies a change', { timeout: 300_000 }, async (t) => {
  const { home, settings, env } = site()
  const [port, other] = [await freePort(), await freePort()]
  for (const [config, why] of [
    [{ port }, /give both port and allow/],
    [{ allow: LOGIN }, /give both port and allow/],
    [{ port: 0, allow: LOGIN }, /port is a whole number/],
    [{ port: '8787', allow: LOGIN }, /port is a whole number/],
    [{ port, allow: 'two words' }, /allow is one login/],
    [{ port, allow: LOGIN, names: '' }, /names is a path/],
    [{ port, allow: LOGIN, login: LOGIN }, /it has no setting login/],
  ] as const) {
    settings(config)
    const run = spawnSync(process.execPath, [launcher, 'check'], { env, encoding: 'utf8', timeout: 60_000, killSignal: 'SIGKILL' })
    assert.equal(run.status, 1, JSON.stringify(config))
    assert.match(run.stderr + run.stdout, new RegExp(`the config of the ui row is not valid: .*${why.source}`), JSON.stringify(config))
  }

  settings()
  const host = await serve(t, env)
  const reason = async () => (await call(socketPath(home), 'host.status', {})).settings?.reason
  settings({ port, allow: LOGIN })
  await until('the page runs', () => host.pages()[0])
  assert.equal((await get(port, '/')).status, 200)

  settings({ port: other })
  const said = await until('the config is refused', reason)
  assert.match(said, /ui settings refused: the config of the ui row is not valid: give both port and allow/)
  assert.equal((await get(port, '/')).status, 200, 'the page runs as before')

  settings({ port: other, allow: LOGIN, names: 'elsewhere/names.json' })
  await until('the new page runs', () => host.pages()[1])
  assert.equal((await get(other, '/')).status, 200)
  assert.equal(lives(host.pages()[0]!), false, 'the page of the config before is gone')
  assert.equal(existsSync(join(home, 'elsewhere', 'names.json')), true)

  settings()
  await until('the page ends', () => !lives(host.pages()[1]!))
  assert.equal(await host.kill('SIGTERM'), 0)
})

const STAND_IN = resolve(import.meta.dirname, '..', '..', 'ui', 'tests', 'support', 'tailscale.ts')

/**
 * The setting `serve` with the stand-in for `tailscale`, and the starts of it. The command is a wrapper that does not
 * `exec` the stand-in, so the stand-in is a child of the program the row runs.
 */
function standIn(t: TestContext, home: string) {
  const record = join(home, 'starts')
  const starts = () => (existsSync(record) ? readFileSync(record, 'utf8').split('\n').slice(0, -1).map((line) => JSON.parse(line) as { pid: number; args: string[]; listens: boolean }) : [])
  t.after(() => {
    for (const { pid } of starts()) if (lives(pid)) try { process.kill(pid, 'SIGKILL') } catch { /* It has ended since. */ }
  })
  return { starts, serve: { https: 8443, command: ['sh', '-c', '"$0" "$@"; exit $?', process.execPath, STAND_IN, record, 'stubborn'] } }
}

test('the command of serve runs while the page listens, and none stays after the page, the Host or both are killed, after a stop and after a change that takes serve away', { timeout: 300_000 }, async (t) => {
  const { home, settings, env } = site()
  const { starts, serve: served } = standIn(t, home)
  settings({ allow: LOGIN, serve: served })
  const ended = async (n: number, what: string) => until(`no command stays ${what}`, () => !lives(starts()[n]!.pid))
  const running = async (host: Awaited<ReturnType<typeof serve>>, n: number) => {
    const start = await until('the command runs', () => starts()[n])
    // The command can run before the line of the Host has arrived here.
    const [, port] = await until('the Host says where the page runs', () => /^ui: the page runs at http:\/\/127\.0\.0\.1:(\d+)\//m.exec(host.said()))
    assert.deepEqual([start.listens, start.args.slice(0, -1)], [true, ['serve', '--https=8443']])
    assert.match(start.args.at(-1)!, new RegExp(`^http://127\\.0\\.0\\.1:${port}/[0-9a-f]{32}$`))
    return host.pages().at(-1)!
  }

  let host = await serve(t, env, true)
  await running(host, 0)
  // Ctrl-C in a terminal: the signal reaches the group of the Host.
  process.kill(-host.pid, 'SIGINT')
  assert.equal(await host.kill('SIGCONT'), 0)
  assert.doesNotMatch(host.said(), /does not run|not served/, 'the Host ends the page itself')
  await ended(0, 'after a stop')

  host = await serve(t, env)
  const page = await running(host, 1)
  await host.kill('SIGKILL')
  await ended(1, 'after the Host is killed')
  await until('the page of a killed Host ends', () => !lives(page))

  host = await serve(t, env)
  const second = await running(host, 2)
  process.kill(host.pid, 'SIGKILL')
  process.kill(second, 'SIGKILL')
  await ended(2, 'after both are killed')

  host = await serve(t, env)
  await running(host, 3)
  settings({ port: await freePort(), allow: LOGIN })
  await ended(3, 'after serve is taken away')
  await until('the page of the new config runs', () => host.pages()[1])
  assert.equal(await host.kill('SIGTERM'), 0)
  assert.equal(starts().length, 4)
})

test('host check starts no page and no command, and makes no names file', { timeout: 300_000 }, async (t) => {
  const { home, settings, env } = site()
  const { starts, serve: served } = standIn(t, home)
  settings({ allow: LOGIN, serve: served })
  const run = spawnSync(process.execPath, [launcher, 'check'], { env, encoding: 'utf8', timeout: 60_000, killSignal: 'SIGKILL' })
  assert.equal(run.status, 0, run.stderr)
  assert.doesNotMatch(run.stderr, /^ui: /m)
  assert.equal(existsSync(join(home, 'ui')), false)
  assert.deepEqual(starts(), [])
})

test('a change of the row that cannot be applied leaves the page of the config before it started', { timeout: 300_000 }, async (t) => {
  const { home, settings } = site()
  let calls = 0
  let starts = 0
  const ctx = { get: (name: string) => (name === 'dashboard' ? { start: () => void starts++ } : undefined) }
  // The first mount fails; the second puts the config before it back.
  const reconcile = async () => {
    if (++calls === 1) throw new Error('the row does not mount')
  }
  settings()
  const follow = followSettings(ctx as never, resolve(import.meta.dirname, '..', 'cordis.yml'), join(home, 'cordis.patch.yml'), [], [], reconcile as never)
  t.after(() => follow.stop())
  settings({ port: 8787, allow: LOGIN })
  await until('the change is refused', () => follow.status().reason)
  assert.deepEqual([calls, starts], [2, 1])
})

test('a Schedule paused, changed and taken up again on the page is so in the running Host, with no restart', { timeout: 300_000, skip: process.platform !== 'linux' && 'a page on a port writes on Linux alone' }, async (t) => {
  const { home, env } = site()
  const port = await freePort()
  const { starts, serve: served } = standIn(t, home)
  // Without a Question, a Firing admits nothing and says so, which shows that it was made.
  writeFileSync(join(home, 'cordis.patch.yml'), `- id: ui
  config: { port: ${port}, allow: ${LOGIN}, schedules: true, serve: ${JSON.stringify(served)} }
- id: work
  config: { workspaces: [{ path: ${join(home, 'shop')}, check: { name: check, run: 'true' } }] }
- id: schedule
  config:
    schedules:
      - name: often
        project: shop
        workflow: research
        at: "*-*-* *:*:0/2"
      - name: rare
        project: shop
        workflow: research
        at: "2099-01-01 00:00:00"
`)
  const host = await serve(t, env)
  // The page is asked as the address asks it: under the target that the command was given.
  const under = (await until('the command runs', () => starts()[0])).args.at(-1)!
  const get = (path: string) => fetch(`${under}${path}`, { headers: { 'Tailscale-User-Login': LOGIN } })
  const status = async () => (await call(socketPath(home), 'host.status', {})).schedules
  const of = async (name: string) => (await status()).find((one) => one.name === name)
  const state = () => readFileSync(join(home, 'schedules', 'often.json'), 'utf8')
  await until('it fires', async () => (await of('often'))?.reason)

  const view = await (await get('/view.json')).json() as { settings: { token: string } }
  const page = 'machine.example.ts.net'
  const press = async (body: object) => {
    const answer = await fetch(`${under}/schedule`, { method: 'POST', headers: { 'Tailscale-User-Login': LOGIN, 'X-Forwarded-Host': page, Origin: `https://${page}`, 'content-type': 'application/json' }, body: JSON.stringify({ token: view.settings.token, ...body }) })
    assert.equal(answer.status, 200, await answer.text())
  }

  await press({ do: 'change', name: 'rare', at: '2098-01-01 00:00:00', was: { at: "2099-01-01 00:00:00" } })
  await until('the changed at is used', async () => (await of('rare'))?.nextAt?.startsWith('209') && (await of('rare'))!.nextAt! < '2098-06')

  await press({ do: 'pause', name: 'often' })
  await until('it is gone', async () => !(await of('often')))
  const paused = state()
  await sleep(4_500)
  assert.equal(state(), paused, 'a paused Schedule does not fire')

  const id = (await (await get('/view.json')).json() as { settings: { aside: { id: string }[] } }).settings.aside[0]!.id
  await press({ do: 'restore', id })
  await until('it is back', () => of('often'))
  const back = state()
  await until('it fires again', () => state() !== back)
  assert.equal((await call(socketPath(home), 'host.status', {})).settings?.reason, undefined)
  assert.equal(await host.kill('SIGTERM'), 0)
})
})
