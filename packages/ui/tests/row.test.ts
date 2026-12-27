/** The `ui` row on its own: what the disposal of the row does, the command of `serve`, and what a Host does not show. */
import assert from 'node:assert/strict'
import { ChildProcess, execFileSync, spawn, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { createServer, type AddressInfo, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { apply, rowConfig, type Dashboard } from '../src/row.ts'

const STAND_IN = join(import.meta.dirname, 'support', 'tailscale.ts')
const LOGIN = 'a@example.com'
const COMMAND = join(import.meta.dirname, 'support', 'approve-command.ts')
const APPROVE = join(import.meta.dirname, '..', 'bin', 'approve.ts')
const UI = join(import.meta.dirname, '..', 'bin', 'ui.ts')
const HEAD = 'a'.repeat(40)
// Kept from before a test puts its own timers in place.
const timer = setTimeout
const sleep = (ms: number) => new Promise((done) => timer(done, ms))

/** What the row of the test that runs has said, for the error of a wait. */
let heard = () => ''

/** The limit ends only a test that hangs: on a machine under load each start of a process can take seconds. */
async function until<T>(what: string, ready: () => T, ms = 60_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) {
    const value = ready()
    if (value) return value
  }
  throw new Error(`not in ${ms} ms: ${what}; the row said: ${heard()}`)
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

/**
 * Mocked timers. A tick passes by a timer that is not set yet, and how soon the row sets one depends on the load of the
 * machine, so `pause` waits until it has set `more` of its 10 s pauses since the last tick, and only then ticks. `due`
 * tells whether one was set since.
 */
function clock(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const set = t.mock.method(globalThis, 'setTimeout')
  const pauses = () => set.mock.calls.filter((call) => call.arguments[1] === 10_000).length
  let ticked = 0
  return {
    tick: (ms: number) => t.mock.timers.tick(ms),
    due: () => pauses() > ticked,
    async pause(more = 1) {
      await until('the pause is set', () => pauses() >= ticked + more)
      ticked = pauses()
      t.mock.timers.tick(10_000)
    },
  }
}

/** Waits until what a process had written by now is read: a whole turn of the loop, its poll for input included. */
const read = async () => {
  for (let turn = 0; turn < 2; turn++) await new Promise(setImmediate)
}

/**
 * Sees each process that is started. `page` gives another script to run in place of the page, and `line` is called in
 * place of each listener of what a page writes, with the process and the listener.
 */
function starting(t: TestContext, { page, line }: { page?: string; line?: (child: ChildProcess, pass: () => void) => void }) {
  type Spawn = (this: ChildProcess, options: { args: string[] }) => unknown
  const proto = ChildProcess.prototype as unknown as { spawn: Spawn }
  const original = proto.spawn
  const seen: { args: string[]; child: ChildProcess }[] = []
  t.mock.method(proto, 'spawn', function (this: ChildProcess, options: { args: string[] }) {
    const isPage = options.args[1]!.endsWith(join('bin', 'ui.ts'))
    seen.push({ args: options.args, child: this })
    if (isPage && page) options.args = [options.args[0]!, page, ...options.args.slice(2)]
    const result = original.call(this, options)
    if (isPage && line) {
      const stdout = this.stdout as unknown as { on(event: string, listener: (chunk: unknown) => void): unknown }
      const on = stdout.on.bind(stdout)
      stdout.on = (event, listener) => on(event, event === 'data' ? (chunk) => line(this, () => listener(chunk)) : listener)
    }
    return result
  })
  return { pages: () => seen.filter(({ args }) => args[1]!.endsWith('ui.ts')), commands: () => seen.filter(({ args }) => args[1]!.endsWith('guard.ts')) }
}

interface Start { pid: number; args: string[]; env: string[]; listens: boolean }

/** A home of its own, what the row says, and the rows mounted, all of them disposed at the end of the test. */
function site(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), 'system-ui-r-'))
  const before = process.env.SYSTEM_HOME
  process.env.SYSTEM_HOME = home
  let said = ''
  const write = t.mock.method(process.stderr, 'write', (text: string) => ((said += text), true))
  heard = () => said
  const disposals: (() => Promise<void>)[] = []
  const record = join(home, 'starts')
  const starts = (): Start[] => (existsSync(record) ? readFileSync(record, 'utf8').split('\n').slice(0, -1).map((line) => JSON.parse(line) as Start) : [])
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
  /** The target that the start `n` of the command was given: where its page is asked. */
  const target = async (n: number) => (await until('the command runs', () => starts()[n])).args.at(-1)!
  return { home, mount, serve, starts, target, pages, said: () => said, count: (line: RegExp) => said.match(new RegExp(line, 'gm'))?.length ?? 0 }
}

test('a row that is mounted starts nothing until it is told to, and one that is told twice has one page', async (t) => {
  const { home, mount, pages, said } = site(t)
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

  // A names file that cannot be made, here below a plain file, keeps no page from running.
  writeFileSync(join(home, 'plain'), '')
  mount({ port: await freePort(), allow: LOGIN, names: 'plain/below/names.json' })
  await until('the page runs or is said not to', () => pages()[1] ?? /does not run/.test(said()))
  assert.equal(pages().length, 2, said())
  assert.match(said(), /^ui: the names file cannot be made: /m)
})

