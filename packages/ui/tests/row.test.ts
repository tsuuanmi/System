/** The `ui` row on its own: what the disposal of the row does, the command of `serve`, and what a Host does not show. */
import assert from 'node:assert/strict'
import { ChildProcess, execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type AddressInfo, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { lives } from '../../host/tests/support/wait.ts'
import { keepBeside, type Kept } from '../src/beside.ts'
import { apply, rowConfig, type Dashboard } from '../src/row.ts'

const STAND_IN = join(import.meta.dirname, 'support', 'tailscale.ts')
const LOGIN = 'a@example.com'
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

const listen = (port = 0) =>
  new Promise<Server>((done) => {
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
 * machine, so `pause` waits until it has set a 10 s pause since the last tick, and only then ticks.
 */
function clock(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const set = t.mock.method(globalThis, 'setTimeout')
  const pauses = () => set.mock.calls.filter((call) => call.arguments[1] === 10_000).length
  let ticked = 0
  return {
    tick: (ms: number) => t.mock.timers.tick(ms),
    async pause() {
      await until('the pause is set', () => pauses() > ticked)
      ticked = pauses()
      t.mock.timers.tick(10_000)
    },
  }
}

/** Waits until what a process had written by now is read: a whole turn of the loop, its poll for input included. */
const read = async () => {
  for (let turn = 0; turn < 2; turn++) await new Promise(setImmediate)
}

/** Gives a variable of this process another value until the test ends. */
function setEnv(t: TestContext, key: string, value: string) {
  const before = process.env[key]
  process.env[key] = value
  t.after(() => {
    if (before === undefined) delete process.env[key]
    else process.env[key] = before
  })
}

/** Sees each page that is started. */
function starting(t: TestContext) {
  type Spawn = (this: ChildProcess, options: { args: string[]; envPairs: string[] }) => unknown
  const proto = ChildProcess.prototype as unknown as { spawn: Spawn }
  const original = proto.spawn
  const seen: { args: string[]; envPairs: string[] }[] = []
  t.mock.method(proto, 'spawn', function (this: ChildProcess, options: { args: string[]; envPairs: string[] }) {
    seen.push({ args: options.args, envPairs: options.envPairs })
    return original.call(this, options)
  })
  return { pages: () => seen.filter(({ args }) => args[1]!.endsWith('ui.ts')) }
}

interface Start {
  pid: number
  args: string[]
  env: string[]
  listens: boolean
}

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
  const starts = (): Start[] =>
    existsSync(record)
      ? readFileSync(record, 'utf8')
          .split('\n')
          .slice(0, -1)
          .map((line) => JSON.parse(line) as Start)
      : []
  const pages = () =>
    [...said.matchAll(/^ui: the page runs at http:\/\/127\.0\.0\.1:(\d+)\/, process (\d+)$/gm)].map(([, port, pid]) => ({
      port: Number(port),
      pid: Number(pid),
    }))
  t.after(async () => {
    await Promise.all(disposals.map((dispose) => dispose()))
    // A row that is disposed does not wait for its command, which until its end can still be said to serve: to the next test.
    await until('each process has ended', () => !process.getActiveResourcesInfo().includes('ProcessWrap'), 10_000).catch(() => {})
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
  /**
   * Keeps a stand-in page that runs `script`, in which `runs()` prints its address, and `fault(text)` writes to its error
   * output and then adds its start to `starts`. It stays until it is ended.
   */
  const stand = (script: string, more: Partial<Kept> = {}) => {
    const begin = `
      const [record, path] = process.argv.slice(1)
      const runs = () => process.stdout.write('ui: http://127.0.0.1:1/\\n')
      const fault = (text) => process.stderr.write(text, () =>
        require('node:fs').appendFileSync(record, JSON.stringify({ pid: process.pid, args: [path] }) + '\\n'))
      setInterval(() => {}, 60_000)
    `
    const start = (path: string) => spawn(process.execPath, ['-e', begin + script, record, path], { stdio: ['ignore', 'pipe', 'pipe'] })
    const dispose = keepBeside({ row: 'ui', what: 'page', start, ...more })
    disposals.push(dispose)
    return dispose
  }
  const serve = (mode: string) => ({ https: 8443, command: [process.execPath, STAND_IN, record, mode] })
  /** The target that the start `n` of the command was given: where its page is asked. */
  const target = async (n: number) => (await until('the command runs', () => starts()[n])).args.at(-1)!
  return { home, mount, stand, serve, starts, target, pages, said: () => said, count: (line: RegExp) => said.match(new RegExp(line, 'gm'))?.length ?? 0 }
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

test('the disposal of the row returns when the page has ended, also a page that does not answer SIGTERM, and the command ends first', {
  timeout: 300_000,
}, async (t) => {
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
    assert.deepEqual(
      command.env.filter((key) => !['HOME', 'PATH', '__CF_USER_TEXT_ENCODING'].includes(key)),
      [],
    )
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

test('a command that ends by itself or is not there leaves the page running, and is told with no login', { timeout: 300_000 }, async (t) => {
  // The clock stands until the command has ended, however long that takes: no command is said to serve for being slow.
  const { tick } = clock(t)
  const { home, mount, serve, target, pages, said } = site(t)
  mount({ allow: LOGIN, serve: serve('ends') })
  const trouble = /^ui: the address is not served.*status 1 .*foreground listener already exists for port; signed in as <login>, owner <email>$/m
  const [line] = await until('the reason is said', () => trouble.exec(said()))
  assert.ok(line.length < 700, `a line of ${line.length} characters`)
  // Nor is it said to serve once the time has passed after which a command that runs is said to.
  tick(2_000)
  assert.doesNotMatch(said(), /@example\.com|the address is served/)
  assert.equal((await fetch(`${await target(0)}/`, { headers: { 'Tailscale-User-Login': LOGIN } })).status, 200)
  assert.equal(pages().length, 1)

  const gone = join(home, 'no', 'tailscale')
  mount({ allow: LOGIN, serve: { https: 8443, command: [gone] } })
  await until('the program is said to be missing', () => said().includes(`there is no program ${gone}`))
  // Its page answers, and only under the path of the command that could not start.
  assert.equal((await fetch(`http://127.0.0.1:${pages()[1]!.port}/`)).status, 403)
  assert.equal(pages().length, 2)
})

test('a config is refused without a value of it: no port without serve, and a serve, schedules, logins or feedback that does not fit', () => {
  const serve = { https: 8443 }
  const fits = rowConfig({ allow: LOGIN, serve })!
  assert.deepEqual([fits.port, fits.serve], [undefined, { https: 8443, command: ['tailscale'] }])
  assert.equal(rowConfig({ port: 8787, allow: LOGIN, serve })!.port, 8787)
  const first =
    process.getuid!() === 0 ? 1 : process.platform === 'linux' ? Number(readFileSync('/proc/sys/net/ipv4/ip_unprivileged_port_start', 'utf8')) : 1024
  for (const [config, why] of [
    [{ port: 8787, allow: LOGIN, host: 'example.com' }, 'it has no setting host'],
    [{ port: 8787, allow: LOGIN, names: ['names.json'] }, 'names is a path'],
    [{ port: 8787, allow: `${LOGIN} b` }, 'allow is one login, with no space in it'],
    [{ allow: LOGIN }, 'give both port and allow, or neither'],
    [{ port: 65536, allow: LOGIN }, 'port is a whole number from 1 to 65535'],
    [{ serve }, 'serve needs allow'],
    [{ allow: LOGIN, serve: { https: 0 } }, 'serve.https is a whole number from 1 to 65535'],
    [{ allow: LOGIN, serve: { https: 8443, funnel: true } }, 'serve has no setting funnel'],
    [{ allow: LOGIN, serve: { https: 8443, command: 'tailscale' } }, 'serve.command is a program and its options, as a list of texts'],
    [{ allow: LOGIN, port: 8787, names: '~/names.json' }, 'names is a path, and ~ is not your home in it'],
    ...['schedules', 'logins', 'feedback'].flatMap(
      (key) =>
        [
          [{ [key]: true }, `${key} needs allow`],
          [{ port: 8787, allow: LOGIN, [key]: 'yes' }, `${key} is true or false`],
          [{ port: 8787, allow: LOGIN, [key]: true }, `${key} needs serve, with which the address goes when the page goes`],
        ] as const,
    ),
    [{ allow: LOGIN, serve, feedback: true }, 'feedback needs schedules, which shows what it answers'],
    [{ allow: LOGIN, serve, feedback: true, schedules: false }, 'feedback needs schedules, which shows what it answers'],
    ...(first > 1 ? [[{ allow: LOGIN, port: first - 1 }, 'port is one that only root can take'] as const] : []),
  ] as const) {
    assert.throws(() => rowConfig(config), { message: `the config of the ui row is not valid: ${why}` }, JSON.stringify(config))
  }
  assert.equal(rowConfig({ allow: LOGIN, port: Math.max(first, 1) })!.port, Math.max(first, 1))
})

const PAGE = {
  'Tailscale-User-Login': LOGIN,
  Origin: 'https://machine.example.ts.net',
  'X-Forwarded-Host': 'machine.example.ts.net',
  'content-type': 'application/json',
}

test('a row with serve runs a page that answers only under the path of its target; an approve or a changelog in its settings is said once to be ignored, reaches no page, and nothing merges', {
  timeout: 300_000,
}, async (t) => {
  const { home, mount, serve, pages, target, said, count } = site(t)
  const seen = starting(t)
  // Settings that still name what the row has no use for.
  mount({
    port: await freePort(),
    allow: LOGIN,
    names: 'names.json',
    serve: serve('stay'),
    approve: { repository: 'example/shop', checkout: join(home, 'checkout') },
    changelog: 'example/shop',
    schedules: true,
    logins: true,
  })
  const under = await target(0)
  const bare = `http://127.0.0.1:${pages()[0]!.port}`
  const secret = new URL(under).pathname.slice(1)
  const press = { method: 'POST', headers: PAGE, body: JSON.stringify({ do: 'read', number: 41 }) }
  const refused: [string, RequestInit][] = [
    ...['/', '/view.json', `/${'0'.repeat(32)}/view.json`, `//${secret}/view.json`].map((path): [string, RequestInit] => [`${bare}${path}`, { headers: PAGE }]),
    // The path ends at a slash: a first segment that only begins with it is another.
    ...[`${under}x/view.json`, `${under}view.json`, under].map((url): [string, RequestInit] => [url, { headers: PAGE }]),
    [`${bare}/schedule`, press],
    // The path alone is not enough: the login is asked for as before.
    [`${under}/view.json`, {}],
  ]
  for (const [url, init] of refused) {
    const answer = await fetch(url, init)
    assert.deepEqual([answer.status, await answer.text()], [403, 'Not allowed.\n'], url)
  }
  for (const path of ['/', '/view.json']) {
    const answer = await fetch(`${under}${path}`, { headers: PAGE })
    assert.equal(answer.status, 200, path)
    const body = await answer.text()
    assert.ok(!body.includes(secret), `${path} does not tell the path`)
    if (path === '/view.json') assert.equal(JSON.parse(body).approve, undefined)
  }
  const answers = await Promise.all(
    ['/approve', '/no-such-path'].map(async (path) => {
      const answer = await fetch(`${under}${path}`, press)
      return [answer.status, await answer.text()]
    }),
  )
  assert.deepEqual(answers[0], answers[1])
  assert.equal(answers[0]![0], 405)
  assert.equal((await fetch(`${under}/changelog.json`, { headers: PAGE })).status, 404)

  // A page that is started again says nothing of it.
  process.kill(pages()[0]!.pid, 'SIGKILL')
  await until('the page is started again', () => pages()[1])
  assert.equal(
    count(/^ui: the setting approve is ignored: the dashboard merges no pull request, and an approval kept in ui\/approvals\.json is not carried out$/),
    1,
    said(),
  )
  assert.equal(count(/^ui: the setting changelog is ignored: the dashboard has no Changelog$/), 1, said())
  for (const { args, envPairs } of seen.pages()) assert.ok(![...args, ...envPairs].some((one) => /approve|changelog/i.test(one)), args.join(' '))
  assert.ok(!said().includes(secret), 'the log does not tell the path')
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
  const writes = (output: string, stays = false) => ({
    https: 8443,
    command: [
      process.execPath,
      '-e',
      `
    const url = process.argv.at(-1)
    process.stdout.write(${output})
    require('node:fs').appendFileSync(${JSON.stringify(join(home, 'starts'))}, JSON.stringify({ pid: process.pid, args: [url] }) + '\\n')
    ${stays ? 'setInterval(() => {}, 60_000)' : 'process.exitCode = 1'}
  `,
    ],
  })
  const cases: [output: string, line: RegExp, stays?: boolean][] = [
    ["'proxy ' + url.slice(0, -16)", /is not served.*proxy http:\/\/127\.0\.0\.1:\d+\/<path>$/],
    ["'proxy ' + url.slice(0, -16)", /is served.*proxy http:\/\/127\.0\.0\.1:\d+\/<path>$/, true],
    // The last 2000 characters, which the row keeps, begin 4 characters before the end of the first half:
    // the shortest part that is replaced.
    ["url.slice(0, -16) + '\\n'.repeat(2000 - 4 - 4) + 'bye\\n'", /is not served.*: status 1 <path> \| bye$/],
  ]
  for (const [n, [output, line, stays]] of cases.entries()) {
    const dispose = mount({ allow: LOGIN, serve: writes(output, stays) })
    await target(n + 1)
    await read()
    if (stays) tick(2_000)
    await holds(n + 1, line)
    await dispose()
  }
})

test('a line of the running page that begins with the name of the row is in the log when the page writes it, and no other line is', {
  timeout: 300_000,
}, async (t) => {
  const { stand, starts, pages, said, count } = site(t)
  const dispose = stand(`
    runs()
    fault('a line of a library\\nuid: 7\\n at ui: here\\nui: TypeError in /view.json\\n')
  `)
  await until('the line is in the log', () => said().includes('ui: TypeError in /view.json\n'))
  assert.equal(lives(pages()[0]!.pid), true)
  assert.equal(said().trimEnd().split('\n').length, 2, said())
  await dispose()
  assert.equal(said().trimEnd().split('\n').length, 2, said())

  // A line from before the address waits for it, and one that keeps coming does not take the place of another.
  stand(`fault('ui: RangeError in /\\n'.repeat(30) + 'ui: URIError in /\\n'); setTimeout(runs, 500)`)
  await until('the early lines are in the log', () => said().includes('ui: URIError in /\n'))
  assert.match(said(), /process \d+\nui: RangeError in \/\nui: URIError in \/\n$/)

  // One that ends without its address is told by its end alone.
  stand(`fault('ui: the port is taken\\n'); process.exitCode = 1; setTimeout(() => process.exit(), 500)`)
  await until('the end is said', () => count(/^ui: the page does not run.*: status 1 ui: the port is taken$/) === 1)
  assert.equal(count(/^ui: the port is taken$/), 0, said())
  assert.equal(starts().length, 3)
})

test('a line of the running page is logged without the login, an email or the path, also one that comes in pieces or is cut', {
  timeout: 300_000,
}, async (t) => {
  const { stand, serve, said, count } = site(t)
  // The first piece ends within the login.
  stand(
    `
    runs()
    process.stderr.write('ui: Error for a@exa')
    setTimeout(() => fault('mple.com of b@example.com at /' + path + '/view.json, ' + path.slice(9) + '\\n'), 500)
  `,
    { login: LOGIN, serve: serve('stay') },
  )
  await until('the line is in the log', () => count(/^ui: Error for <login> of <email> at \/<path>\/view\.json, <path>$/) === 1)

  // A login that is no email. The first 2000 characters, which are read, end within it.
  stand(`runs(); fault('ui: ' + (path + ' ').repeat(60) + 'invent operator-name ' + 'x'.repeat(100_000) + '\\n')`, {
    login: 'operator-name',
    serve: serve('stay'),
  })
  await until('the long line is in the log', () => said().includes(`ui: ${'<path> '.repeat(60)}invent …\n`))
  // Without `serve` there is no path, and 500 characters are said.
  stand(`runs(); fault('ui: ' + 'long '.repeat(200) + '\\n')`, { login: LOGIN })
  await until('the line is cut', () => said().includes(`ui: ${'long '.repeat(100)} …\n`))
  assert.doesNotMatch(said(), /example\.com|operator/)
})

test('a line that keeps coming is logged once in five minutes, also across starts of the page, and at most 20 lines are', { timeout: 300_000 }, async (t) => {
  const { pause } = clock(t)
  let now = 1_000_000
  t.mock.method(performance, 'now', () => now)
  const { stand, starts, pages, count } = site(t)
  const FAULT = /^ui: TypeError in \/$/
  /** Ends the start `n` of a page once it wrote everything; its end is said after all of it was read. */
  const end = async (n: number, runs: number) => {
    await until('the page runs', () => pages()[n])
    await until('the page wrote it', () => starts()[n])
    const before = count(/^ui: the page does not run/)
    process.kill(pages()[n]!.pid, 'SIGKILL')
    await until('its end is said', () => count(/^ui: the page does not run/) === before + 1)
    assert.equal(count(FAULT), runs)
  }
  const dispose = stand(`runs(); fault('ui: TypeError in /\\n'.repeat(1000))`)
  await end(0, 1)
  now += 5 * 60_000 - 1
  await pause()
  await end(1, 1)
  now += 1
  await pause()
  await end(2, 2)
  await dispose()

  // The first of them again is none more.
  for (const [n, lines, more] of [
    [3, 20, 0],
    [4, 1000, 1],
  ] as const) {
    const before = count(/^ui: fault \d+$/)
    const dispose = stand(`runs(); fault(Array.from({ length: ${lines} }, (_, n) => 'ui: fault ' + n + '\\n').join('') + 'ui: fault 0\\n')`)
    await end(n, 2)
    assert.equal(count(/^ui: fault \d+$/) - before, 20)
    assert.equal(count(/^ui: the page says more, which is not logged for up to 5 minutes$/), more)
    await dispose()
  }
})

test('the page is given the time zone of the Host, with schedules its PATH too, and with logins what a turn of a website gets', {
  timeout: 300_000,
}, async (t) => {
  setEnv(t, 'TZ', 'Asia/Ho_Chi_Minh')
  setEnv(t, 'INVENTED_TOKEN', 'invented')
  setEnv(t, 'LANG', 'C.UTF-8')
  setEnv(t, 'MUSE_INVENTED', 'invented')
  setEnv(t, 'SSH_AUTH_SOCK', '/invented')
  const { mount, pages, serve, target } = site(t)
  const seen = starting(t)
  for (const [n, [config, keys]] of (
    [
      [{ serve: serve('stay'), schedules: true }, ['PATH', 'TZ']],
      [{ serve: serve('stay'), schedules: true, feedback: true }, ['PATH', 'TZ']],
      [{ serve: serve('stay'), logins: true }, ['HOME', 'LANG', 'MUSE_INVENTED', 'PATH', 'SSH_AUTH_SOCK', 'TZ']],
      // The address alone gives the page no more than one without it has, and a setting that is passed over nothing.
      [{ serve: serve('stay') }, ['TZ']],
      [{ serve: serve('stay'), changelog: 'example/shop' }, ['TZ']],
      [{}, ['TZ']],
    ] as const
  ).entries()) {
    mount({ port: await freePort(), allow: LOGIN, ...config })
    // Read at its start, so that a page that refuses an argument fails here.
    const { args, envPairs } = await until('the page is started', () => seen.pages()[n])
    const what = Object.keys(config).join()
    for (const key of ['schedules', 'logins', 'feedback', 'changelog']) assert.equal(args.includes(`--${key}`), key !== 'changelog' && key in config, what)
    assert.deepEqual(
      envPairs
        .map((pair) => pair.split('=')[0]!)
        .filter((key) => ['HOME', 'PATH', 'TZ', 'INVENTED_TOKEN', 'LANG', 'MUSE_INVENTED', 'SSH_AUTH_SOCK'].includes(key))
        .sort(),
      keys,
      what,
    )
    await until('the page runs', () => pages()[n])
    if ('serve' in config) await target(n)
  }
})
