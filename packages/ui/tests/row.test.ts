/** The `ui` row on its own: what the disposal of the row does, the command of `serve`, and what a Host does not show. */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type AddressInfo, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { apply, rowConfig, type Dashboard } from '../src/row.ts'

const STAND_IN = join(import.meta.dirname, 'support', 'tailscale.ts')
const LOGIN = 'a@example.com'
// Kept from before a test puts its own timers in place.
const timer = setTimeout
const sleep = (ms: number) => new Promise((done) => timer(done, ms))

async function until<T>(what: string, ready: () => T, ms = 20_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) {
    const value = ready()
    if (value) return value
  }
  throw new Error(`not in ${ms} ms: ${what}`)
}

const lives = (pid: number) => {
  try {
    return process.platform === 'linux' ? !/^\d+ \(.*\) Z/s.test(readFileSync(`/proc/${pid}/stat`, 'utf8')) : process.kill(pid, 0)
  } catch {
    return false
  }
}

const listen = (port = 0) => new Promise<Server>((done) => {
  const server = createServer().listen(port, '127.0.0.1', () => done(server))
})
const portOf = (server: Server) => (server.address() as AddressInfo).port
const close = (server: Server) => new Promise((done) => server.close(done))
async function freePort(): Promise<number> {
  const server = await listen()
  const port = portOf(server)
  await close(server)
  return port
}

interface Start { pid: number; args: string[]; env: string[]; listens: boolean }

/** A home of its own, what the row says, and the rows mounted, all of them disposed at the end of the test. */
function site(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), 'system-ui-r-'))
  const before = process.env.SYSTEM_HOME
  process.env.SYSTEM_HOME = home
  let said = ''
  const write = t.mock.method(process.stderr, 'write', (text: string) => ((said += text), true))
  const disposals: (() => Promise<void>)[] = []
  const record = join(home, 'starts')
  const starts = (): Start[] => (existsSync(record) ? readFileSync(record, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Start) : [])
  const pages = () => [...said.matchAll(/^ui: the page runs at http:\/\/127\.0\.0\.1:(\d+)\/, process (\d+)$/gm)].map(([, port, pid]) => ({ port: Number(port), pid: Number(pid) }))
  t.after(async () => {
    await Promise.all(disposals.map((dispose) => dispose()))
    write.mock.restore()
    // A test that failed leaves no stand-in behind.
    for (const { pid } of starts()) if (lives(pid)) process.kill(pid, 'SIGKILL')
    if (before === undefined) delete process.env.SYSTEM_HOME
    else process.env.SYSTEM_HOME = before
    rmSync(home, { recursive: true, force: true })
  })
  const mount = (config: object) => {
    let service!: Dashboard
    let dispose!: () => Promise<void>
    apply({ effect: (run) => (dispose = run()), provide: (_name, value) => (service = value) }, config)
    disposals.push(dispose)
    service.start()
    return dispose
  }
  const serve = (mode: string) => ({ https: 8443, command: [process.execPath, STAND_IN, record, mode] })
  return { home, mount, serve, starts, pages, said: () => said, count: (line: RegExp) => said.match(new RegExp(line, 'gm'))?.length ?? 0 }
}

test('a row that is mounted starts nothing until it is told to, and one that is told twice has one page', async (t) => {
  const { home, pages, said } = site(t)
  let service!: Dashboard
  let dispose!: () => Promise<void>
  apply({ effect: (run) => (dispose = run()), provide: (_name, value) => (service = value) }, { port: await freePort(), allow: LOGIN })
  t.after(() => dispose())
  await sleep(300)
  assert.equal(existsSync(join(home, 'ui')), false)
  service.start()
  service.start()
  await until('the page runs', () => pages()[0])
  await sleep(500)
  assert.equal(pages().length, 1)
  assert.doesNotMatch(said(), /does not run/, 'no second page was refused the port')
  // A process group of its own, so that Ctrl-C at the Host does not end the page and have it said to be started again.
  assert.equal(Number(execFileSync('ps', ['-o', 'pgid=', '-p', String(pages()[0]!.pid)])), pages()[0]!.pid)
})

test('the disposal of the row returns when the page has ended, also a page that does not answer SIGTERM, and the command ends first', { timeout: 60_000 }, async (t) => {
  const { mount, serve, starts, pages } = site(t)
  for (const signal of [undefined, 'SIGSTOP'] as const) {
    const n = starts().length
    const dispose = mount({ allow: LOGIN, serve: serve('stubborn') })
    const { pid } = await until('the page runs', () => pages()[n])
    const command = await until('the command runs', () => starts()[n])
    // A stopped process takes no SIGTERM, only SIGKILL.
    if (signal) process.kill(pid, signal)
    const disposed = dispose()
    if (signal) {
      await until('the command ends', () => !lives(command.pid), 1_500)
      assert.equal(lives(pid), true, 'before the page')
    }
    await disposed
    assert.equal(lives(pid), false, signal ?? 'a page that runs')
    await until('the command ends', () => !lives(command.pid))
  }
})