test('the disposal of the row returns when the page has ended, also a page that does not answer SIGTERM, and the command ends first', { timeout: 300_000 }, async (t) => {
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

test('the command starts when the page listens, and ends when the page ends, however it ends', { timeout: 300_000 }, async (t) => {
  const { tick, pause } = clock(t)
  const { mount, serve, starts, target, pages, count } = site(t)
  mount({ allow: LOGIN, serve: serve('stay') })
  const paths: string[] = []
  const asks = async (url: string) => (await fetch(url, { headers: { 'Tailscale-User-Login': LOGIN } })).status
  for (const n of [0, 1]) {
    const page = await until('the page runs', () => pages()[n])
    const command = await until('the command runs', () => starts()[n])
    assert.equal(command.listens, true)
    const path = new URL(await target(n)).pathname
    assert.match(path, /^\/[0-9a-f]{32}$/)
    assert.deepEqual(command.args, ['serve', '--https=8443', `http://127.0.0.1:${page.port}${path}`])
    // The page started again holds the path of its own command, and no longer the one before.
    assert.equal(await asks(`http://127.0.0.1:${page.port}${path}/`), 200)
    for (const before of paths) assert.deepEqual([path === before, await asks(`http://127.0.0.1:${page.port}${before}/`)], [false, 403])
    paths.push(path)
    if (process.platform === 'linux') assert.doesNotMatch(readFileSync(`/proc/${page.pid}/cmdline`, 'utf8'), new RegExp(path.slice(1)))
    assert.deepEqual(command.env.filter((key) => !['HOME', 'PATH', '__CF_USER_TEXT_ENCODING'].includes(key)), [])
    // A free port, asked of the system at each start.
    if (process.platform === 'linux') assert.match(readFileSync(`/proc/${page.pid}/cmdline`, 'utf8'), /--port\x000\x00/)
    await read()
    tick(2_000)
    await until('the command is said to run', () => count(/^ui: the address is served.*Available within your tailnet/m) === n + 1)
    process.kill(page.pid, 'SIGKILL')
    await until('the command of a page that was killed ends', () => !lives(command.pid))
    await until('it is said', () => count(/^ui: the page does not run.*SIGKILL/m) === n + 1)
    await pause()
  }
  // Said again for the same reason: the page ran in between.
  const page = await until('the page runs', () => pages()[2])
  process.kill(page.pid, 'SIGKILL')
  await until('it is said again', () => count(/^ui: the page does not run.*SIGKILL/m) === 3)

  // The guard, the parent of the command, killed alone: the command goes too, and both are started again.
  await pause()
  for (const n of [2, 3]) {
    const command = await until('the command runs', () => starts()[n])
    // A command started again, beside a page that stayed, is given the path of that page.
    assert.equal(await asks(`${await target(n)}/`), 200)
    tick(2_000)
    process.kill(Number(execFileSync('ps', ['-o', 'ppid=', '-p', String(command.pid)])), 'SIGKILL')
    await until('the command of a guard that was killed ends', () => !lives(command.pid))
    // Said again for the same reason: the command ran in between.
    await until('it is said', () => count(/^ui: the address is not served.*SIGKILL/m) === n - 1)
    await pause()
  }
})

test('a command that ends by itself or is not there leaves the page running, is tried again after the pause and is told once, with no login', { timeout: 300_000 }, async (t) => {
  const { pause, due } = clock(t)
  const real = performance.now.bind(performance)
  let later = 0
  t.mock.method(performance, 'now', () => real() + later)
  const { home, mount, serve, starts, target, pages, said, count } = site(t)
  const { commands } = starting(t, {})
  mount({ allow: LOGIN, serve: serve('ends') })
  const trouble = /^ui: the address is not served.*status 1 .*foreground listener already exists for port; signed in as <login>, owner <email>$/m
  const longest = () => Math.max(...said().split('\n').map((line) => line.length))
  await until('the reason is said', () => trouble.test(said()))
  const unrecorded = () => commands().length - starts().length
  /**
   * Until the stand-in has recorded `n` starts. A start can end before it is recorded: the next one then comes a pause later.
   * Each pause is followed by one start, recorded or not.
   */
  const again = async (n: number) => {
    for (let tries = 0; starts().length < n && tries < 5; tries++) {
      const before = commands().length
      await pause()
      assert.equal(commands().length, before + 1, 'one pause, one more start')
      await until('the start is recorded or has ended', () => starts().length >= n || due())
    }
    assert.equal(starts().length, n)
  }
  for (const n of [2, 3]) await again(n)
  // The end of the third is heard: the pause after it is set. A reason that stays is not said again, however long.
  later = 60 * 60_000
  const earlier = unrecorded()
  await again(4)
  // A start that ended unrecorded since then may have ended for a reason of its own, which is said.
  const others = unrecorded() - earlier
  await pause()
  assert.equal(count(trouble), 1)
  assert.ok(count(/the address is not served/) <= 1 + others, said())
  assert.ok(longest() < 700, `a line of ${longest()} characters`)
  assert.doesNotMatch(said(), /@example\.com|the address is served/)
  assert.equal((await fetch(`${await target(0)}/`, { headers: { 'Tailscale-User-Login': LOGIN } })).status, 200)
  assert.equal(pages().length, 1)

  const gone = join(home, 'no', 'tailscale')
  mount({ allow: LOGIN, serve: { https: 8443, command: [gone] } })
  await until('the program is said to be missing', () => said().includes(`there is no program ${gone}`))
  // Both rows wait; then both have tried once more and wait again.
  await pause(2)
  await pause(2)
  assert.equal(said().split(`there is no program ${gone}`).length, 2, 'said once')
  assert.equal(pages().length, 2)
})

test('a row that was disposed starts nothing afterwards, neither one whose page ran nor one in its pause', { timeout: 300_000 }, async (t) => {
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

test('a page or command that cannot be started for want of file descriptors is tried again, and the process lives', { timeout: 300_000 }, (t) => {
  const { home } = site(t)
  const record = join(home, 'starts')
  const script = `
    import { closeSync, openSync } from 'node:fs'
    import { apply } from ${JSON.stringify(join(import.meta.dirname, '..', 'src', 'row.ts'))}
    const timer = setTimeout, pauses = []
    // The pause of the row, its one timer of more than 2 s, is run by hand; every other timer runs as ever.
    const asked = []
    globalThis.setTimeout = (run, ms, ...rest) => (ms > 2_000 ? pauses.push({ run, ms }) : timer(run, ms, ...rest))
    const sleep = (ms) => new Promise((done) => timer(done, ms))
    // Ten minutes pass between two readings of the clock, so each reason that differs from the one before is said.
    let clock = 0
    performance.now = () => (clock += 600_000)
    let said = '', held = []
    const exhaust = () => { try { for (;;) held.push(openSync('/dev/null')) } catch {} }
    const release = () => held.splice(0).forEach((fd) => closeSync(fd))
    // The row asks for its pause as it says why.
    const until = async (line) => { while (!line.test(said)) await sleep(20); said = ''; asked.push(pauses.at(-1)?.ms) }
    const again = () => pauses.splice(0).forEach(({ run }) => run())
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
    again()
    const { existsSync, readFileSync } = await import('node:fs')
    while (!existsSync(${JSON.stringify(record)}) || !readFileSync(${JSON.stringify(record)}, 'utf8').endsWith('\\n')) await sleep(20)
    const { pid } = JSON.parse(readFileSync(${JSON.stringify(record)}, 'utf8').trim())
    said = ''; process.kill(pid, 'SIGKILL'); await until(/the address is not served/)
    exhaust(); again(); await until(/the address is not served.*EMFILE/); release()
    await dispose()
    process.stdout.write('lived ' + asked)
  `
  const run = spawnSync('sh', ['-c', 'ulimit -n 128; exec "$0" --input-type=module -e "$1"', process.execPath, script], { encoding: 'utf8', timeout: 120_000 })
  assert.deepEqual([run.status, run.stdout], [0, 'lived 10000,10000,10000,10000'], run.stderr)
})

test('the first line of a page that is read after its row was disposed, or after the page ended, starts no command', { timeout: 300_000 }, async (t) => {
  const { mount, serve, pages } = site(t)
  let before!: (child: ChildProcess, pass: () => void) => void
  const seen = starting(t, { line: (child, pass) => before(child, pass) })

  let disposed: Promise<void> | undefined
  let dispose!: () => Promise<void>
  before = (_child, pass) => {
    disposed = dispose()
    pass()
  }
  dispose = mount({ allow: LOGIN, serve: serve('stay') })
  await until('the line is read', () => disposed)
  await disposed
  assert.equal(seen.commands().length, 0, 'disposed')

  let passed = false
  before = (child, pass) => {
    child.once('exit', () => {
      pass()
      passed = true
    })
    child.kill('SIGKILL')
  }
  mount({ allow: LOGIN, serve: serve('stay') })
  await until('the line of the page that ended is read', () => passed)
  assert.equal(seen.commands().length, 0, 'ended')
  assert.equal(pages().length, 0)
})

test('the first line of a page is read up to its end, and a page whose line is not its address did not start', { timeout: 300_000 }, async (t) => {
  const { home, mount, pages, said } = site(t)
  const script = join(home, 'page.mjs')
  const seen = starting(t, { page: script })
  for (const [n, write] of ["'ui: hello\\n'", "'ui: http://127.0.0.1:1/'.repeat(10_000)"].entries()) {
    writeFileSync(script, `process.stdout.write(${write}); setInterval(() => {}, 60_000)`)
    mount({ port: 8787, allow: LOGIN })
    await until('it is said', () => said().match(/^ui: the page does not run.*its first line is not its address$/gm)?.length === n + 1)
    await until('the page is ended', () => !lives(seen.pages()[n]!.child.pid!))
  }
  assert.equal(pages().length, 0)
  writeFileSync(script, `process.stdout.write('ui: http://127.0.0.1:'); setTimeout(() => process.stdout.write('1234/\\n'), 500); setTimeout(() => process.stdout.write('more\\n'), 700); setInterval(() => {}, 60_000)`)
  mount({ port: 8787, allow: LOGIN })
  await until('the page runs', () => pages()[0])
  assert.equal(pages()[0]!.port, 1234)
  // What it writes after its first line starts nothing again.
  await sleep(1_000)
  assert.equal(pages().length, 1)
})

test('a reason that changes each time, such as one with an ID, is said once in five minutes', { timeout: 300_000 }, async (t) => {
  const { pause } = clock(t)
  const real = performance.now.bind(performance)
  let later = 0
  t.mock.method(performance, 'now', () => real() + later)
  const { mount, serve, starts, count } = site(t)
  mount({ allow: LOGIN, serve: serve('ids') })
  // Four digits of the ID can be of the path too, and are then not said.
  const told = /^ui: the address is not served.*request \S+ failed/
  await until('the reason is said', () => count(told) === 1)
  for (const n of [2, 3]) {
    await pause()
    await until('the command is tried again', () => starts().length === n)
  }
  await pause()
  await until('the command is tried again', () => starts().length === 4)
  assert.equal(count(told), 1)
  later = 5 * 60_000
  await pause()
  await until('the changed reason is said after five minutes', () => count(told) === 2)
})

test('a config is refused without a value of it: no port without serve, and a serve that does not fit', () => {
  const serve = { https: 8443 }
  const fits = rowConfig({ allow: LOGIN, serve })!
  assert.deepEqual([fits.port, fits.serve], [undefined, { https: 8443, command: ['tailscale'] }])
  assert.equal(rowConfig({ port: 8787, allow: LOGIN, serve })!.port, 8787)
  // The Changelog only reads, so it needs no serve.
  assert.deepEqual([rowConfig({ port: 8787, allow: LOGIN, changelog: 'example/shop' })!.changelog, 'changelog' in fits], ['example/shop', false])
  const first = process.getuid!() === 0 ? 1 : process.platform === 'linux' ? Number(readFileSync('/proc/sys/net/ipv4/ip_unprivileged_port_start', 'utf8')) : 1024
  for (const [config, why] of [
    [LOGIN, 'it is no list of settings'],
    [{ port: 8787, allow: LOGIN, host: 'example.com' }, 'it has no setting host'],
    [{ port: 65536, allow: LOGIN }, 'port is a whole number from 1 to 65535'],
    [{ port: 8787, allow: LOGIN, names: ['names.json'] }, 'names is a path'],
    [{ port: 8787, allow: `${LOGIN} b` }, 'allow is one login, with no space in it'],
    [{ allow: LOGIN }, 'give both port and allow, or neither'],
    [{ serve }, 'serve needs allow'],
    [{ port: 8787, serve }, 'serve needs allow'],
    [{ allow: LOGIN, serve: true }, 'serve is a list of settings'],
    [{ allow: LOGIN, serve: {} }, 'serve.https is a whole number from 1 to 65535'],
    [{ allow: LOGIN, serve: { https: 0 } }, 'serve.https is a whole number from 1 to 65535'],
    [{ allow: LOGIN, serve: { https: 8443, funnel: true } }, 'serve has no setting funnel'],
    [{ allow: LOGIN, serve: { https: 8443, command: 'tailscale' } }, 'serve.command is a program and its options, as a list of texts'],
    [{ allow: LOGIN, serve: { https: 8443, command: [] } }, 'serve.command is a program and its options, as a list of texts'],
    [{ allow: LOGIN, serve: { https: 8443, command: ['tailscale', ''] } }, 'serve.command is a program and its options, as a list of texts'],
    ...[true, '', 'shop', 'example/..', 'https://github.com/example/shop', '--approve=/x'].map((changelog) => [{ port: 8787, allow: LOGIN, changelog }, 'changelog is a text of the form owner/name'] as const),
    [{ changelog: 'example/shop' }, 'changelog needs allow'],
    [{ allow: LOGIN, port: 8787, names: '~/names.json' }, 'names is a path, and ~ is not your home in it'],
    ...(first > 1 ? [[{ allow: LOGIN, port: first - 1 }, 'port is one that only root can take'] as const] : []),
  ] as const) {
    assert.throws(() => rowConfig(config), { message: `the config of the ui row is not valid: ${why}` }, JSON.stringify(config))
  }
  assert.equal(rowConfig({ allow: LOGIN, port: Math.max(first, 1) })!.port, Math.max(first, 1))
})

const linux = { skip: process.platform !== 'linux' && 'an approval on a port needs the guard of Linux', timeout: 300_000 }
const PAGE = { 'Tailscale-User-Login': LOGIN, Origin: 'https://machine.example.ts.net', 'X-Forwarded-Host': 'machine.example.ts.net', 'content-type': 'application/json' }

/**
 * The stand-in in place of `bin/approve.ts` in what a page is given, and the command the row gave. `options` is given to
 * the Node of a page with the button.
 */
function standingIn(t: TestContext, options?: string) {
  type Spawn = (this: ChildProcess, options: { envPairs?: string[] }) => unknown
  const proto = ChildProcess.prototype as unknown as { spawn: Spawn }
  const original = proto.spawn
  const given: string[] = []
  t.mock.method(proto, 'spawn', function (this: ChildProcess, spawned: { envPairs?: string[] }) {
    spawned.envPairs = spawned.envPairs?.flatMap((pair) => {
      if (!pair.startsWith('SYSTEM_UI_APPROVE=')) return [pair]
      given.push(pair.slice(pair.indexOf('=') + 1))
      return [pair.replace(JSON.stringify(APPROVE), JSON.stringify(COMMAND)), ...(options ? [`NODE_OPTIONS=${options}`] : [])]
    })
    return original.call(this, spawned)
  })
  return given
}

/** A client of the page on `port`. */
async function approver(at: string) {
  const { approve } = (await (await fetch(`${at}/view.json`, { headers: PAGE })).json()) as { approve?: { repository: string; token: string } }
  const press = (body: object) => fetch(`${at}/approve`, { method: 'POST', headers: PAGE, body: JSON.stringify({ token: approve?.token, ...body }) })
  const state = async () => (await (await fetch(`${at}/approve?number=41`, { headers: PAGE })).json()) as { read?: { failed?: string; answer?: string; shown?: string }; merge?: { merged?: unknown } }
  const ended = async <T>(what: string, ready: (now: Awaited<ReturnType<typeof state>>) => T) => {
    for (const end = Date.now() + 120_000; Date.now() < end; await sleep(20)) {
      const found = ready(await state())
      if (found) return found
    }
    throw new Error(`not in time: ${what}`)
  }
  return { approve, press, ended }
}

/** What the stand-in command answers and was sent; its path is the checkout the row is given. */
function says(home: string, merge: object = {}) {
  const checkout = join(home, 'check out')
  const url = 'https://github.com/example/shop/pull/41'
  writeFileSync(checkout, JSON.stringify({
    read: { out: `${JSON.stringify({ ok: true, number: 41, title: 'A receipt', head: HEAD, url, answer: 'merge', reasons: [] })}\n` },
    merge: { out: `${JSON.stringify({ ok: true, number: 41, head: HEAD, url, merged: true })}\n`, ...merge },
  }))
  const lines = (suffix: string) => (existsSync(`${checkout}${suffix}`) ? readFileSync(`${checkout}${suffix}`, 'utf8').split('\n').slice(0, -1) : [])
  return { checkout, approve: { repository: 'example/shop', checkout }, asked: () => lines('.log').map((line) => JSON.parse(line) as object), envs: () => lines('.env').map((line) => JSON.parse(line) as Record<string, string>), pids: () => lines('.pids').map(Number) }
}

test('a row with approve runs a page whose read and merge reach approve.ts with the checkout, HOME, PATH and SYSTEM_HOME alone; one without it has no button, and one with changelog gives its command the same three', linux, async (t) => {
  const { home, mount, serve, pages, target } = site(t)
  const given = standingIn(t)
  process.env.INVENTED_TOKEN = 'invented'
  t.after(() => void delete process.env.INVENTED_TOKEN)
  const command = says(home)
  const dispose = mount({ port: await freePort(), allow: LOGIN, serve: serve('stay'), approve: command.approve })
  const page = await approver(await target(0))
  assert.equal(page.approve?.repository, 'example/shop')
  assert.deepEqual(given.map((one) => JSON.parse(one)), [{ repository: 'example/shop', command: [process.execPath, APPROVE, command.checkout] }])
  await page.press({ do: 'read', number: 41 })
  await page.ended('read', (now) => now.read)
  await page.press({ do: 'merge', number: 41, head: HEAD, shown: (await page.ended('read', (now) => now.read)).shown })
  await page.ended('merge', (now) => now.merge?.merged)
  const { pressed } = command.asked()[1] as { pressed?: string }
  assert.ok(pressed)
  assert.deepEqual(command.asked(), [{ do: 'read', number: 41 }, { do: 'merge', number: 41, head: HEAD, answer: 'merge', reasons: [], pressed }])
  for (const env of command.envs()) assert.deepEqual(env, { HOME: process.env.HOME, PATH: process.env.PATH, SYSTEM_HOME: home })
  await dispose()

  mount({ port: await freePort(), allow: LOGIN })
  const second = await until('the page runs', () => pages()[1])
  assert.doesNotMatch(readFileSync(`/proc/${second.pid}/environ`, 'utf8'), /(^|\0)(HOME|PATH|SYSTEM_UI_APPROVE)=/)
  const bare = await approver(`http://127.0.0.1:${second.port}`)
  assert.equal(bare.approve, undefined)
  assert.equal((await bare.press({ do: 'read', number: 41 })).status, 405)
  assert.equal(command.asked().length, 2)

  // With `changelog` and without `approve`, a `gh` that writes down what it was given.
  const bin = join(home, 'bin')
  const seen = join(home, 'gh.env')
  mkdirSync(bin)
  writeFileSync(join(bin, 'gh'), `#!${process.execPath}\nconst fs = require('node:fs')\nfs.writeFileSync('${seen}.part', JSON.stringify(process.env))\nfs.renameSync('${seen}.part', '${seen}')\n`, { mode: 0o755 })
  const before = process.env.PATH
  process.env.PATH = `${bin}:${before}`
  t.after(() => void (process.env.PATH = before))
  mount({ port: await freePort(), allow: LOGIN, serve: serve('stay'), changelog: 'example/shop' })
  assert.equal((await fetch(`${await target(1)}/changelog.json`, { headers: PAGE })).status, 200)
  await until('gh runs', () => existsSync(seen))
  // Neither the login nor the path of the page, nor what the Host has beside them. The last is of the command itself.
  assert.deepEqual(JSON.parse(readFileSync(seen, 'utf8')), { HOME: process.env.HOME, PATH: process.env.PATH, SYSTEM_HOME: home, GH_PROMPT_DISABLED: '1' })
})

test('with serve the port answers a request only under the path of the target that the command was given', linux, async (t) => {
  const { home, mount, serve, pages, target, said } = site(t)
  standingIn(t)
  const command = says(home)
  mount({ port: await freePort(), allow: LOGIN, serve: serve('stay'), approve: command.approve })
  const under = await target(0)
  const bare = `http://127.0.0.1:${pages()[0]!.port}`
  const secret = new URL(under).pathname.slice(1)
  const page = await approver(under)

  const press = { method: 'POST', headers: PAGE, body: JSON.stringify({ token: page.approve!.token, do: 'read', number: 41 }) }
  const refused: [string, RequestInit][] = [
    ...['/', '/view.json', '/approve?number=41', `/${'0'.repeat(32)}/view.json`, `//${secret}/view.json`].map((path): [string, RequestInit] => [`${bare}${path}`, { headers: PAGE }]),
    // The path ends at a slash: a first segment that only begins with it is another.
    ...[`${under}x/view.json`, `${under}view.json`, under].map((url): [string, RequestInit] => [url, { headers: PAGE }]),
    [`${bare}/approve`, press],
    // The path alone is not enough: the login is asked for as before.
    [`${under}/view.json`, {}],
  ]
  for (const [url, init] of refused) {
    const answer = await fetch(url, init)
    assert.deepEqual([answer.status, await answer.text()], [403, 'Not allowed.\n'], url)
  }
  assert.deepEqual(command.asked(), [])

  for (const path of ['/', '/view.json']) {
    const answer = await fetch(`${under}${path}`, { headers: PAGE })
    assert.equal(answer.status, 200, path)
    assert.ok(!(await answer.text()).includes(secret), `${path} does not tell the path`)
  }
  await page.press({ do: 'read', number: 41 })
  await page.ended('read', (now) => now.read)
  assert.deepEqual(command.asked(), [{ do: 'read', number: 41 }])
  assert.ok(!said().includes(secret))
})

test('what the command of serve prints of its target reaches the log without the path, also the end of a path alone', { timeout: 300_000 }, async (t) => {
  const { mount, serve, target, said } = site(t)
  mount({ allow: LOGIN, serve: serve('stay') })
  const stays = new URL(await target(0)).pathname.slice(1)
  await until('the address is said to be served', () => /^ui: the address is served.*proxy http:\/\/127\.0\.0\.1:\d+\/<path>$/m.test(said()))

  mount({ allow: LOGIN, serve: serve('cut') })
  const cut = new URL(await target(1)).pathname.slice(1)
  await until('the reason is said', () => /^ui: the address is not served.*bye$/m.test(said()))
  for (const secret of [stays, cut]) assert.ok(!said().includes(secret.slice(-16)), said())
})

test('a target that the command of serve prints in pieces or only in part reaches the log without any part of the path', { timeout: 300_000 }, async (t) => {
  // The clock stands, so the line of a command that serves is not said before the test lets it.
  const { tick } = clock(t)
  const { home, mount, serve, target, said } = site(t)
  /** The line said of the start `n` of a command, which has to be `line`, with no four characters of its path in a row. */
  const holds = async (n: number, line: RegExp) => {
    const secret = new URL(await target(n)).pathname.slice(1)
    const lines = () => said().match(/^ui: the address .*$/gm) ?? []
    const last = (await until('the command is spoken of', () => lines()[n]))!
    assert.match(last, line)
    // A port can hold four digits that the path has too.
    const rest = last.replace(/127\.0\.0\.1:\d+|port 8443/g, '')
    for (let at = 0; at + 4 <= secret.length; at++) assert.ok(!rest.includes(secret.slice(at, at + 4)), `${secret.slice(at)} in: ${last}`)
  }
  const dispose = mount({ allow: LOGIN, serve: serve('pieces') })
  await holds(0, /^ui: the address is not served.*proxy http:\/\/127\.0\.0\.1:\d+\/<path> \| bye$/)
  await dispose()

  /** A command that writes `output`, an expression of its target `url`, whose last 16 characters are half of the path. */
  const writes = (output: string, stays = false) => ({ https: 8443, command: [process.execPath, '-e', `
    const url = process.argv.at(-1)
    process.stdout.write(${output})
    require('node:fs').appendFileSync(${JSON.stringify(join(home, 'starts'))}, JSON.stringify({ pid: process.pid, args: [url] }) + '\\n')
    ${stays ? 'setInterval(() => {}, 60_000)' : 'process.exitCode = 1'}
  `] })
  const cases: [output: string, line: RegExp, stays?: boolean][] = [
    ["'proxy ' + url.slice(0, -16)", /is not served.*proxy http:\/\/127\.0\.0\.1:\d+\/<path>$/],
    ["'proxy ' + url.slice(0, -16)", /is served.*proxy http:\/\/127\.0\.0\.1:\d+\/<path>$/, true],
    // The last 2000 characters, which the row keeps, begin 4 characters before the end of the first half:
    // the shortest part that is replaced.
    ["url.slice(0, -16) + '\\n'.repeat(2000 - 4 - 4) + 'bye\\n'", /is not served.*: status 1 <path> \| bye$/],
    // Something else, as from the other stream, stands between the halves; `e` could be of the path.
    ["'proxy ' + url.slice(0, -16) + 'ended\\n' + url.slice(-16)", /is not served.*proxy http:\/\/127\.0\.0\.1:\d+\/<path>e?nded \| <path>$/],
  ]
  for (const [n, [output, line, stays]] of cases.entries()) {
    const dispose = mount({ allow: LOGIN, serve: writes(output, stays) })
    await target(n + 1)
    await read()
    if (stays) tick(2_000)
    await holds(n + 1, line)
    await dispose()
  }

  // Both ports stay in the log, also when the path has their digits.
  const port = await freePort()
  const random = t.mock.method(crypto, 'randomBytes', () => Buffer.from(`8443${port}`.padEnd(32, 'a'), 'hex'))
  syncBuiltinESMExports()
  t.after(() => {
    random.mock.restore()
    syncBuiltinESMExports()
  })
  mount({ port, allow: LOGIN, serve: writes("'https://machine.example.ts.net:8443/ proxy ' + url") })
  const last = await until('the command is spoken of', () => said().match(/^ui: the address .*$/gm)?.[cases.length + 1])
  assert.ok(last.endsWith(`: status 1 https://machine.example.ts.net:8443/ proxy http://127.0.0.1:${port}/<path>`), last)
})

test('approve.ts run by the row tells a PATH without gh as the reason of the read', linux, async (t) => {
  const { home, mount, serve, target } = site(t)
  const bin = join(home, 'bin')
  const checkout = join(home, 'checkout')
  mkdirSync(bin)
  const git = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  symlinkSync(git, join(bin, 'git'))
  execFileSync(git, ['init', '-q', checkout])
  execFileSync(git, ['-C', checkout, 'remote', 'add', 'origin', 'https://github.com/example/shop.git'])
  const before = process.env.PATH
  process.env.PATH = bin
  t.after(() => void (process.env.PATH = before))
  mount({ port: await freePort(), allow: LOGIN, serve: serve('stay'), approve: { repository: 'example/shop', checkout } })
  const page = await approver(await target(0))
  await page.press({ do: 'read', number: 41 })
  assert.match((await page.ended('read', (now) => now.read)).failed!, /^gh pr view could not start: .*gh ENOENT/)
})

/** Reads and merges on the page at `at`, whose command hangs; the IDs of the command and of its process. */
async function hanging(t: TestContext, at: string, command: ReturnType<typeof says>) {
  const page = await approver(at)
  await page.press({ do: 'read', number: 41 })
  await page.ended('read', (now) => now.read)
  await page.press({ do: 'merge', number: 41, head: HEAD, shown: (await page.ended('read', (now) => now.read)).shown })
  const pids = await until('the command and its process run', () => (command.pids().length === 2 ? command.pids() : undefined))
  t.after(() => pids.filter(lives).forEach((one) => process.kill(one, 'SIGKILL')))
  return pids
}

test('no process of a merge is left, however the page ends or the process that started it, and the row ends in about 4 s', linux, async (t) => {
  const { home, mount, serve, pages, target } = site(t)
  // SIGUSR2 makes the page end by itself, on an error that nothing catches.
  standingIn(t, `--import=data:text/javascript,${encodeURIComponent("process.on('SIGUSR2', () => { throw new Error('made-up failure') })")}`)
  /** What the row signals to a process group. */
  const signalled: [group: number, signal: unknown][] = []
  /** A group that stays listed, as with a process that nobody collects. */
  let listed: number | undefined
  const kill = process.kill.bind(process)
  t.mock.method(process, 'kill', (pid: number, signal?: string | number) => {
    if (pid < 0 && signal !== 0) signalled.push([-pid, signal])
    return (signal === 0 && -pid === listed) || kill(pid, signal)
  })
  const cases = [
    { how: { deaf: true } },
    { how: { deaf: true }, first: 'SIGSTOP', stays: true },
    { how: { tidies: true }, first: 'SIGSTOP' },
    // The page ends without the row's doing: killed, and by itself.
    { how: { deaf: true }, gone: 'SIGKILL' },
    { how: { deaf: true }, gone: 'SIGUSR2' },
  ] as const
  for (const [n, one] of cases.entries()) {
    const what = JSON.stringify(one)
    const command = says(home, { hang: true, ...one.how })
    rmSync(`${command.checkout}.pids`, { force: true })
    // The page would go on with the approval of the case before.
    rmSync(join(home, 'ui', 'approvals.json'), { force: true })
    signalled.length = 0
    listed = undefined
    const dispose = mount({ port: await freePort(), allow: LOGIN, serve: serve('stay'), approve: command.approve })
    const { pid } = await until('the page runs', () => pages()[n])
    const pids = await hanging(t, await target(n), command)
    if ('stays' in one) listed = pids[0]
    if ('gone' in one) {
      process.kill(pid, one.gone)
      await until(`nothing is left: ${what}`, () => ![pid, ...pids].some(lives), 5_000)
    }
    if ('first' in one) process.kill(pid, one.first)
    const began = performance.now()
    await dispose()
    const took = performance.now() - began
    assert.ok(took < 5_000, `${what}: the row ended after ${took} ms`)
    assert.deepEqual([lives(pid), ...pids.map(lives)], [false, false, false], what)
    // A guard of `serve`, also one of an earlier test that ends late, is only killed: it gets no SIGTERM.
    const asked = new Set(signalled.flatMap(([group, signal]) => (signal === 'SIGTERM' ? [group] : [])))
    const toMerge = signalled.filter(([group]) => asked.has(group))
    // The group of the merge, and not that of the read, which had ended: its number could be another's by now.
    assert.deepEqual([...new Set(toMerge.map(([group]) => group))].filter((group) => group !== pids[0]), [], what)
    if ('stays' in one) assert.deepEqual(toMerge.map(([, signal]) => signal), ['SIGTERM', 'SIGKILL'])
    // SIGTERM first: on it `approve.ts` ends what it started in groups of its own.
    if ('tidies' in one.how) assert.equal(existsSync(`${command.checkout}.term`), true)
  }

  // The process that started the page is killed, as a Host is: the page ends the command by itself.
  const command = says(home, { hang: true, deaf: true })
  rmSync(`${command.checkout}.pids`, { force: true })
  rmSync(join(home, 'ui', 'approvals.json'), { force: true })
  const env = { SYSTEM_HOME: home, SYSTEM_UI_APPROVE: JSON.stringify({ repository: 'example/shop', command: [process.execPath, COMMAND, command.checkout] }) }
  const starter = spawn(process.execPath, ['--input-type=module', '-e', `
    import { spawn } from 'node:child_process'
    const page = spawn(process.execPath, ${JSON.stringify([UI, '--port', '0', '--allow', LOGIN])}, { env: ${JSON.stringify(env)}, stdio: ['ignore', 'pipe', 'inherit', 'ipc'], detached: true })
    page.stdout.once('data', (line) => process.stdout.write(page.pid + ' ' + line))
  `], { stdio: ['ignore', 'pipe', 'inherit'] })
  t.after(() => void starter.kill('SIGKILL'))
  let out = ''
  starter.stdout.on('data', (more) => (out += more))
  const [, pid, port] = await until('the page runs', () => /^(\d+) ui: http:\/\/127\.0\.0\.1:(\d+)\/\n/.exec(out))
  t.after(() => void (lives(Number(pid)) && process.kill(Number(pid), 'SIGKILL')))
  const pids = await hanging(t, `http://127.0.0.1:${port}`, command)
  starter.kill('SIGKILL')
  await until('nothing is left after the process that started the page', () => ![Number(pid), ...pids].some(lives), 5_000)
})

test('approve is two settings, a repository and a full path, with allow, and is refused without a value of it', () => {
  const approve = { repository: 'example/shop', checkout: '/srv/shop checkout' }
  const fits = { port: 8787, allow: LOGIN, serve: { https: 8443 } }
  assert.deepEqual(rowConfig({ ...fits, approve })!.approve, approve)
  assert.equal(rowConfig(fits)!.approve, undefined)
  for (const [config, why] of [
    [{ approve }, 'approve needs allow'],
    [{ port: 8787, allow: LOGIN, approve }, 'approve needs serve, with which the address goes when the page goes'],
    [{ allow: LOGIN, approve }, 'approve needs serve, with which the address goes when the page goes'],
    [{ ...fits, approve: true }, 'approve is a list of settings'],
    [{ ...fits, approve: null }, 'approve is a list of settings'],
    [{ ...fits, approve: { checkout: approve.checkout } }, 'approve.repository is a text of the form owner/name'],
    [{ ...fits, approve: { ...approve, repository: 'https://github.com/example/shop' } }, 'approve.repository is a text of the form owner/name'],
    [{ ...fits, approve: { repository: approve.repository } }, 'approve.checkout is a full path'],
    [{ ...fits, approve: { ...approve, checkout: 'srv/shop' } }, 'approve.checkout is a full path'],
    [{ ...fits, approve: { ...approve, checkout: '~/shop' } }, 'approve.checkout is a full path'],
    [{ ...fits, approve: { ...approve, checkout: '/srv/\0' } }, 'approve.checkout is a full path'],
    [{ ...fits, approve: { ...approve, command: ['ssh'] } }, 'approve has no setting command'],
  ] as const) {
    assert.throws(() => rowConfig(config), { message: `the config of the ui row is not valid: ${why}` }, JSON.stringify(config))
  }
})

test('the page is given the time zone of the Host, with schedules is started to edit them, with its PATH too, and with changelog to tell it, with its HOME and PATH; schedules needs a login and serve', { timeout: 300_000 }, async (t) => {
  for (const [config, why] of [[{ schedules: true }, 'schedules needs allow'], [{ port: 8787, allow: LOGIN, schedules: 'yes' }, 'schedules is true or false'], [{ port: 8787, allow: LOGIN, schedules: true }, 'schedules needs serve, with which the address goes when the page goes']] as const) {
    assert.throws(() => rowConfig(config), { message: `the config of the ui row is not valid: ${why}` }, JSON.stringify(config))
  }
  assert.equal('schedules' in rowConfig({ port: 8787, allow: LOGIN, schedules: false })!, false)

  const zone = process.env.TZ
  process.env.TZ = 'Asia/Ho_Chi_Minh'
  t.after(() => {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  })
  const started: { args: string[]; envPairs: string[] }[] = []
  const proto = ChildProcess.prototype as unknown as { spawn(this: ChildProcess, options: (typeof started)[number]): unknown }
  const original = proto.spawn
  t.mock.method(proto, 'spawn', function (this: ChildProcess, options: (typeof started)[number]) {
    started.push(options)
    return original.call(this, options)
  })
  const { mount, pages, serve } = site(t)
  for (const [n, [schedules, changelog, keys]] of ([[true, undefined, ['PATH', 'TZ']], [false, undefined, ['TZ']], [false, 'example/shop', ['HOME', 'PATH', 'TZ']]] as const).entries()) {
    const dispose = mount({ port: await freePort(), allow: LOGIN, serve: serve('stay'), schedules, ...(changelog ? { changelog } : {}) })
    await until('the page runs', () => pages()[n])
    const { args, envPairs } = started.findLast((one) => one.args[1] === UI)!
    assert.equal(args.includes('--schedules'), schedules)
    assert.deepEqual(envPairs.map((pair) => pair.split('=')[0]).sort().filter((key) => ['HOME', 'PATH', 'TZ'].includes(key!)), keys)
    assert.equal(args[args.indexOf('--changelog') + 1], changelog ?? args[0])
    await dispose()
  }
})
