/** The dashboard as a command and as a server, against a stand-in Host on a real socket in a temporary home. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { request as httpRequest, ServerResponse, type IncomingHttpHeaders, type OutgoingHttpHeaders } from 'node:http'
import { connect, type AddressInfo } from 'node:net'
import { networkInterfaces, tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import { test, type TestContext } from 'node:test'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'
import { ApiError, perform, type Handlers } from '@system/api'
import { serve, socketPath } from '@system/api/socket'
import { hostSession, read, readAnswer, readRuns, type Session } from '../src/read.ts'
import { createUi, type Options } from '../src/server.ts'
import { view } from '../src/view.ts'
import { AT, hostStatus, researchList, RUNNING, status, workerList, workList, workShow } from './support/answers.ts'

const UI = join(import.meta.dirname, '..', 'bin', 'ui.ts')
const ID = (n: number) => `w-${String(n).padStart(16, '0')}`

const standIn = (change: Partial<Handlers> = {}) =>
  ({
    status: () => status(),
    'host.status': () => hostStatus(),
    'worker.list': () => workerList(),
    'research.list': () => researchList(),
    'work.list': () => workList(),
    'todo.list': ({ project }: { project: string }) => ({
      project,
      items: (status().todo.items.find((one) => one.project === project)?.list?.items ?? []).map((item) => ({ ...item, works: [], pulls: [] })),
    }),
    'work.show': ({ work }: { work: string }) => workShow(work, [['implement', 'running', [['running', 'claude-code/1']]]]),
    ...change,
  }) as unknown as Handlers

/** A Host of a temporary home; `asked` takes each operation that reaches it, with its parameters. */
async function host(t: TestContext, change: Partial<Handlers> = {}) {
  const home = mkdtempSync(join(tmpdir(), 'system-ui-'))
  const asked: [string, unknown][] = []
  const served = await serve(socketPath(home), (name, params) => (asked.push([name, params]), perform(standIn(change), name, params)))
  let closed = false
  const close = async () => {
    if (!closed) {
      closed = true
      await served.close()
    }
  }
  t.after(async () => {
    await close()
    rmSync(home, { recursive: true, force: true })
  })
  return { home, asked, close, reads: () => asked.filter(([name]) => name === 'status').length }
}

interface Reply {
  status: number
  headers: IncomingHttpHeaders
  body: string
}
const ask = (port: number, path: string, headers: OutgoingHttpHeaders = {}, method = 'GET') =>
  new Promise<Reply>((resolve, reject) => {
    httpRequest({ host: '127.0.0.1', port, path, method, headers, agent: false }, (answer) => {
      let body = ''
      answer
        .setEncoding('utf8')
        .on('data', (chunk) => (body += chunk))
        .on('end', () => resolve({ status: answer.statusCode!, headers: answer.headers, body }))
    })
      .on('error', reject)
      .end()
  })
const viewOf = async (port: number, query = '') => JSON.parse((await ask(port, `/view.json${query}`)).body)
/** The view once the read that one request began is over. */
const readOf = async (port: number, query = '') => {
  let view = await viewOf(port, query)
  while (view.reading) {
    await sleep(10)
    view = await viewOf(port)
  }
  return view
}