test('the command starts when the page listens, and ends when the page ends, however it ends', { timeout: 60_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { mount, serve, starts, pages, count } = site(t)
  mount({ allow: LOGIN, serve: serve('stay') })
  for (const n of [0, 1]) {
    const page = await until('the page runs', () => pages()[n])
    const command = await until('the command runs', () => starts()[n])
    assert.equal(command.listens, true)
    assert.deepEqual(command.args, ['serve', '--https=8443', `http://127.0.0.1:${page.port}`])
    assert.deepEqual(command.env.filter((key) => !['HOME', 'PATH', '__CF_USER_TEXT_ENCODING'].includes(key)), [])
    // A free port, asked of the system at each start.
    if (process.platform === 'linux') assert.match(readFileSync(`/proc/${page.pid}/cmdline`, 'utf8'), /--port\x000\x00/)
    await sleep(200)
    t.mock.timers.tick(2_000)
    await until('the command is said to run', () => count(/^ui: the address is served.*Available within your tailnet/m) === n + 1)
    process.kill(page.pid, 'SIGKILL')
    await until('the command of a page that was killed ends', () => !lives(command.pid))
    await until('it is said', () => count(/^ui: the page does not run.*SIGKILL/m) === n + 1)
    await sleep(100)
    t.mock.timers.tick(10_000)
  }
  // Said again for the same reason: the page ran in between.
  const page = await until('the page runs', () => pages()[2])
  process.kill(page.pid, 'SIGKILL')
  await until('it is said again', () => count(/^ui: the page does not run.*SIGKILL/m) === 3)

  // The guard, the parent of the command, killed alone: the command goes too, and both are started again.
  await sleep(100)
  t.mock.timers.tick(10_000)
  for (const n of [2, 3]) {
    const command = await until('the command runs', () => starts()[n])
    await sleep(200)
    t.mock.timers.tick(2_000)
    process.kill(Number(execFileSync('ps', ['-o', 'ppid=', '-p', String(command.pid)])), 'SIGKILL')
    await until('the command of a guard that was killed ends', () => !lives(command.pid))
    // Said again for the same reason: the command ran in between.
    await until('it is said', () => count(/^ui: the address is not served.*SIGKILL/m) === n - 1)
    await sleep(100)
    t.mock.timers.tick(10_000)
  }
})

test('a command that ends by itself or is not there leaves the page running, is tried again after the pause and is told once, with no login', { timeout: 60_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { home, mount, serve, starts, pages, said, count } = site(t)
  mount({ allow: LOGIN, serve: serve('ends') })
  const trouble = /^ui: the address is not served.*status 1 .*foreground listener already exists for port; signed in as <login>, owner <email>$/m
  const longest = () => Math.max(...said().split('\n').map((line) => line.length))
  await until('the reason is said', () => trouble.test(said()))
  for (const n of [2, 3]) {
    await sleep(100)
    t.mock.timers.tick(10_000)
    await until('the command is tried again', () => starts().length === n)
  }
  await sleep(300)
  assert.equal(count(/the address is not served/), 1)
  assert.ok(longest() < 700, `a line of ${longest()} characters`)
  assert.doesNotMatch(said(), /@example\.com|the address is served/)
  assert.equal((await fetch(`http://127.0.0.1:${pages()[0]!.port}/`, { headers: { 'Tailscale-User-Login': LOGIN } })).status, 200)
  assert.equal(pages().length, 1)

  const gone = join(home, 'no', 'tailscale')
  mount({ allow: LOGIN, serve: { https: 8443, command: [gone] } })
  await until('the program is said to be missing', () => said().includes(`there is no program ${gone}`))
  await sleep(100)
  t.mock.timers.tick(10_000)
  await sleep(500)
  assert.equal(said().split(`there is no program ${gone}`).length, 2, 'said once')
  assert.equal(pages().length, 2)
})

test('a row that was disposed starts nothing afterwards, neither one whose page ran nor one in its pause', { timeout: 60_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { home, mount, pages, said } = site(t)
  const taken = await listen()
  t.after(() => void taken.close())
  const running = mount({ port: await freePort(), allow: LOGIN, names: 'a/names.json' })
  await until('the page runs', () => pages()[0])
  const paused = mount({ port: portOf(taken), allow: LOGIN, names: 'b/names.json' })
  await until('the page is in its pause', () => /does not run.*EADDRINUSE/.test(said()))
  await running()
  await paused()
  // A start makes the names file again.
  for (const dir of ['a', 'b']) rmSync(join(home, dir), { recursive: true })
  t.mock.timers.tick(10_000)
  t.mock.timers.tick(10_000)
  assert.deepEqual(['a', 'b'].filter((dir) => existsSync(join(home, dir))), [])
})

