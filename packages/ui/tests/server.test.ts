/** The dashboard as a command and as a server, against a stand-in Host on a real socket in a temporary home. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request as httpRequest, ServerResponse, type IncomingHttpHeaders, type OutgoingHttpHeaders } from 'node:http'
import { connect, type AddressInfo } from 'node:net'
import { networkInterfaces, tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import { test, type TestContext } from 'node:test'
import { crc32, inflateSync } from 'node:zlib'
import { ApiError, perform, type Handlers } from '@system/api'
import { serve, socketPath } from '@system/api/socket'
import { commandSession, hostSession, read, readAnswer, type Session } from '../src/read.ts'
import { createUi, type Options } from '../src/server.ts'
import { hostStatus, researchList, RUNNING, status, workerList, workList, workShow } from './support/answers.ts'

const UI = join(import.meta.dirname, '..', 'bin', 'ui.ts')
const MCP = join(import.meta.dirname, '..', '..', 'mcp', 'bin', 'mcp.ts')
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

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
/** What `doing` gives, while the clock and the timers pass together by hand: each time is exact on a machine of any speed. */
async function byHand<T>(t: TestContext, doing: () => Promise<T>): Promise<T> {
  let clock = 0
  let done = false
  const now = t.mock.method(performance, 'now', () => clock)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const given = doing().finally(() => (done = true))
    given.catch(() => {})
    for (; !done; clock += 20, t.mock.timers.tick(20)) {
      assert.ok(clock < 600_000, 'it did not end in ten minutes by the clock of the test')
      await new Promise(setImmediate)
    }
    return await given
  } finally {
    now.mock.restore()
    t.mock.timers.reset()
  }
}