/** The command, started with `args`; the port is read from the address it prints. */
async function command(t: TestContext, home: string, args: string[] = [], env: NodeJS.ProcessEnv = {}): Promise<{ port: number; line: string }> {
  const child = spawn(process.execPath, [UI, '--port', '0', ...args], {
    env: { PATH: process.env.PATH, SYSTEM_HOME: home, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  t.after(() => void child.kill())
  let errors = ''
  child.stderr.on('data', (chunk) => (errors += chunk))
  const line = await new Promise<string>((resolve, reject) => {
    createInterface({ input: child.stdout }).once('line', resolve)
    child.once('close', (code) => reject(new Error(`ui ended with ${code}: ${errors}`)))
  })
  return { port: Number(/:(\d+)\/$/.exec(line)?.[1]), line }
}

/** The server in this process, where a test sets the clock or the Host's route. */
async function server(t: TestContext, home: string, options: Partial<Options> = {}): Promise<number> {
  const ui = createUi({ open: () => hostSession(home), ...options })
  await new Promise<void>((resolve) => ui.listen(0, '127.0.0.1', resolve))
  t.after(() => void ui.close())
  return (ui.address() as AddressInfo).port
}

test('the command prints its address on 127.0.0.1 and answers the page and the view of the Host in SYSTEM_HOME, with the labels and emails of --names', {
  timeout: 300_000,
}, async (t) => {
  const { home } = await host(t)
  const file = namesFile(t)
  file.write(
    JSON.stringify({
      'claude-code/1': { label: 'Night work', email: 'night@example.com', resets: [{ name: 'Full reset', until: '2026-12-25T14:59:00+07:00' }] },
    }),
  )
  // `SYSTEM_UI_PATH` is read only with a channel to the process that started the command, and this one has none.
  const [{ port, line }] = await Promise.all([
    command(t, home, ['--names', file.path], { SYSTEM_UI_PATH: 'f'.repeat(32) }),
    assert.rejects(command(t, home, ['--names', '']), /ui ended with 2: ui: --names needs a file/),
  ])
  assert.equal(line, `ui: http://127.0.0.1:${port}/`)

  const page = await ask(port, '/')
  assert.equal(page.status, 200)
  assert.match(page.headers['content-type']!, /^text\/html/)
  assert.match(page.body, /^<!DOCTYPE html>/)
  assert.doesNotMatch(page.body, /id="sample"/)

  const view = await viewOf(port)
  assert.equal(view.error, undefined)
  assert.deepEqual(
    view.running.map((work: any) => [work.id, work.workers]),
    [[RUNNING, ['claude-code/1']]],
  )
  assert.deepEqual(
    view.accounts.map((account: any) => account.ref),
    ['claude-code/1', 'codex/1', 'gemini-website/2'],
  )
  assert.deepEqual([view.labels, view.namesFailed], [{ 'claude-code/1': 'Night work' }, undefined], 'the labels of --names')
  assert.deepEqual([view.accounts[0].email, 'resets' in view.accounts[0]], ['night@example.com', false], 'the email of --names, and nothing of its resets')

  // Bound to every address, it would answer on another one of this machine too. The loopback of macOS has only the first.
  const another =
    process.platform === 'darwin'
      ? Object.values(networkInterfaces())
          .flat()
          .find((one) => one?.family === 'IPv4' && !one.internal)?.address
      : '127.0.0.2'
  if (another) await assert.rejects(new Promise((resolve, reject) => connect({ host: another, port }).on('connect', resolve).on('error', reject)))
})

/** A temporary directory with a names file that does not exist yet. */
function namesFile(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'system-ui-names-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'names.json')
  return { path, write: (text: string) => writeFileSync(path, text) }
}

test('a view is given at once, and read again when a page opens or presses, or when it is 4.5 minutes old; one read runs at a time, at least 15 seconds after the one before', async (t) => {
  let release = () => {}
  let held: Promise<void> | undefined
  let count = 0
  const stand = await host(t, {
    status: (async () => {
      const nth = ++count
      await held
      return status((answer) => void (answer.running.items[0]!.title = `read ${nth}`))
    }) as never,
  })
  let clock = 1_000_000
  const port = await server(t, stand.home, { now: () => clock })
  await Promise.all([viewOf(port), viewOf(port, '?refresh'), viewOf(port)])
  assert.equal(stand.reads(), 1, 'requests during a read share it')
  for (const [after, query, reads] of [
    [14_000, '?refresh', 1],
    [1_000, '?refresh', 2],
    [269_000, '', 2],
    [1_000, '', 3],
    [14_000, '?open', 3],
    [1_000, '?open', 4],
    // The clock was set back.
    [-600_000, '', 5],
  ] as const) {
    clock += after
    await readOf(port, query)
    assert.equal(stand.reads(), reads, `${after} ms, ${query}`)
  }
  held = new Promise((resolve) => (release = resolve))
  clock += 270_000
  const old = await viewOf(port)
  assert.deepEqual([old.running[0].title, old.reading], ['read 5', true])
  release()
  const next = await readOf(port)
  assert.deepEqual([next.running[0].title, next.reading], ['read 6', undefined])
  // A page that holds this very view is told only what is beside it.
  assert.deepEqual(await viewOf(port, `?have=${next.tag}`), { tag: next.tag })
  assert.deepEqual(await viewOf(port, '?have=other'), next)
})

test('when System stops answering the last good view stays, with the error, and a minute passes before the next read but for a press', async (t) => {
  const { home } = await host(t)
  let clock = 1_000_000
  let reads = 0
  const gone: Session = { ask: () => Promise.reject(new Error('gone')), close: async () => {} }
  const port = await server(t, home, { open: () => (reads++ ? gone : hostSession(home)), now: () => clock })
  const good = await viewOf(port)
  clock += 270_000
  assert.deepEqual(await readOf(port), { ...good, error: 'gone' })
  clock += 59_000
  for (const query of ['', '?open']) await readOf(port, query)
  assert.equal(reads, 2)
  await readOf(port, '?refresh')
  assert.equal(reads, 3)
  clock += 60_000
  await readOf(port)
  assert.equal(reads, 4)
  assert.deepEqual(await viewOf(await server(t, home, { open: () => gone })), { error: 'gone' }, 'without a good view')
})

/** A Host on which the Work RUNNING of the item `csv` runs, until a test changes `rows`; `held` keeps an answer back. */
async function moving(t: TestContext) {
  const row = (id: string, more: object = {}) => ({
    id,
    status: 'running',
    workflow: 'development',
    project: 'shop',
    admittedAt: '2026-01-15T08:41:00.000Z',
    ...more,
  })
  const writing = { step: 'implement', check: false, since: '2026-01-15T08:42:00.000Z' }
  const now = { rows: [row(RUNNING, { runs: writing })] as object[], fails: '', held: {} as Record<string, Promise<void> | undefined> }
  const stand = await host(t, {
    // What a Host answers is what was so when it was asked.
    status: (async () => {
      const ran = now.rows.some((one: any) => one.id === RUNNING && one.status === 'running')
      await now.held.status
      return status((answer) => void (ran || ((answer.running.items = []), (answer.todo.items[0].list.items[0].because = 'nothing further is linked'))))
    }) as never,
    'work.list': (async () => {
      const { rows, fails } = now
      await now.held['work.list']
      if (fails) throw new ApiError('internal', fails)
      return { works: rows }
    }) as never,
  })
  const clock = { at: Date.parse('2026-01-15T09:00:00.000Z') }
  let closed = 0
  const open = () => {
    const session = hostSession(stand.home)
    return { ...session, close: () => (closed++, session.close()) }
  }
  const port = await server(t, stand.home, { open, now: () => clock.at })
  const names = () => stand.asked.splice(0).map(([name]) => name)
  const runs = (view: any) => view.running.map(({ id, step, stepSince }: any) => [id, step, stepSince])
  const until = async (is: () => boolean) => {
    while (!is()) await sleep(5)
  }
  const reached = (name: string) => until(() => stand.asked.some(([one]) => one === name))
  return { now, row, clock, port, names, runs, until, reached, closed: () => closed }
}
const NEW = 'w-00000000000000aa'

test('an ask that comes a minute after what runs was read, or up to 15 seconds early, reads it from work.list alone, and the view has what runs now over the last whole read; one that fails leaves the view as it was and says so', async (t) => {
  const { now, row, clock, port, names, runs } = await moving(t)
  const whole = await viewOf(port)
  assert.deepEqual([whole.at, whole.runsAt], ['2026-01-15T09:00:00.000Z', '2026-01-15T09:00:00.000Z'])
  names()
  const checking = { step: 'check', check: true, since: '2026-01-15T09:00:30.000Z' }
  now.rows = [row(NEW, { title: 'New', admittedAt: '2026-01-15T09:00:10.000Z', runs: checking }), row(RUNNING, { status: 'succeeded' })]
  clock.at += 44_999
  assert.deepEqual([await viewOf(port), names()], [whole, []], 'sooner')
  clock.at += 15_001
  // Asks at one time share the read, and each waits for it.
  const [view, same] = await Promise.all([viewOf(port), viewOf(port)])
  assert.deepEqual(same, view)
  // None of these asks the git host, as status, todo.list and work.show do.
  assert.deepEqual(names(), ['work.list'])
  assert.deepEqual(runs(view), [[NEW, 'check', checking.since]])
  assert.deepEqual(
    view.tasks.map((task: any) => [task.id, task.title, task.runs]),
    [
      ['csv', 'The export command writes CSV', []],
      [NEW, 'New', [NEW]],
    ],
  )
  assert.deepEqual([view.at, view.runsAt, view.runsFailed, view.reading, view.error], [whole.at, '2026-01-15T09:01:00.000Z', undefined, undefined, undefined])
  assert.deepEqual([view.pulls, view.accounts, view.asked], [whole.pulls, whole.accounts, whole.asked])
  // Its task can be opened, as each that the view lists.
  assert.equal(JSON.parse((await ask(port, `/item.json?project=shop&item=${NEW}&works=${NEW}`)).body).works[0].id, NEW)
  // The page that holds this view is told only when what runs was read.
  // The ask of a page whose clock is a minute can come a little early.
  clock.at += 45_000
  assert.deepEqual(await viewOf(port, `?runs&have=${view.tag}`), { tag: view.tag, runsAt: '2026-01-15T09:01:45.000Z' })
  clock.at += 15_000

  now.fails = 'the ledger is away'
  clock.at += 60_000
  names()
  const { tag: _, ...failed } = await viewOf(port)
  const { tag: __, ...before } = view
  assert.deepEqual(failed, { ...before, runsAt: '2026-01-15T09:01:45.000Z', runsFailed: 'the ledger is away' })
  clock.at += 44_999
  await viewOf(port)
  assert.deepEqual(names(), ['work.list'], 'one that failed is not made again at once')
  now.fails = ''
  now.rows = [row(NEW, { status: 'failed' })]
  clock.at += 15_001
  names()
  const mended = await viewOf(port)
  assert.deepEqual([runs(mended), mended.runsFailed, mended.runsAt], [[[RUNNING, 'implement', undefined]], undefined, '2026-01-15T09:04:00.000Z'])
  // A whole read says both anew, also after a short one that failed.
  now.fails = 'the ledger is away'
  clock.at += 60_000
  assert.equal((await viewOf(port, '?runs')).runsFailed, now.fails)
  now.fails = ''
  const next = await readOf(port)
  assert.deepEqual([names().slice(0, 3), next.runsAt === next.at, next.runsFailed], [['work.list', 'work.list', 'status'], true, undefined])
})

test('what runs is read on to each Work that ran and no further, also where the whole read left out some, which are newer; a page that fails fails it', async () => {
  const pages: Record<string, object> = {
    first: { works: [{ id: ID(3), status: 'running', admittedAt: AT }], next: 'second' },
    second: { works: [{ id: RUNNING, status: 'succeeded', admittedAt: AT }], next: 'third' },
    third: { works: [{ id: ID(2), status: 'running', admittedAt: AT }] },
  }
  let closed = 0
  const session = (gone?: string): Session => ({
    ask: async (_, params) => pages[(params as { after?: string }).after ?? 'first'] ?? Promise.reject(new Error(`${gone} is gone`)),
    close: async () => void closed++,
  })
  const last = (omitted: number) => view({ ...whole, status: { result: status((answer) => (answer.running.omitted = omitted)) } })
  const failed = { failed: 'not asked' }
  const whole = { host: failed, workers: failed, research: failed, works: failed, shown: [] }
  for (const omitted of [0, 1]) assert.deepEqual([...(await readRuns(session(), last(omitted))).keys()], [ID(3), RUNNING])
  delete pages.second
  await assert.rejects(readRuns(session('second'), last(0)), { message: 'second is gone' })
  await assert.rejects(readRuns({ ...session(), ask: () => new Promise(() => {}) }, last(0), 20), { message: 'the read took over 0.02 s' })
  assert.equal(closed, 4, 'its route is closed')
})

test('an ask of what runs begins no whole read, however old the last is, and reads what runs beside it', async (t) => {
  const { clock, port, names } = await moving(t)
  await viewOf(port, '?runs')
  assert.ok(names().includes('status'), 'without a view it is read whole')
  clock.at += 3_600_000
  const view = await viewOf(port, '?runs')
  assert.deepEqual([names(), view.runsAt, view.at], [['work.list'], '2026-01-15T10:00:00.000Z', '2026-01-15T09:00:00.000Z'])
})

test('of a whole read and a short one at the same time the one that began later says what runs, whichever ends first', async (t) => {
  const { now, row, clock, port, names, runs, until, reached, closed } = await moving(t)
  await viewOf(port)
  // The whole read begins while the Work runs and ends after the short one, which saw the Work ended.
  let release = () => {}
  now.held.status = new Promise((resolve) => (release = resolve))
  clock.at += 60_000
  names()
  const old = await viewOf(port, '?refresh')
  assert.deepEqual([old.reading, runs(old)[0][0]], [true, RUNNING])
  await reached('status')
  now.rows = [row(RUNNING, { status: 'succeeded' })]
  const short = await viewOf(port)
  assert.deepEqual([runs(short), short.tasks[0].runs, short.reading], [[], [], true])
  release()
  const after = await readOf(port)
  assert.deepEqual([runs(after), after.tasks[0].runs, after.reading], [[], [], undefined])

  // The short read begins while another Work runs and ends after the whole one, which saw that one ended.
  now.rows = [row(NEW, { runs: { step: 'implement', check: false, since: AT } })]
  clock.at += 60_000
  now.held = { 'work.list': new Promise((resolve) => (release = resolve)) }
  names()
  const late = viewOf(port)
  await reached('work.list')
  now.held = {}
  now.rows = [row(NEW, { status: 'succeeded' })]
  const before = closed()
  await viewOf(port, '?refresh')
  await until(() => closed() > before)
  // One short read runs at a time, however long it takes.
  names()
  clock.at += 60_000
  const other = viewOf(port, '?runs')
  await sleep(50)
  assert.deepEqual(names(), [])
  release()
  await other
  assert.deepEqual([runs(await late), runs(await readOf(port))], [[], []])
})

test('an operation that does not answer in time, or that fails, leaves its part empty and is named; a read whose status does not answer fails, and its route is closed', async () => {
  const silent = new Promise<never>(() => {})
  const handlers = standIn({ 'research.list': () => Promise.reject(new ApiError('refused', 'not on this Host')) })
  let closed = 0
  const without = (...names: string[]): Session => ({
    ask: (name, params) => (names.includes(name) ? silent : perform(handlers, name, params as never)),
    close: async () => void closed++,
  })
  const view = await read(without('worker.list', 'todo.list'), 600)
  assert.deepEqual([view.running.length, view.accounts, view.results, closed], [1, [], [], 1])
  assert.deepEqual(view.unknown, [
    'worker.list: it did not answer within the time of a read',
    'research.list: not on this Host',
    'todo.list shop: it was not in within 0.2 s',
  ])
  await assert.rejects(read(without('status'), 50), { message: 'the read took over 0.05 s' })
  await assert.rejects(readAnswer(without('research.show'), ID(5), 50), { message: 'the read took over 0.05 s' })
  assert.equal(closed, 3)
})

test('an exception in a request is answered with 500 and logged by its name and route alone, and the page goes on', async (t) => {
  // An answer fails once, before it begins or after, where the query says so.
  const failed = new Set<unknown>()
  for (const name of ['writeHead', 'end'] as const) {
    const real = ServerResponse.prototype[name] as (...args: unknown[]) => unknown
    t.mock.method(ServerResponse.prototype, name, function (this: ServerResponse, ...args: unknown[]) {
      if (this.req.url!.endsWith(`fail=${name}`) && !failed.has(this)) {
        failed.add(this)
        throw new RangeError('made-up secret')
      }
      return real.apply(this, args)
    })
  }
  let log = ''
  const port = await server(t, (await host(t)).home, {})
  t.mock.method(process.stderr, 'write', (text: string) => ((log += text), true))
  for (const path of ['/view.json', '/a-secret', '/answer.json']) {
    const { status, body } = await ask(port, `${path}?fail=writeHead`)
    assert.deepEqual([status, body], [500, 'The page could not answer.\n'], path)
  }
  // One that has begun is ended as it is.
  const { status, body } = await ask(port, '/?fail=end')
  assert.deepEqual([status, body], [200, ''])
  assert.equal(log, 'ui: RangeError in /view.json\nui: RangeError in another route\nui: RangeError in /answer.json\nui: RangeError in /\n')
  assert.equal((await ask(port, '/')).status, 200)
})

test('the manifest and the icons of the home screen are served to the allowed login alone, with their types', async (t) => {
  const { home } = await host(t)
  const port = await server(t, home, { allow: 'a@example.com' })
  const headers = { 'Tailscale-User-Login': 'a@example.com', Host: 'machine.example.ts.net' }
  const bytes = (path: string) =>
    new Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
      httpRequest({ host: '127.0.0.1', port, path, headers, agent: false }, (answer) => {
        const chunks: Buffer[] = []
        answer
          .on('data', (chunk) => chunks.push(chunk))
          .on('end', () => resolve({ status: answer.statusCode!, headers: answer.headers, body: Buffer.concat(chunks) }))
      })
        .on('error', reject)
        .end()
    })
  for (const path of ['/manifest.webmanifest', '/apple-touch-icon.png', '/icon-512.png']) {
    assert.equal((await ask(port, path)).status, 403, `${path} without a login`)
    assert.equal((await ask(port, path, { ...headers, 'Tailscale-User-Login': 'b@example.com' })).status, 403, path)
  }
  const manifest = await bytes('/manifest.webmanifest')
  assert.deepEqual([manifest.status, manifest.headers['content-type']], [200, 'application/manifest+json; charset=utf-8'])
  const said = JSON.parse(manifest.body.toString())
  assert.deepEqual([said.name, said.display, said.start_url, said.scope], ['System', 'standalone', '/', '/'])
  assert.deepEqual(
    said.icons.map((icon: any) => [icon.src, icon.sizes, icon.type]),
    [
      ['/apple-touch-icon.png', '180x180', 'image/png'],
      ['/icon-512.png', '512x512', 'image/png'],
    ],
  )
  for (const path of ['/apple-touch-icon.png', '/icon-512.png']) {
    const icon = await bytes(path)
    assert.deepEqual([icon.status, icon.headers['content-type'], icon.body.subarray(1, 4).toString()], [200, 'image/png', 'PNG'])
  }
  const page = await bytes('/')
  assert.match(page.body.toString(), /<link rel="manifest" href="\/manifest\.webmanifest"><link rel="apple-touch-icon" href="\/apple-touch-icon\.png">/)
})

test('with a login to allow, only a request with that login is answered, on every path; without one, a request that names another host or carries a login is refused', {
  timeout: 300_000,
}, async (t) => {
  const { home } = await host(t)
  const port = await server(t, home, { allow: 'a@example.com' })
  for (const path of ['/', '/view.json', '/view.json?refresh', '/nothing']) {
    assert.equal((await ask(port, path)).status, 403, `${path} without a login`)
    assert.equal((await ask(port, path, { 'Tailscale-User-Login': 'b@example.com' })).status, 403, `${path} with another login`)
  }
  // `tailscale serve` passes on the name the phone asked for.
  const headers = { 'Tailscale-User-Login': 'a@example.com', Host: 'machine.example.ts.net' }
  assert.equal((await ask(port, '/', headers)).status, 200)
  assert.equal((await ask(port, '/view.json', headers)).status, 200)
  // A website whose name resolves here reads nothing, also when it knows the login.
  const as = (Host: string) => ask(port, '/view.json', { ...headers, Host })
  for (const name of ['localhost', `127.0.0.1:${port}`, 'Machine.Example.TS.NET:8443']) assert.equal((await as(name)).status, 200, name)
  for (const name of ['example.com', 'ts.net', 'machine.example.ts.net.example.com', 'examplets.net', 'localhost.example.com'])
    assert.equal((await as(name)).status, 403, name)

  const open = await server(t, home)
  for (const name of ['localhost', `localhost:${open}`, '127.0.0.1', `127.0.0.1:${open}`])
    assert.equal((await ask(open, '/', { Host: name })).status, 200, name)
  for (const name of ['example.com', 'localhost.example.com', '127.0.0.1.example.com', 'machine.example.ts.net'])
    assert.equal((await ask(open, '/view.json', { Host: name })).status, 403, name)
  assert.equal((await ask(open, '/', { 'Tailscale-User-Login': 'a@example.com' })).status, 403, 'a login where none is allowed')
})

test("every answer allows only the page's own script and style and requests to its own origin, and is not stored", async (t) => {
  const { home } = await host(t)
  const port = await server(t, home)
  const page = await ask(port, '/')
  const hash = (tag: string) => {
    const [, ...rest] = page.body.split(`<${tag}`)
    assert.equal(rest.length, 1, `the page has one ${tag}`)
    return `'sha256-${createHash('sha256')
      .update(rest[0]!.slice(1, rest[0]!.indexOf(`</${tag}>`)))
      .digest('base64')}'`
  }
  const policy = `default-src 'none'; script-src ${hash('script')}; style-src ${hash('style')}; connect-src 'self'; img-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
  // A style attribute, and anything loaded from elsewhere, is what that policy refuses.
  // The two links of the home screen are of this origin; nothing else is loaded.
  assert.doesNotMatch(
    page.body.replace('<link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/apple-touch-icon.png">', ''),
    /\sstyle="|<link|<img|src=|@import|url\(/,
  )
  const answers = [
    page,
    await ask(port, '/view.json'),
    await ask(port, '/nothing'),
    await ask(port, '/', { Host: 'example.com' }),
    await ask(port, '/view.json', {}, 'POST'),
  ]
  assert.deepEqual(
    answers.map((one) => one.status),
    [200, 200, 404, 403, 405],
  )
  for (const { headers } of answers)
    assert.deepEqual([headers['content-security-policy'], headers['cache-control'], headers['x-content-type-options']], [policy, 'no-store', 'nosniff'])
})

test('a text over 1,000 characters goes compressed to a client that takes it so, and every other answer as it is', async (t) => {
  const { home } = await host(t)
  const port = await server(t, home)
  const get = (at: number, path: string, takes?: string) =>
    new Promise<{ headers: IncomingHttpHeaders; bytes: Buffer }>((resolve, reject) => {
      const headers = takes === undefined ? {} : { 'accept-encoding': takes }
      httpRequest({ host: '127.0.0.1', port: at, path, headers, agent: false }, (answer) => {
        const chunks: Buffer[] = []
        answer.on('data', (chunk) => chunks.push(chunk)).on('end', () => resolve({ headers: answer.headers, bytes: Buffer.concat(chunks) }))
      })
        .on('error', reject)
        .end()
    })
  const open = { br: brotliDecompressSync, gzip: gunzipSync }
  const whole = await get(port, '/')
  const page = whole.bytes.toString()
  assert.match(page, /^<!DOCTYPE html>[^]*<\/html>\s*$/)
  const { date: _, ...plain } = whole.headers
  for (const [takes, coding] of [
    ['gzip, deflate, br, zstd', 'br'],
    ['gzip;q=1.0, br;q=0.001', 'br'],
    ['GZIP , BR', 'br'],
    ['gzip', 'gzip'],
    ['br;q=0, gzip', 'gzip'],
    ['br ; Q=0.000,gzip;q=0.5', 'gzip'],
    ['gzip, *;q=0', 'gzip'],
    [undefined, undefined],
    ['', undefined],
    ['identity', undefined],
    ['deflate, x-br, gzip-9', undefined],
    ['br;q=0, gzip;q=0.0', undefined],
    ['gzip;q=none', undefined],
    // It names neither, and takes the text as it is too.
    ['*', undefined],
    ['*;q=0', undefined],
  ] as const) {
    const { headers, bytes } = await get(port, '/', takes)
    assert.equal(headers['content-encoding'], coding, takes)
    assert.equal((coding ? open[coding](bytes) : bytes).toString(), page, takes)
    const { date: _, ...others } = headers
    assert.deepEqual(others, { ...plain, vary: 'accept-encoding', ...(coding && { 'content-encoding': coding }) }, takes)
  }

  // The view of a Host that is not reached is `{"error":"…"}`, 12 characters and the reason.
  for (const [length, coding] of [
    [1000, undefined],
    [1001, 'br'],
  ] as const) {
    const reason = 'é'.repeat(length - 12)
    const failing = await server(t, home, {
      open: () => {
        throw new Error(reason)
      },
    })
    const { headers, bytes } = await get(failing, '/view.json', 'gzip, br')
    assert.equal(headers['content-encoding'], coding, `${length} characters`)
    assert.equal((coding ? open[coding](bytes) : bytes).toString(), `{"error":"${reason}"}`)
  }

  const icon = await get(port, '/icon-512.png', 'gzip, br')
  assert.ok(icon.bytes.length > 1000)
  assert.deepEqual([icon.headers['content-type'], icon.headers['content-encoding'], icon.headers.vary], ['image/png', undefined, undefined])
  assert.equal(icon.bytes.toString('latin1', 1, 4), 'PNG')
})

const item = (id: string, more: object = {}) => ({
  id,
  title: id,
  when: 'now',
  state: 'to do',
  because: 'nothing is linked',
  works: [] as object[],
  pulls: [],
  ...more,
})
/** A Host whose Project "shop" lists an item "many" of 23 Works, over two pages of the list. */
const listing = (change: Partial<Handlers> = {}): Partial<Handlers> => ({
  status: () =>
    status((answer) => {
      answer.running.items = []
      answer.todo.items = [
        { project: 'shop', list: { items: [], omitted: 2, omittedNotDone: 2, doneEarlier: 0 } },
        // A workspace without a name has that of its directory, which the operations need not take.
        { project: 'my shop', list: { items: [], omitted: 0, omittedNotDone: 0, doneEarlier: 0 } },
      ]
    }),
  'todo.list': (({ after }: { after?: string }) =>
    after === undefined
      ? {
          project: 'shop',
          items: [item('many', { works: Array.from({ length: 23 }, (_, n) => ({ id: ID(100 - n), workflow: 'development', status: 'succeeded' })) })],
          next: 'many',
          doneEarlier: 1,
        }
      : { project: 'shop', items: [item('last')], doneEarlier: 0 }) as never,
  'work.list': (({ after }: { after?: string }) =>
    after === undefined
      ? { works: [{ id: ID(100), status: 'succeeded', title: 'Newest', admittedAt: '2026-01-15T08:00:00.000Z' }], next: ID(100) }
      : { works: [{ id: ID(99), status: 'succeeded', title: 'On the second page', admittedAt: '2026-01-15T08:00:00.000Z' }] }) as never,
  ...change,
})

test('a read asks the Host only these seven operations, none of which changes anything, one page of 200 Works, one of 100 answers and at most 20 running Works', async (t) => {
  const running = Array.from({ length: 25 }, (_, n) => ({ id: ID(n + 1), workflow: 'development', admittedAt: '2026-01-15T08:00:00.000Z' }))
  const { home, asked } = await host(t, {
    status: () =>
      status((answer) => {
        answer.running = { items: running, omitted: 0 }
      }),
  })
  const view = await viewOf(await server(t, home))
  assert.equal(view.error, undefined)
  assert.deepEqual(
    asked
      .filter(([name]) => name !== 'work.show')
      .map(([name]) => name)
      .sort(),
    ['host.status', 'research.list', 'status', 'todo.list', 'work.list', 'worker.list'],
  )
  assert.deepEqual(
    asked.filter(([name]) => name === 'work.show').map(([, params]) => (params as { work: string }).work),
    running.slice(0, 20).map(({ id }) => id),
  )
  assert.deepEqual(asked.find(([name]) => name === 'work.list')![1], { limit: 200 })
  // As many answers as one page gives.
  assert.deepEqual(asked.find(([name]) => name === 'research.list')![1], { limit: 100 })
})

test('a read asks todo.list for each Project whose name it takes, all its pages; with a Host that does not know it, the view has what status gives', async (t) => {
  const stand = await host(t, listing())
  const view = await viewOf(await server(t, stand.home))
  assert.deepEqual(
    view.tasks.map((one: any) => one.id),
    ['many', 'last'],
  )
  assert.deepEqual([view.tasksLeft, view.doneEarlier], [{}, { shop: 1 }])
  assert.deepEqual(
    stand.asked.filter(([name]) => name === 'todo.list').map(([, params]) => [(params as any).project, (params as any).after]),
    [
      ['shop', undefined],
      ['shop', 'many'],
    ],
  )
  const older = await host(
    t,
    listing({
      'todo.list': () => {
        throw new ApiError('invalid_params', 'unknown operation todo.list')
      },
    }),
  )
  const left = await viewOf(await server(t, older.home))
  assert.deepEqual([left.tasks, left.tasksLeft], [[], { shop: 2 }])
  // A Host whose pages never end does not hold the read for ever.
  let page = 0
  const endless = await host(t, listing({ 'todo.list': (() => ({ project: 'shop', items: [], doneEarlier: 0, next: `n${++page}` })) as never }))
  const stopped = await viewOf(await server(t, endless.home))
  assert.deepEqual([page, stopped.tasksLeft, stopped.unknown.includes('todo.list shop: it has over 100 pages')], [100, { shop: 2 }, true])
})

/** The Works of "many", the newest first, from the `from`th on. */
const manyOf = (from: number, count: number) => `project=shop&item=many&works=${Array.from({ length: count }, (_, n) => ID(100 - from - n)).join()}`
const itemOf = (port: number, query: string, headers: OutgoingHttpHeaders = {}, method = 'GET') => ask(port, `/item.json?${query}`, headers, method)

test('the route of a task asks for those of the named Works that the task lists, the newest first, with their titles', async (t) => {
  const stand = await host(t, listing())
  const port = await server(t, stand.home)
  const shows = () => stand.asked.filter(([name]) => name === 'work.show').map(([, params]) => (params as { work: string }).work)
  await viewOf(port)
  stand.asked.length = 0
  const first = JSON.parse((await itemOf(port, `${manyOf(0, 10)},${ID(5)}`)).body)
  assert.deepEqual(
    shows().sort(),
    Array.from({ length: 10 }, (_, n) => ID(91 + n)),
  )
  assert.deepEqual([first.works.length, first.works[0].id, first.works[0].title, first.works[1].title], [10, ID(100), 'Newest', 'On the second page'])
  stand.asked.length = 0
  const last = JSON.parse((await itemOf(port, `project=shop&item=many&works=${ID(78)},${ID(80)},${ID(79)}`)).body)
  assert.deepEqual([last.works.map((one: any) => one.id), shows().length], [[ID(80), ID(79), ID(78)], 3])
  // None of these is of the task: nothing is asked for.
  assert.deepEqual([JSON.parse((await itemOf(port, `project=shop&item=many&works=${ID(5)}`)).body), shows().length], [{ works: [] }, 3])
  // What `status` did not confirm stopped at the read of the view is so in the dialog too.
  const unstopped = await host(
    t,
    listing({
      status: () =>
        status((answer) => {
          answer.host.unconfirmed.items = ['implement-0']
          answer.todo.items = [{ project: 'shop', list: { items: [], omitted: 0, omittedNotDone: 0, doneEarlier: 0 } }]
        }),
      'work.show': (({ work }: { work: string }) => workShow(work, [['implement', 'running', [['running', 'codex/1']]]])) as never,
    }),
  )
  const other = await server(t, unstopped.home)
  const dialog = JSON.parse((await itemOf(other, manyOf(0, 1))).body)
  assert.equal(dialog.works[0].steps[0].attempts[0].status, 'not confirmed stopped')
  // A running Work that no item holds is a task with its own ID.
  const alone = JSON.parse((await itemOf(other, `project=shop&item=${ID(1)}&works=${ID(1)}`)).body)
  assert.deepEqual([alone.works.length, alone.works[0].id, alone.works[0].status], [1, ID(1), 'running'])
})

test('the route of a task answers only GET, only the allowed login and only for 1 to 50 named Works of a listed item', async (t) => {
  const stand = await host(t, listing())
  const port = await server(t, stand.home, { allow: 'a@example.com' })
  const me = { 'Tailscale-User-Login': 'a@example.com' }
  await ask(port, '/view.json', me)
  stand.asked.length = 0
  assert.equal((await itemOf(port, manyOf(0, 1))).status, 403)
  assert.equal((await itemOf(port, manyOf(0, 1), { 'Tailscale-User-Login': 'b@example.com' })).status, 403)
  for (const method of ['POST', 'PUT', 'DELETE']) assert.equal((await itemOf(port, manyOf(0, 1), me, method)).status, 405, method)
  for (const query of [
    `project=shop&item=none&works=${ID(100)}`,
    `project=other&item=many&works=${ID(100)}`,
    `item=many&works=${ID(100)}`,
    `work=${ID(100)}&works=${ID(100)}`,
    `${manyOf(0, 1)}&work=${ID(100)}`,
    `${manyOf(0, 1)}&from=0`,
    'project=shop&item=many',
    'project=shop&item=many&works=',
    manyOf(0, 51),
  ])
    assert.equal((await itemOf(port, query, me)).status, 404, query)
  assert.deepEqual(stand.asked, [])
  assert.equal((await itemOf(port, manyOf(0, 50), me)).status, 200)
})

test('a Work of a task comes with what its Task asks for where that can be read, and one that fails says so beside the others; where System is not read the answer says why', async (t) => {
  const task = JSON.stringify({ goal: 'Buyers ask for the tax.', acceptance: [{ id: 'tax', requirement: 'The tax stands on the receipt.' }] })
  const texts: Record<string, object> = { 'task-100': { text: task }, 'task-99': { text: task, more: true }, 'task-98': { text: 'Sell more.' } }
  const stand = await host(
    t,
    listing({
      'work.show': (({ work }: { work: string }) => {
        if (work === ID(97)) throw new ApiError('internal', 'gone')
        return { ...workShow(work, []), task: `task-${Number(work.slice(2))}` }
      }) as never,
      'artifact.read': (({ artifact }: { artifact: string }) => ({
        id: artifact,
        kind: 'task',
        bytes: 1,
        offset: 0,
        more: false,
        ...texts[artifact],
      })) as never,
    }),
  )
  const { works } = JSON.parse((await itemOf(await server(t, stand.home), manyOf(0, 4))).body)
  assert.deepEqual(
    works.map((one: any) => one.failed ?? one.asked ?? 'no Task'),
    [{ goal: 'Buyers ask for the tax.', needs: { tax: 'The tax stands on the receipt.' } }, 'no Task', 'no Task', 'gone'],
  )
  const unread = await itemOf(
    await server(t, '', { open: () => ({ ask: () => Promise.reject(new Error('not connected')), close: async () => {} }) }),
    manyOf(0, 1),
  )
  assert.deepEqual([unread.status, JSON.parse(unread.body)], [200, { failed: 'not connected' }])
})

test('the route of an answer reads its whole text in parts, only for a listed one, and says why it could not', async (t) => {
  const listed = researchList().results[0]!
  const show = (change: object) =>
    (() => {
      const { citations: _citations, ...fields } = listed
      return { ...fields, question: {}, citations: [], task: 'task', result: 'text', ...change }
    }) as never
  const parts = ['# One\n', 'two é']
  const citations = [{ quote: 'two', source: 'https://example.com/a', state: 'not opened', reason: 'HTTP 404' }]
  let refuse = false
  const stand = await host(t, {
    'research.show': show({ citations }),
    'artifact.read': (({ artifact, offset }: { artifact: string; offset: number }) => {
      if (refuse) throw new ApiError('not_found', 'the text was removed')
      return { id: artifact, kind: 'text', bytes: 12, offset, text: parts[offset ? 1 : 0], more: !offset, ...(offset ? {} : { next: 6 }) }
    }) as never,
  })
  const port = await server(t, stand.home, { allow: 'a@example.com' })
  const me = { 'Tailscale-User-Login': 'a@example.com' }
  const answer = (query: string, headers: OutgoingHttpHeaders = me) => ask(port, `/answer.json?${query}`, headers)
  await ask(port, '/view.json', me)
  // The read of the page reads no text.
  assert.deepEqual(
    stand.asked.filter(([name]) => /^(research\.show|artifact)/.test(name)),
    [],
  )
  stand.asked.length = 0
  assert.equal((await answer(`work=${listed.work}`, {})).status, 403)
  for (const query of [`work=${ID(9)}`, '', `work=${listed.work}&from=1`]) assert.equal((await answer(query)).status, 404, query)
  assert.deepEqual(stand.asked, [])
  assert.equal((await answer(`work=${listed.work}`)).body, JSON.stringify({ text: '# One\ntwo é' }))
  assert.deepEqual(
    (stand.asked as [string, unknown][]).map(([name, params]) => [name, (params as { offset?: number }).offset]),
    [
      ['research.show', undefined],
      ['artifact.read', 0],
      ['artifact.read', 6],
    ],
  )
  refuse = true
  assert.deepEqual(JSON.parse((await answer(`work=${listed.work}`)).body), { failed: 'the text was removed' })
  // One that failed has no text, but a reason; and a Host may lack the operation.
  for (const [change, says] of [
    [show({ status: 'failed', result: undefined, reason: 'no Worker' }), { reason: 'no Worker' }],
    [
      () => {
        throw new ApiError('unknown_operation', 'unknown operation research.show')
      },
      { failed: 'unknown operation research.show', missing: true },
    ],
  ] as const) {
    const other = await server(t, (await host(t, { 'research.show': change as never })).home)
    assert.deepEqual(JSON.parse((await ask(other, `/answer.json?work=${listed.work}`)).body), says)
  }
})