test('a page or command that cannot be started for want of file descriptors is tried again, and the process lives', { timeout: 60_000 }, (t) => {
  const { home } = site(t)
  const record = join(home, 'starts')
  const script = `
    import { closeSync, openSync } from 'node:fs'
    import { apply } from ${JSON.stringify(join(import.meta.dirname, '..', 'src', 'row.ts'))}
    const timer = setTimeout, pauses = []
    // The pause of the row is run by hand; every other timer runs as ever.
    globalThis.setTimeout = (run, ms, ...rest) => (ms === 10_000 ? pauses.push(run) : timer(run, ms, ...rest))
    const sleep = (ms) => new Promise((done) => timer(done, ms))
    let said = '', held = []
    const exhaust = () => { try { for (;;) held.push(openSync('/dev/null')) } catch {} }
    const release = () => held.splice(0).forEach((fd) => closeSync(fd))
    const until = async (line) => { while (!line.test(said)) await sleep(20); said = '' }
    const again = () => pauses.splice(0).forEach((run) => run())
    let onPage
    process.stderr.write = (text) => { said += text; if (/the page runs/.test(text)) onPage?.(); return true }
    let service, dispose
    apply({ effect: (run) => (dispose = run()), provide: (_, value) => (service = value) }, { allow: 'a@example.com', serve: { https: 8443, command: [process.execPath, ${JSON.stringify(STAND_IN)}, ${JSON.stringify(record)}, 'stay'] } })

    // The page, at the first start and at a later one.
    exhaust(); service.start()
    await until(/the page does not run.*EMFILE/); release()
    // The command, at the first start: nothing is left to it when the page says it runs.
    onPage = exhaust; again()
    await until(/the address is not served.*EMFILE/); release(); onPage = undefined
    // The command at a later start.
    again(); await sleep(1500)
    const { pid } = JSON.parse((await import('node:fs')).readFileSync(${JSON.stringify(record)}, 'utf8').trim())
    said = ''; process.kill(pid, 'SIGKILL'); await until(/the address is not served/)
    exhaust(); again(); await until(/the address is not served.*EMFILE/); release()
    await dispose()
    process.stdout.write('lived')
  `
  const run = spawnSync('sh', ['-c', 'ulimit -n 128; exec "$0" --input-type=module -e "$1"', process.execPath, script], { encoding: 'utf8', timeout: 40_000 })
  assert.deepEqual([run.status, run.stdout], [0, 'lived'], run.stderr)
})

test('a config is refused without a value of it: no port without serve, and a serve that does not fit', () => {
  const serve = { https: 8443 }
  const fits = rowConfig({ allow: LOGIN, serve })!
  assert.deepEqual([fits.port, fits.serve], [undefined, { https: 8443, command: ['tailscale'] }])
  assert.equal(rowConfig({ port: 8787, allow: LOGIN, serve })!.port, 8787)
  const first = process.getuid!() === 0 ? 1 : process.platform === 'linux' ? Number(readFileSync('/proc/sys/net/ipv4/ip_unprivileged_port_start', 'utf8')) : 1024
  for (const [config, why] of [
    [{ allow: LOGIN }, /give both port and allow/],
    [{ serve }, /serve needs allow/],
    [{ port: 8787, serve }, /serve needs allow/],
    [{ allow: LOGIN, serve: true }, /serve is a list of settings/],
    [{ allow: LOGIN, serve: {} }, /serve.https is a whole number/],
    [{ allow: LOGIN, serve: { https: 0 } }, /serve.https is a whole number/],
    [{ allow: LOGIN, serve: { https: 8443, funnel: true } }, /serve has no setting funnel/],
    [{ allow: LOGIN, serve: { https: 8443, command: 'tailscale' } }, /serve.command is a program/],
    [{ allow: LOGIN, serve: { https: 8443, command: [] } }, /serve.command is a program/],
    [{ allow: LOGIN, serve: { https: 8443, command: ['tailscale', ''] } }, /serve.command is a program/],
    [{ allow: LOGIN, port: 8787, names: '~/names.json' }, /names is a path, and ~ is not your home/],
    ...(first > 1 ? [[{ allow: LOGIN, port: first - 1 }, /port is one that only root can take/] as const] : []),
  ] as const) {
    assert.throws(() => rowConfig(config), why, JSON.stringify(config))
  }
  assert.equal(rowConfig({ allow: LOGIN, port: Math.max(first, 1) })!.port, Math.max(first, 1))
})