test('the command prints its address on 127.0.0.1 and answers the page and the view of the Host in SYSTEM_HOME, with the labels, emails and resets of --names', {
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
  assert.deepEqual(
    [view.accounts[0].email, view.accounts[0].resets],
    ['night@example.com', [{ name: 'Full reset', until: '2026-12-25T07:59:00.000Z' }]],
    'the email and the resets of --names',
  )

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

test('with a command after --, the view is the one over the socket, read over MCP with no other route to the Host, and given to the login of --allow alone', {
  timeout: 300_000,
}, async (t) => {
  const { home, asked } = await host(t)
  const elsewhere = mkdtempSync(join(tmpdir(), 'system-ui-none-'))
  t.after(() => rmSync(elsewhere, { recursive: true, force: true }))
  const overSocket = await viewOf(await server(t, home))
  asked.length = 0
  const { port } = await command(t, elsewhere, ['--allow', 'a@example.com', '--', '/usr/bin/env', `SYSTEM_HOME=${home}`, process.execPath, MCP, '--read-only'])
  for (const login of [{}, { 'Tailscale-User-Login': 'b@example.com' }]) assert.equal((await ask(port, '/view.json', login)).status, 403, JSON.stringify(login))
  const overCommand = JSON.parse((await ask(port, '/view.json', { 'Tailscale-User-Login': 'a@example.com' })).body)
  assert.equal(overCommand.error, undefined)
  // Two reads, which began at their own times.
  const read = ({ tag, ...view }: any) => [typeof tag, view]
  assert.deepEqual(read(overCommand), read(overSocket), 'the view over the command')
  assert.deepEqual([...new Set(asked.map(([name]) => name))].sort(), [
    'host.status',
    'research.list',
    'status',
    'todo.list',
    'work.list',
    'work.show',
    'worker.list',
  ])
})

test('a read asks the Host only these seven operations, one page of 200 Works, one of 100 answers and at most 20 running Works', async (t) => {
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

test('an operation after status that never answers, or that the Host refuses, leaves its part empty and is named, within the time of the read', {
  timeout: 60_000,
}, async (t) => {
  const two = [RUNNING, ID(2)].map((id) => ({ id, workflow: 'development', admittedAt: '2026-01-15T08:00:00.000Z' }))
  const parts = (view: Awaited<ReturnType<typeof read>>) => ({
    release: view.host.release,
    accounts: view.accounts.length,
    results: view.results.length,
    admitted: view.failures.rows.map((row) => row.at),
    steps: view.running.map((work) => work.step),
  })
  // A `status` that took most of the read leaves the others most of what is left.
  const readWith = (hangs?: string, slow = 0, ms = 1_500, refuses = false) =>
    read(
      {
        ask: async (name, params) => {
          if (slow) await pause(name === 'status' ? slow : 100)
          if (refuses && name === hangs) throw new ApiError('refused', 'not on this Host')
          if (name === hangs && (name !== 'work.show' || (params as { work: string }).work === ID(2))) return new Promise<never>(() => {})
          return perform(
            standIn({
              status: () =>
                status((answer) => {
                  answer.running = { items: two, omitted: 0 }
                }),
            }),
            name,
            params as never,
          )
        },
        close: async () => {},
      },
      ms,
    )
  const whole = await readWith()
  assert.deepEqual(whole.unknown, [])
  const all = parts(whole)
  const late = (name: string) => [`${name}: it did not answer within the time of a read`]
  await byHand(t, () =>
    Promise.all(
      (
        [
          ['host.status', {}, 'host.status'],
          ['worker.list', { accounts: 0 }, 'worker.list'],
          ['research.list', { results: 0 }, 'research.list'],
          ['work.list', { admitted: [undefined] }, 'work.list'],
          ['work.show', { steps: [all.steps[0], undefined] }, `work.show ${ID(2)}`],
          ['research.list', { results: 0 }, 'research.list', 3_600, 4_000],
          ['research.list', { results: 0 }, 'research.list', 0, 1_500, true],
        ] as [string, object, string, number?, number?, true?][]
      ).map(async ([hangs, empty, named, slow, ms, refuses]) => {
        const view = await readWith(hangs, slow, ms, refuses)
        // The lists of the Projects have a time of their own, which a slow `status` can take whole.
        assert.deepEqual(
          [parts(view), view.unknown.filter((line) => !line.startsWith('todo.list'))],
          [{ ...all, ...empty }, refuses ? ['research.list: not on this Host'] : late(named)],
          `${hangs} ${slow ?? ''} ${refuses ? 'refused' : 'silent'}`,
        )
      }),
    ),
  )
})

test('two refreshes within 15 seconds make one read, a view 4.5 minutes old is read again, or one 15 seconds old by a page that opens, requests during a read share it, and a clock set back does not stop reads', async (t) => {
  const stand = await host(t)
  let clock = 1_000_000
  const port = await server(t, stand.home, { now: () => clock })
  await Promise.all([viewOf(port), viewOf(port, '?refresh'), viewOf(port)])
  assert.equal(stand.reads(), 1, 'requests during a read share it')
  clock += 14_000
  await viewOf(port, '?refresh')
  await viewOf(port, '?refresh')
  assert.equal(stand.reads(), 1, 'a refresh within 15 seconds')
  clock += 1_000
  await readOf(port, '?refresh')
  assert.equal(stand.reads(), 2, 'a refresh after 15 seconds')
  clock += 269_000
  await viewOf(port)
  assert.equal(stand.reads(), 2, 'a view younger than 4.5 minutes is given as it is')
  clock += 1_000
  await readOf(port)
  assert.equal(stand.reads(), 3, 'a view 4.5 minutes old')
  clock += 14_000
  assert.equal((await viewOf(port, '?open')).reading, undefined, 'a page that opens within 15 seconds')
  clock += 1_000
  // The last view at once, and one read for all.
  for (const view of await Promise.all([viewOf(port, '?open'), viewOf(port, '?open')])) assert.ok(view.at)
  await readOf(port)
  assert.equal(stand.reads(), 4, 'two pages that open after 15 seconds')
  clock -= 600_000
  await readOf(port, '?refresh')
  assert.equal(stand.reads(), 5, 'the clock was set back')
  clock -= 1_000
  await readOf(port)
  assert.equal(stand.reads(), 6, 'a view from a later time than now is old')
})

test('a view that is read again is given at once, says that a read runs, and then the new one; only the first read waits', async (t) => {
  let release = () => {}
  let held: Promise<void> | undefined = new Promise((resolve) => (release = resolve))
  let count = 0
  const stand = await host(t, {
    status: (async () => {
      const nth = ++count
      await held
      return status((answer) => {
        answer.running.items[0]!.title = `read ${nth}`
      })
    }) as never,
  })
  let clock = 1_000_000
  const port = await server(t, stand.home, { now: () => clock })
  let answered = false
  const first = viewOf(port).then((view) => ((answered = true), view))
  await sleep(100)
  assert.equal(answered, false, 'the first read is waited for')
  release()
  const good = await first
  assert.deepEqual([good.running[0].title, good.reading], ['read 1', undefined])

  held = new Promise((resolve) => (release = resolve))
  clock += 270_000
  const old = await viewOf(port)
  assert.deepEqual([old.running[0].title, old.reading, old.at], ['read 1', true, good.at])
  // A press on "Read again" during the read, and after it: the same.
  assert.deepEqual([(await viewOf(port, '?refresh')).reading, stand.reads()], [true, 2])
  release()
  const next = await readOf(port)
  assert.deepEqual([next.running[0].title, next.reading, stand.reads()], ['read 2', undefined, 2])
  held = new Promise((resolve) => (release = resolve))
  clock += 16_000
  const pressed = await viewOf(port, '?refresh')
  assert.deepEqual([pressed.running[0].title, pressed.reading], ['read 2', true])
  release()
  assert.equal((await readOf(port)).running[0].title, 'read 3')
})

test('an ask that names the view it holds is answered without it while nothing in it changed, and still with what is beside it; when the Host stops answering the last good view stays, with the error', async (t) => {
  let title = 'read 1'
  const stand = await host(t, {
    status: (async () => (
      (clock += 1000),
      status((answer) => {
        answer.running.items[0]!.title = title
      })
    )) as never,
  })
  let clock = Date.parse('2026-01-15T10:00:00.000Z')
  const port = await server(t, stand.home, { now: () => clock })
  const first = await viewOf(port)
  assert.equal(first.running[0].title, 'read 1')
  assert.deepEqual(await viewOf(port, `?have=${first.tag}`), { tag: first.tag }, 'the view that is held')
  for (const query of ['', '?have=other']) assert.deepEqual(await viewOf(port, query), first)
  clock += 15_000
  title = 'read 2'
  assert.deepEqual(await viewOf(port, `?open&have=${first.tag}`), { tag: first.tag, reading: true })
  await readOf(port)
  const next = await viewOf(port, `?have=${first.tag}`)
  assert.deepEqual([next.running[0].title, next.tag === first.tag], ['read 2', false])
  await stand.close()
  clock += 15_000
  await viewOf(port, '?refresh')
  await readOf(port)
  const failed = await viewOf(port, `?have=${next.tag}`)
  assert.deepEqual(Object.keys(failed).sort(), ['error', 'tag'], 'the error beside the view that is held')
  const { error, ...kept } = await viewOf(port)
  assert.match(error, /^not connected/)
  const { error: _, ...good } = next
  assert.deepEqual(kept, good, 'the last good view')
  assert.deepEqual(Object.keys(await viewOf(await server(t, stand.home))), ['error'], 'without a good view, only the error')
})

test('a Host that fails slowly is not read back to back by a page that asks again: a minute passes after a failure, but for a press on Refresh', {
  timeout: 300_000,
}, async (t) => {
  const { home } = await host(t)
  let clock = 1_000_000
  let reads = 0
  const first = hostSession(home)
  // Each read after the first fails a minute after it began.
  const open = (): Session =>
    reads++
      ? {
          ask: async () => {
            clock += 60_000
            throw new Error('gone')
          },
          close: async () => {},
        }
      : first
  const port = await server(t, home, { open, now: () => clock })
  await viewOf(port)
  clock += 270_000
  const failed = await readOf(port)
  assert.deepEqual([failed.reading, failed.error, reads], [undefined, 'gone', 2])
  clock += 59_000
  for (const query of ['', '?open']) assert.deepEqual([(await viewOf(port, query)).reading, reads], [undefined, 2])
  await readOf(port, '?refresh')
  assert.equal(reads, 3)
  clock += 60_000
  await readOf(port)
  assert.equal(reads, 4)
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
  for (const [path, side] of [
    ['/apple-touch-icon.png', 180],
    ['/icon-512.png', 512],
  ] as const) {
    const icon = await bytes(path)
    assert.deepEqual([icon.status, icon.headers['content-type']], [200, 'image/png'])
    assert.equal(icon.body.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
    assert.deepEqual([icon.body.readUInt32BE(16), icon.body.readUInt32BE(20)], [side, side])
    const data: Buffer[] = []
    for (let at = 8; at < icon.body.length; at += 12 + icon.body.readUInt32BE(at)) {
      const length = icon.body.readUInt32BE(at)
      // Every chunk carries the check of its type and data.
      assert.equal(icon.body.readUInt32BE(at + 8 + length), crc32(icon.body.subarray(at + 4, at + 8 + length)))
      if (icon.body.subarray(at + 4, at + 8).toString() === 'IDAT') data.push(icon.body.subarray(at + 8, at + 8 + length))
    }
    const pixels = inflateSync(Buffer.concat(data))
    assert.equal(pixels.length, side * (1 + side * 3))
    // Opaque to its corners, in the clay of the page, with a light mark in the middle.
    assert.equal(pixels.subarray(1, 4).toString('hex'), '9c4526')
    assert.ok(new Set(Array.from({ length: side }, (_, x) => pixels[(side >> 1) * (1 + side * 3) + 1 + x * 3])).has(0xfa))
  }
  const page = await bytes('/')
  assert.match(page.body.toString(), /<link rel="manifest" href="\/manifest\.webmanifest"><link rel="apple-touch-icon" href="\/apple-touch-icon\.png">/)
})

test('a read, or an answer whose text does not end, that takes too long fails, and its route to the Host is closed, as after a read that fails at once', async (t) => {
  let closed = 0
  const silent = (answer: () => Promise<unknown>) => (): Session => ({ ask: answer, close: async () => void closed++ })
  const slow = await viewOf(await server(t, '', { open: silent(() => new Promise(() => {})), readMs: 50 }))
  assert.deepEqual(slow, { error: 'the read took over 0.05 s' })
  assert.equal(closed, 1, 'the route of the slow read is closed')
  const failed = await viewOf(
    await server(t, '', {
      open: silent(async () => {
        throw new Error('gone')
      }),
    }),
  )
  assert.deepEqual(failed, { error: 'gone' })
  assert.equal(closed, 2, 'the route of the failed read is closed')

  let parts = 0
  let over = false
  const session: Session = {
    ask: async (name) => {
      await sleep(5)
      if (over) throw new Error('the read is over')
      return name === 'research.show' ? { result: 'text' } : ({ text: 'x', next: ++parts } as never)
    },
    close: async () => void (over = true),
  }
  await assert.rejects(readAnswer(session, ID(5), 50), { message: 'the read took over 0.05 s' })
  assert.equal(over, true, 'the route of the answer is closed')
})

test('after a read over a command its process is gone, also when the read failed or took too long; one that is over asks nothing more, over the socket either', {
  timeout: 300_000,
}, async (t) => {
  const { home, asked: reached } = await host(t)
  const dir = mkdtempSync(join(tmpdir(), 'system-ui-pid-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  /** A command that writes its process ID and then, in the same process, runs `program`. */
  const running = (name: string, program: string) => commandSession(['/bin/sh', '-c', `echo $$ > "${join(dir, name)}"; exec ${program}`])
  const gone = (name: string) => {
    const pid = Number(readFileSync(join(dir, name), 'utf8'))
    t.after(() => {
      try {
        process.kill(pid, 'SIGKILL')
      } catch {}
    })
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }, `the process of the ${name} read is gone`)
  }
  /** Stand-ins that end neither when their input does nor on SIGTERM: one says nothing, one refuses the handshake. */
  const stubborn = (more = '') => `'${process.execPath}' -e 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000); ${more}'`
  const refusing = stubborn(
    'process.stdin.once("data", (line) => console.log(JSON.stringify({ jsonrpc: "2.0", id: JSON.parse(line).id, error: { code: -32603, message: "no" } })))',
  )

  // Closed while the MCP library is still loading: no process is started afterwards.
  const early = running('early', stubborn())
  const asked = assert.rejects(early.ask('status', {}), /the read is over/)
  await early.close()
  await asked
  assert.equal(existsSync(join(dir, 'early')), false, 'no process of a read closed early')
  const session = hostSession(home)
  await session.close()
  await assert.rejects(session.ask('status', {}), /the read is over/)
  assert.deepEqual(reached, [], 'nothing reached the Host')

  // Two of them wait for the end of a process that takes no SIGTERM, so they run side by side.
  await Promise.all([
    read(running('good', `/usr/bin/env SYSTEM_HOME="${home}" '${process.execPath}' '${MCP}' --read-only`)).then((view) => {
      assert.equal(view.running.length, 1)
      gone('good')
    }),
    assert.rejects(read(running('refused', refusing)), /no/).then(() => gone('refused')),
    assert.rejects(read(running('slow', stubborn()), 1_000), /the read took over 1 s/).then(() => gone('slow')),
  ])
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
      answer.todo.items = [{ project: 'shop', list: { items: [], omitted: 2, omittedNotDone: 2, doneEarlier: 0 } }]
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

test('a read asks todo.list for each Project with a list, all its pages; with a Host that does not know it, the view has what status gives', async (t) => {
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
  const endless = await host(t, listing({ 'todo.list': (() => ({ project: 'shop', items: [], next: `n${++page}` })) as never }))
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
  const dialog = JSON.parse((await itemOf(await server(t, unstopped.home), manyOf(0, 1))).body)
  assert.equal(dialog.works[0].steps[0].attempts[0].status, 'not confirmed stopped')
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

test('a Work of development comes with what its Task asks for, and without it where the Task cannot be read, is cut or is no such Task; another Work is not asked for its Task', async (t) => {
  const task = (goal: unknown, acceptance: unknown = [{ id: 'tax', requirement: 'The tax stands on the receipt.' }]) => JSON.stringify({ goal, acceptance })
  const texts = new Map<string, { text: string; more?: true }>([
    ['task-100', { text: task('Buyers ask for the tax.') }],
    ['task-98', { text: task('Buyers ask for the tax.'), more: true }],
    ['task-97', { text: 'Sell more.' }],
    ['task-96', { text: task(7) }],
    ['task-95', { text: task('Buyers ask for the tax.', undefined).replace(/,"acceptance.*/, '}') }],
    ['task-94', { text: task('A review.') }],
  ])
  const stand = await host(
    t,
    listing({
      'work.show': (({ work }: { work: string }) => ({
        ...workShow(work, [['implement', 'succeeded', []]]),
        task: `task-${Number(work.slice(2))}`,
        ...(work === ID(94) ? { workflow: { id: 'review', version: 1 } } : {}),
      })) as never,
      'artifact.read': (({ artifact }: { artifact: string }) => {
        const found = texts.get(artifact)
        if (!found) throw new ApiError('not_found', 'the text was removed')
        return { id: artifact, kind: 'task', bytes: found.text.length, offset: 0, more: false, ...found }
      }) as never,
    }),
  )
  const { works } = JSON.parse((await itemOf(await server(t, stand.home), manyOf(0, 7))).body)
  assert.deepEqual(
    works.map((one: any) => [Number(one.id.slice(2)), one.steps.length, one.asked]),
    [
      [100, 1, { goal: 'Buyers ask for the tax.', needs: { tax: 'The tax stands on the receipt.' } }],
      ...[99, 98, 97, 96, 95, 94].map((n) => [n, 1, undefined]),
    ],
  )
  assert.deepEqual(
    stand.asked
      .filter(([name]) => name === 'artifact.read')
      .map(([, params]) => (params as { artifact: string }).artifact)
      .sort(),
    ['task-100', 'task-95', 'task-96', 'task-97', 'task-98', 'task-99'],
  )
})

test('a task asked for before any read is read first, and a title is not looked for past the page that names its Work; where System cannot be read the answer says why, and is no 404', async (t) => {
  const later: string[] = []
  const stand = await host(
    t,
    listing({
      'work.list': (({ after }: { after?: string }) => {
        if (after !== undefined) later.push(after)
        // The second page names every Work asked for, none with a title, and says there are more.
        const works =
          after === undefined ? [] : Array.from({ length: 10 }, (_, n) => ({ id: ID(100 - n), status: 'succeeded', admittedAt: '2026-01-15T08:00:00.000Z' }))
        return { works, next: ID(1) }
      }) as never,
    }),
  )
  const reply = await itemOf(await server(t, stand.home), manyOf(0, 10))
  assert.equal(JSON.parse(reply.body).works.length, 10)
  assert.deepEqual(later, [ID(1)], 'the pages looked in for a title')
  const unread = await itemOf(
    await server(t, '', {
      open: () => ({
        ask: async () => {
          throw new Error('not connected')
        },
        close: async () => {},
      }),
    }),
    manyOf(0, 10),
  )
  assert.deepEqual([unread.status, JSON.parse(unread.body)], [200, { failed: 'not connected' }], 'where System cannot be read')
})

test('two presses at once start one read of the same Works, and a Work or a read that fails says so', async (t) => {
  let release!: () => void
  const held = new Promise<void>((resolve) => (release = resolve))
  const asked: string[] = []
  let closed = 0
  const open = (): Session => ({
    ask: async (name, params) => {
      if (name !== 'work.show') return perform(standIn(listing()), name, params as never)
      const { work } = params as { work: string }
      asked.push(work)
      await held
      if (work === ID(99)) throw new Error('gone')
      return workShow(work, [])
    },
    close: async () => void closed++,
  })
  const port = await server(t, '', { open })
  await viewOf(port)
  closed = 0
  const both = [itemOf(port, manyOf(0, 10)), itemOf(port, manyOf(0, 10))]
  while (asked.length < 10) await pause(5)
  await pause(50)
  release()
  const [one, two] = (await Promise.all(both)).map((reply) => JSON.parse(reply.body))
  assert.deepEqual([asked.length, closed], [10, 1])
  assert.deepEqual(one, two)
  assert.deepEqual([one.works[1].id, one.works[1].failed, one.works[0].id], [ID(99), 'gone', ID(100)])
  // One Work that never answers, and pages that never give a title, leave the others as they are.
  const some = (): Session => ({
    ...open(),
    ask: (name, params) => (name === 'work.list' || (params as { work: string }).work === ID(98) ? new Promise(() => {}) : open().ask(name, params)),
  })
  let route = open
  const later = await server(t, '', { open: () => route(), readMs: 1_000 })
  await viewOf(later)
  route = some
  const { failed, works } = JSON.parse((await itemOf(later, manyOf(0, 10))).body)
  assert.equal(failed, undefined)
  assert.deepEqual(
    works.map((one: any) => one.failed),
    ['', 'gone', 'it did not answer within the time of a read', ...Array(7).fill('')].map((why) => why || undefined),
  )
  // A route that does not close in time fails the whole.
  route = () => ({
    ask: async () => {
      throw new Error('gone')
    },
    close: async () => {
      throw new Error('the route did not close')
    },
  })
  assert.equal(JSON.parse((await itemOf(later, manyOf(0, 10))).body).failed, 'the route did not close')
})

test('a todo.list that never answers, or stops on a later page, leaves that Project what status gives, with the reason', { timeout: 300_000 }, async (t) => {
  let closed = false
  const silent = new Promise<never>(() => {})
  /** A Host whose list of "shop" stops at the page `from`; "library" answers at once. */
  const open = (from: number) => (): Session => {
    let pages = 0
    return {
      ask: async (name, params) => {
        // A `status` that took most of the read leaves the lists less than their third of it.
        if (name === 'status' && from === 0) await pause(2_400)
        if (name !== 'todo.list')
          return perform(
            standIn({
              status: () =>
                status((answer) => {
                  const list = {
                    items: [{ id: 'given', title: 'given', when: 'now', state: 'to do', because: 'nothing is linked' }],
                    omitted: 3,
                    omittedNotDone: 3,
                    doneEarlier: 0,
                  }
                  answer.todo.items = [
                    { project: 'shop', list },
                    { project: 'library', list },
                  ]
                }),
            }),
            name,
            params as never,
          )
        const { project } = params as { project: string }
        if (project !== 'shop') return { project, items: [item('whole')], doneEarlier: 0 }
        if (closed || pages >= from) return silent
        return { project, items: [item(`p${pages}`)], next: `p${pages++}`, doneEarlier: 0 }
      },
      close: async () => void (closed = true),
    }
  }
  for (const from of [0, 2]) {
    closed = false
    const view = await byHand(t, () => read(open(from)(), 3_000))
    assert.deepEqual(
      view.tasks.map((one) => [one.project, one.id]),
      [
        ['shop', 'given'],
        ['library', 'whole'],
      ],
      `from page ${from}`,
    )
    assert.deepEqual(view.tasksLeft, { shop: 3 })
    const why = from === 0 ? /^todo\.list shop: it was not in within 0\.3 s$/ : /^todo\.list shop: it was not in within 1 s$/
    assert.ok(
      view.unknown.some((line) => why.test(line)),
      view.unknown.join(),
    )
  }
  // Past the time limit no further page is asked for.
  let asked = 0
  const slow = open(9)()
  const then = await byHand(t, async () => {
    await read(
      {
        ...slow,
        ask: async (name, params) => {
          if (name !== 'todo.list') return slow.ask(name, params)
          await pause(100)
          return { project: (params as { project: string }).project, items: [], next: `n${asked++}`, doneEarlier: 0 }
        },
      },
      900,
    )
    const then = asked
    await pause(500)
    return then
  })
  // The page that was under way of each of the two lists may still come in.
  assert.ok(asked <= then + 2, `${then}, then ${asked}`)
  // A page that fails after others does not give the pages so far as the whole list.
  const failing = (): Session => {
    const inner = open(9)()
    return {
      ...inner,
      ask: async (name, params) => {
        if (name === 'todo.list' && (params as { after?: string }).after !== undefined) throw new Error('gone')
        return inner.ask(name, params)
      },
    }
  }
  closed = false
  const view = await read(failing())
  assert.deepEqual(
    view.tasks.map((one) => one.id),
    ['given', 'whole'],
  )
  assert.ok(view.unknown.includes('todo.list shop: gone'), view.unknown.join())
})

/** `work.list` in pages of one: a failed Work a page, the third admitted before the period. */
const older = (works: [number, string][]) =>
  (({ after }: { after?: string }) => {
    const from = after === undefined ? 0 : works.findIndex(([n]) => ID(n) === after) + 1
    const [n, admittedAt] = works[from]!
    return {
      works: [{ id: ID(n), status: 'failed', title: `Work ${n}`, workflow: 'development', admittedAt, reason: 'broke' }],
      ...(from + 1 < works.length ? { next: ID(n) } : {}),
    }
  }) as never
const PAGED: [number, string][] = [
  [31, '2026-01-15T08:00:00.000Z'],
  [32, '2026-01-15T07:00:00.000Z'],
  [33, '2026-01-13T07:00:00.000Z'],
  [34, '2026-01-12T07:00:00.000Z'],
]

test('a read follows work.list until a page ends before the period, and only a Work that failed, runs or is a published change, and is listed, can be asked for', async (t) => {
  const stand = await host(t, { 'work.list': older(PAGED) })
  const port = await server(t, stand.home)
  const view = await viewOf(port)
  assert.deepEqual(
    stand.asked.filter(([name]) => name === 'work.list').map(([, params]) => (params as { after?: string }).after),
    [undefined, ID(31), ID(32)],
  )
  // The one of `status` that no page holds is listed by what `status` says.
  assert.deepEqual(
    view.failures.rows.map((row: any) => row.id),
    [ID(31), ID(32), ID(4)],
  )
  stand.asked.length = 0
  const ask2 = (query: string) => ask(port, `/failed.json?${query}`)
  const named = (n: number) => `work=${ID(n)}&works=${ID(n)}`
  for (const query of [named(33), named(9), '', `works=${ID(31)}`, `work=${ID(31)}`, `${named(31)}&project=shop`, `${named(31)}&from=0`])
    assert.equal((await ask2(query)).status, 404, query)
  assert.deepEqual(stand.asked, [])
  const reply = JSON.parse((await ask2(`${named(32)},${ID(31)}`)).body)
  assert.deepEqual(
    [reply.works.map((one: any) => [one.id, one.title, one.steps.length]), (stand.asked as [string, unknown][]).map(([name]) => name)],
    [[[ID(32), 'Work 32', 1]], ['work.show', 'artifact.read']],
  )
  // Also one that runs or is a published change, and of those that ended well no other.
  const done = (n: number, workflow: string) => ({
    id: ID(n),
    title: `Work ${n}`,
    workflow,
    status: 'succeeded',
    endedAt: '2026-01-15T08:00:00.000Z',
    pullRequest: `https://github.com/example/shop/pull/${n}`,
  })
  const tasks = await server(
    t,
    (
      await host(t, {
        status: () =>
          status((answer) => {
            answer.ended.latest.items.push(done(41, 'development'), done(42, 'review'))
          }),
      })
    ).home,
  )
  const { running } = await viewOf(tasks)
  assert.deepEqual(
    await Promise.all([running[0].id, ID(41), ID(42)].map(async (id) => (await ask(tasks, `/failed.json?work=${id}&works=${id}`)).status)),
    [200, 200, 404],
  )
  // Pages with no end, or a page with no Work, do not hold the read.
  let page = 0
  const endless = await host(t, {
    'work.list': (() => ({ works: [{ id: ID(++page), status: 'succeeded', admittedAt: '2026-01-15T08:00:00.000Z' }], next: ID(page) })) as never,
  })
  await viewOf(await server(t, endless.home))
  assert.equal(page, 30)
})

test('a Host whose further pages of work.list never answer, or fail, still gives the view and says how many failed Works are not listed', {
  timeout: 300_000,
}, async (t) => {
  await byHand(t, () =>
    Promise.all(
      [
        () => new Promise<never>(() => {}),
        async () => {
          throw new Error('gone')
        },
      ].map(async (further) => {
        const open = (): Session => ({
          ask: async (name, params) => {
            if (name === 'work.list' && (params as { after?: string }).after !== undefined) return further()
            // Slow, and beside the pages: after them it would not be in within the read.
            if (name === 'work.show') await pause(3_300)
            return perform(
              standIn({
                'work.list': older(PAGED),
                status: () =>
                  status((answer) => {
                    answer.ended.submitted.failed = 5
                    answer.ended.schedules.failed = 0
                  }),
              }),
              name,
              params as never,
            )
          },
          close: async () => {},
        })
        const view = await read(open(), 4_500)
        assert.deepEqual(
          [view.failures.rows.map((row) => row.id), view.failures.left.failed, view.tasks.length, view.running[0]!.step],
          [[ID(31), ID(4)], 3, 1, 'implement'],
        )
        assert.ok(
          view.unknown.some((line) => /^work\.list, further pages: (they were not in within 1\.5 s|gone)$/.test(line)),
          view.unknown.join(),
        )
      }),
    ),
  )
})

test('an operation the Host lacks is told apart from a failure, over MCP and over the socket', { timeout: 300_000 }, async (t) => {
  // The real MCP server, told to call two tools it does not have. Its answer names one of them as it was asked, and the other not.
  const whole = await host(t)
  const mcp = (home: string, command: string) =>
    commandSession(['/bin/sh', '-c', command.replace('MCP', `SYSTEM_HOME='${home}' '${process.execPath}' '${MCP}' --read-only`)])
  // Words alone are not it: a Host that lacks one operation and refuses two in the words of a lack.
  const words = await host(t, {
    'research.list': () => {
      throw new ApiError('unknown_operation', 'unknown operation research.list')
    },
    'worker.list': () => {
      throw new ApiError('internal', 'Tool worker_list not found')
    },
    'todo.list': () => {
      throw new ApiError('refused', 'unknown operation todo.list; no')
    },
  })
  await Promise.all(
    (
      [
        [
          'a server without two tools',
          mcp(whole.home, `sed -u 's/"research_list"/"x_research_list"/;s/"todo_list"/"x_todo_list"/' | MCP | sed -u 's/x_todo_list/todo_list/g'`),
          undefined,
          ['research.list: Tool x_research_list not found', 'todo.list shop: Tool todo_list not found'],
        ],
        // A newer MCP server before an older Host passes on what the Host says.
        [
          'a Host behind its MCP server',
          mcp(words.home, 'MCP'),
          true,
          [
            'worker.list: internal: Tool worker_list not found',
            'research.list: unknown_operation: unknown operation research.list',
            'todo.list shop: refused: unknown operation todo.list; no',
          ],
        ],
        [
          'the Host over the socket',
          hostSession(words.home),
          true,
          ['worker.list: Tool worker_list not found', 'research.list: unknown operation research.list', 'todo.list shop: unknown operation todo.list; no'],
        ],
      ] as const
    ).map(async ([what, session, foundUnknown, unknown]) => {
      const view = await read(session)
      assert.deepEqual([view.foundUnknown, view.unknown], [foundUnknown, unknown], what)
    }),
  )
})

test('a pull request that a running Work published or repairs is known to be in work, though the Work is of no task and no list tells its change, also where another operation never answers', async (t) => {
  const url = 'https://example.com/shop/pull/41'
  const published = { publication: { attempts: [], number: 41, url } }
  const running = (work: string) => workShow(work, [['implement', 'running', [['running', 'claude-code/1']]]])
  const change = { ...workShow(ID(7), []), status: 'succeeded', ...published }
  const busy = async (show: (work: string) => object, hangs?: string) => {
    const view = await byHand(t, () =>
      read(
        {
          ask: async (name, params) =>
            name === hangs
              ? new Promise<never>(() => {})
              : perform(standIn({ 'work.show': (({ work }: { work: string }) => show(work)) as never }), name, params as never),
          close: async () => {},
        },
        1_500,
      ),
    )
    return [view.pulls.map(({ url, busy }) => [url, busy]), view.unknown]
  }
  const repairs = (work: string) => (work === ID(7) ? change : { ...running(work), repairs: ID(7) })
  assert.deepEqual(await busy(repairs), [[[url, true]], []])
  assert.deepEqual(await busy(repairs, 'research.list'), [[[url, true]], ['research.list: it did not answer within the time of a read']])
  assert.deepEqual(await busy((work) => ({ ...running(work), ...published })), [[[url, true]], []])
  // A review holds a merge, and a reading of the diff alone does not.
  const reads = (id: string) => (work: string) => ({ ...running(work), workflow: { id, version: 1 }, ...published })
  assert.deepEqual(await busy(reads('review')), [[[url, true]], []])
  assert.deepEqual(await busy(reads('diff-review')), [[[url, undefined]], []])
  assert.deepEqual(await busy(running), [[[url, undefined]], []])
})

test('the route of an answer reads its whole text in parts, only for a listed one, and says why it could not', async (t) => {
  const listed = researchList().results[0]!
  const show = (change: object) =>
    (() => {
      const { findings: _findings, citations: _citations, ...fields } = listed
      return { ...fields, question: {}, findings: [], citations: [], task: 'task', result: 'text', ...change }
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
  assert.equal((await answer(`work=${listed.work}`)).body, JSON.stringify({ text: '# One\ntwo é', citations }))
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
