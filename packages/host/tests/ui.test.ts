/** The `ui` row of a real Host, booted by the launcher in a home of its own: the page it runs beside the Host. */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type AddressInfo, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { call, socketPath } from '@system/api/socket'

const launcher = resolve(import.meta.dirname, '..', 'bin', 'host.ts')
const LOGIN = 'a@example.com'
const SECRET = 'invented-secret-of-the-host'

function site(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), 'system-host-ui-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const settings = (config?: object) => writeFileSync(join(home, 'cordis.patch.yml'), JSON.stringify(config === undefined ? [] : [{ id: 'ui', config }]))
  const { DSH_HOME: _dsh, ...rest } = process.env
  return { home, settings, env: { ...rest, SYSTEM_HOME: home, INVENTED_TOKEN: SECRET } }
}

/** A Host that serves: what it has said so far, and its end. */
async function serve(t: TestContext, env: NodeJS.ProcessEnv) {
  const child = spawn(process.execPath, [launcher, 'serve'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  t.after(() => void child.kill('SIGKILL'))
  let said = ''
  child.stderr.setEncoding('utf8').on('data', (text) => (said += text))
  const exited = new Promise<number | null>((done) => child.once('exit', done))
  await new Promise<void>((listening, failed) => {
    child.stdout.once('data', () => listening())
    void exited.then((code) => failed(new Error(`the Host ended with ${code}: ${said}`)))
  })
  /** The process of each page the Host said it runs, the latest last. */
  const pages = () => [...said.matchAll(/^ui: the page runs at .*, process (\d+)$/gm)].map((match) => Number(match[1]))
  return { said: () => said, pages, kill: (signal: NodeJS.Signals) => (child.kill(signal), exited) }
}

/** Waits until `ready` gives a value. */
async function until<T>(what: string, ready: () => T | Promise<T>, ms = 30_000): Promise<NonNullable<T>> {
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
const isFree = (port: number) => listen(port).then((server) => close(server).then(() => true), () => false)
const lives = (pid: number) => {
  try {
    // A process that ended and was not yet waited for is gone too.
    return process.platform === 'linux' ? !/^\d+ \(.*\) Z/s.test(readFileSync(`/proc/${pid}/stat`, 'utf8')) : process.kill(pid, 0)
  } catch {
    return false
  }
}
const get = (port: number, path: string) => fetch(`http://127.0.0.1:${port}${path}`, { headers: { 'Tailscale-User-Login': LOGIN } })

test('the row runs the page beside the Host and ends it with the Host, also a killed one; without its config there is none', { timeout: 120_000 }, async (t) => {
  const { home, settings, env } = site(t)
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
  assert.equal(lives(pid), false, 'the Host waited for the end of the page')
  assert.equal(await isFree(port), true)

  writeFileSync(names, '{"claude-code/1": {"label": "Night work"}}')
  const killed = await serve(t, env)
  const left = await until('the page runs', () => killed.pages()[0])
  await killed.kill('SIGKILL')
  await until('the page of a killed Host ends', () => !lives(left))
  assert.equal(await isFree(port), true)
  assert.match(readFileSync(names, 'utf8'), /Night work/, 'a names file that is there is left as it is')
})

test('a port that is taken does not stop the Host, and a page that ended by itself is started again after a pause', { timeout: 120_000 }, async (t) => {
  const { home, settings, env } = site(t)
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

test('a wrong config of the row is refused with a reason, at the boot and by the running Host, which applies a change', { timeout: 120_000 }, async (t) => {
  const { home, settings, env } = site(t)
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
  assert.equal(await isFree(port), true)
  assert.equal(existsSync(join(home, 'elsewhere', 'names.json')), true)

  settings()
  await until('the page ends', () => isFree(other))
  assert.equal(await host.kill('SIGTERM'), 0)
})
