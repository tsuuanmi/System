/** The dashboard as a command and as a server, against a stand-in Host on a real socket in a temporary home. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request as httpRequest, type IncomingHttpHeaders, type OutgoingHttpHeaders } from 'node:http'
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

const standIn = (change: Partial<Handlers> = {}) => ({
  status: () => status(),
  'host.status': () => hostStatus(),
  'worker.list': () => workerList(),
  'research.list': () => researchList(),
  'work.list': () => workList(),
  'todo.list': ({ project }: { project: string }) => ({ project, items: (status().todo.items.find((one) => one.project === project)?.list?.items ?? []).map((item) => ({ ...item, works: [], pulls: [] })) }),
  'work.show': ({ work }: { work: string }) => workShow(work, [['implement', 'running', [['running', 'claude-code/1']]]]),
  ...change,
}) as unknown as Handlers

/** A Host of a temporary home; `asked` takes each operation that reaches it, with its parameters. */
async function host(t: TestContext, change: Partial<Handlers> = {}) {
  const home = mkdtempSync(join(tmpdir(), 'system-ui-'))
  const asked: [string, unknown][] = []
  const served = await serve(socketPath(home), (name, params) => (asked.push([name, params]), perform(standIn(change), name, params)))
  let closed = false
  const close = async () => { if (!closed) { closed = true; await served.close() } }
  t.after(async () => {
    await close()
    rmSync(home, { recursive: true, force: true })
  })
  return { home, asked, close, reads: () => asked.filter(([name]) => name === 'status').length }
}

interface Reply { status: number; headers: IncomingHttpHeaders; body: string }
const ask = (port: number, path: string, headers: OutgoingHttpHeaders = {}, method = 'GET') =>
  new Promise<Reply>((resolve, reject) => {
    httpRequest({ host: '127.0.0.1', port, path, method, headers, agent: false }, (answer) => {
      let body = ''
      answer.setEncoding('utf8').on('data', (chunk) => (body += chunk)).on('end', () => resolve({ status: answer.statusCode!, headers: answer.headers, body }))
    }).on('error', reject).end()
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
  const child = spawn(process.execPath, [UI, '--port', '0', ...args], { env: { PATH: process.env.PATH, SYSTEM_HOME: home, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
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

test('the command prints its address on 127.0.0.1 and answers the page and the view of the Host in SYSTEM_HOME', { timeout: 300_000 }, async (t) => {
  const { home } = await host(t)
  // `SYSTEM_UI_PATH` is read only with a channel to the process that started the command, and this one has none.
  const { port, line } = await command(t, home, [], { SYSTEM_UI_PATH: 'f'.repeat(32) })
  assert.equal(line, `ui: http://127.0.0.1:${port}/`)

  const page = await ask(port, '/')
  assert.equal(page.status, 200)
  assert.match(page.headers['content-type']!, /^text\/html/)
  assert.match(page.body, /^<!DOCTYPE html>/)
  assert.doesNotMatch(page.body, /id="sample"/)

  const view = await viewOf(port)
  assert.equal(view.error, undefined)
  assert.deepEqual(view.running.map((work: any) => [work.id, work.workers]), [[RUNNING, ['claude-code/1']]])
  assert.deepEqual(view.accounts.map((account: any) => account.ref), ['claude-code/1', 'codex/1', 'gemini-website/2'])

  // Bound to every address, it would answer on another one of this machine too. The loopback of macOS has only the first.
  const another = process.platform === 'darwin' ? Object.values(networkInterfaces()).flat().find((one) => one?.family === 'IPv4' && !one.internal)?.address : '127.0.0.2'
  if (another) await assert.rejects(new Promise((resolve, reject) => connect({ host: another, port }).on('connect', resolve).on('error', reject)))
})

/** A temporary directory with a names file that does not exist yet. */
function namesFile(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'system-ui-names-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'names.json')
  return { path, write: (text: string) => writeFileSync(path, text) }
}

test('--names gives the Accounts their label and email, and an edit of the file shows after the next read without a restart', { timeout: 300_000 }, async (t) => {
  const { home } = await host(t)
  const file = namesFile(t)
  file.write(JSON.stringify({ 'claude-code/1': { label: 'Night work', email: 'night@example.com', resets: [{ name: 'Full reset', until: '2026-12-25T14:59:00+07:00' }] } }))
  const first = await viewOf((await command(t, home, ['--names', file.path])).port)
  assert.deepEqual(first.labels, { 'claude-code/1': 'Night work' })
  assert.deepEqual([first.accounts[0].ref, first.accounts[0].email, first.accounts[0].resets], ['claude-code/1', 'night@example.com', [{ name: 'Full reset', until: '2026-12-25T07:59:00.000Z' }]])
  assert.equal(first.namesFailed, undefined)
  await assert.rejects(command(t, home, ['--names', '']), /ui ended with 2: ui: --names needs a file/)

  let clock = 1_000_000
  const port = await server(t, home, { now: () => clock, names: file.path })
  assert.deepEqual((await viewOf(port)).labels, { 'claude-code/1': 'Night work' })
  file.write(JSON.stringify({ 'claude-code/1': { label: 'Day work' } }))
  clock += 16_000
  assert.deepEqual((await readOf(port, '?refresh')).labels, { 'claude-code/1': 'Day work' })
})

test('with a names file that is missing, not JSON or has a wrong field, the view has the Accounts and says why without a value of the file', async (t) => {
  const { home } = await host(t)
  const file = namesFile(t)
  const cases: [string | undefined, string][] = [
    [undefined, 'there is no such file'],
    ['{"claude-code/1": {"label": "Secret", "email": secret@example.com}}', 'it is not JSON'],
    ['{"claude-code/1": {"label": "Secret", "email": ["secret@example.com"]}}', 'entry 1: email is not text'],
  ]
  for (const [text, why] of cases) {
    if (text !== undefined) file.write(text)
    const view = await viewOf(await server(t, home, { names: file.path }))
    assert.equal(view.namesFailed, why)
    assert.deepEqual(view.labels, {})
    assert.deepEqual(view.accounts.map((account: any) => [account.ref, account.email]), [['claude-code/1', undefined], ['codex/1', undefined], ['gemini-website/2', undefined]])
    assert.equal(view.error, undefined)
  }
})

test('with a command after --, the view is the one over the socket, read over MCP with no other route to the Host', { timeout: 300_000 }, async (t) => {
  const { home, asked } = await host(t)
  const elsewhere = mkdtempSync(join(tmpdir(), 'system-ui-none-'))
  t.after(() => rmSync(elsewhere, { recursive: true, force: true }))
  const overSocket = await viewOf((await command(t, home)).port)
  asked.length = 0
  const { port } = await command(t, elsewhere, ['--', '/usr/bin/env', `SYSTEM_HOME=${home}`, process.execPath, MCP, '--read-only'])
  const overCommand = await viewOf(port)
  assert.equal(overCommand.error, undefined)
  // Two reads, which began at their own times.
  const read = ({ began, tag, ...view }: any) => [typeof began, typeof tag, view]
  assert.deepEqual(read(overCommand), read(overSocket))
  assert.deepEqual([...new Set(asked.map(([name]) => name))].sort(), ['host.status', 'research.list', 'status', 'todo.list', 'work.list', 'work.show', 'worker.list'])
})

test('a read asks the Host only these seven operations, one page of 200 Works and at most 20 running Works', async (t) => {
  const running = Array.from({ length: 25 }, (_, n) => ({ id: ID(n + 1), workflow: 'development', admittedAt: '2026-01-15T08:00:00.000Z' }))
  const { home, asked } = await host(t, { status: () => status((answer) => { answer.running = { items: running, omitted: 0 } }) })
  const view = await viewOf(await server(t, home))
  assert.equal(view.error, undefined)
  assert.deepEqual(asked.filter(([name]) => name !== 'work.show').map(([name]) => name).sort(), ['host.status', 'research.list', 'status', 'todo.list', 'work.list', 'worker.list'])
  assert.deepEqual(asked.filter(([name]) => name === 'work.show').map(([, params]) => (params as { work: string }).work), running.slice(0, 20).map(({ id }) => id))
  assert.deepEqual(asked.find(([name]) => name === 'work.list')![1], { limit: 200 })
})

test('an operation the Host refuses leaves its part empty and is named in unknown', async (t) => {
  const { home } = await host(t, { 'research.list': () => { throw new ApiError('refused', 'not on this Host') } })
  const view = await viewOf(await server(t, home))
  assert.deepEqual(view.results, [])
  assert.deepEqual(view.unknown, ['research.list: not on this Host'])
  assert.equal(view.running.length, 1)
})

test('an operation after status that never answers leaves its part empty and is named, within the time of the read', { timeout: 60_000 }, async () => {
  const two = [RUNNING, ID(2)].map((id) => ({ id, workflow: 'development', admittedAt: '2026-01-15T08:00:00.000Z' }))
  const parts = (view: Awaited<ReturnType<typeof read>>) => ({ release: view.host.release, accounts: view.accounts.length, results: view.results.length, admitted: view.failures.rows.map((row) => row.at), steps: view.running.map((work) => work.step) })
  // A `status` that took most of the read leaves the others most of what is left.
  const readWith = (hangs?: string, slow = 0, ms = 1_500) => read({
    ask: async (name, params) => {
      if (slow) await sleep(name === 'status' ? slow : 100)
      if (name === hangs && (name !== 'work.show' || (params as { work: string }).work === ID(2))) return new Promise<never>(() => {})
      return perform(standIn({ status: () => status((answer) => { answer.running = { items: two, omitted: 0 } }) }), name, params as never)
    },
    close: async () => {},
  }, ms)
  const whole = await readWith()
  assert.deepEqual(whole.unknown, [])
  const all = parts(whole)
  const late = (name: string) => [`${name}: it did not answer within the time of a read`]
  await Promise.all(([
    ['host.status', {}, 'host.status'],
    ['worker.list', { accounts: 0 }, 'worker.list'],
    ['research.list', { results: 0 }, 'research.list'],
    ['work.list', { admitted: [undefined] }, 'work.list'],
    ['work.show', { steps: [all.steps[0], undefined] }, `work.show ${ID(2)}`],
    ['research.list', { results: 0 }, 'research.list', 3_600, 4_000],
  ] as [string, object, string, number?, number?][]).map(async ([hangs, empty, named, slow, ms]) => {
    const view = await readWith(hangs, slow, ms)
    // The lists of the Projects have a time of their own, which a slow `status` can take whole.
    assert.deepEqual([parts(view), view.unknown.filter((line) => !line.startsWith('todo.list'))], [{ ...all, ...empty }, late(named)], hangs)
  }))
})

test('after a good read, a Host that stops answering leaves the last good view with error; without one, only error', async (t) => {
  const stand = await host(t)
  let clock = 1_000_000
  const port = await server(t, stand.home, { now: () => clock })
  const good = await viewOf(port)
  await stand.close()
  clock += 16_000
  const after = await readOf(port, '?refresh')
  assert.match(after.error, /^not connected/)
  assert.deepEqual({ ...after, error: undefined }, { ...good, error: undefined })

  const never = await viewOf(await server(t, stand.home))
  assert.deepEqual(Object.keys(never), ['error'])
})

test('two refreshes within 15 seconds make one read, a view 4.5 minutes old is read again, or one 15 seconds old by a page that opens, and requests during a read share it', async (t) => {
  const stand = await host(t)
  let clock = 1_000_000
  const port = await server(t, stand.home, { now: () => clock })
  await Promise.all([viewOf(port), viewOf(port, '?refresh'), viewOf(port)])
  assert.equal(stand.reads(), 1)
  clock += 14_000
  await viewOf(port, '?refresh')
  await viewOf(port, '?refresh')
  assert.equal(stand.reads(), 1)
  clock += 1_000
  await readOf(port, '?refresh')
  assert.equal(stand.reads(), 2)
  clock += 269_000
  await viewOf(port)
  assert.equal(stand.reads(), 2, 'a view younger than 4.5 minutes is given as it is')
  clock += 1_000
  await readOf(port)
  assert.equal(stand.reads(), 3)
  clock += 14_000
  assert.equal((await viewOf(port, '?open')).reading, undefined)
  clock += 1_000
  // The last view at once, and one read for all.
  for (const view of await Promise.all([viewOf(port, '?open'), viewOf(port, '?open')])) assert.ok(view.at)
  await readOf(port)
  assert.equal(stand.reads(), 4)
})

test('a view that is read again is given at once, says that a read runs, and then the new one; only the first read waits', async (t) => {
  let release = () => {}
  let held: Promise<void> | undefined = new Promise((resolve) => (release = resolve))
  let count = 0
  const stand = await host(t, { status: (async () => { const nth = ++count; await held; return status((answer) => { answer.running.items[0]!.title = `read ${nth}` }) }) as never })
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

test('an ask that names the view it holds is answered without it while nothing in it changed, and still with what is beside it', async (t) => {
  let title = 'read 1'
  const stand = await host(t, { status: (async () => (clock += 1000, status((answer) => { answer.running.items[0]!.title = title }))) as never })
  let clock = Date.parse('2026-01-15T10:00:00.000Z')
  const port = await server(t, stand.home, { now: () => clock })
  const first = await viewOf(port)
  // The time is that of the beginning, not of the end: a press that ended meanwhile may be missing in it.
  assert.deepEqual([first.running[0].title, first.began], ['read 1', '2026-01-15T10:00:00.000Z'])
  assert.deepEqual(await viewOf(port, `?have=${first.tag}`), { tag: first.tag })
  for (const query of ['', '?have=other']) assert.deepEqual(await viewOf(port, query), first)
  clock += 15_000
  title = 'read 2'
  assert.deepEqual(await viewOf(port, `?open&have=${first.tag}`), { tag: first.tag, reading: true })
  await readOf(port)
  const next = await viewOf(port, `?have=${first.tag}`)
  assert.deepEqual([next.running[0].title, next.began, next.tag === first.tag], ['read 2', '2026-01-15T10:00:16.000Z', false])
  await stand.close()
  clock += 15_000
  await viewOf(port, '?refresh')
  await readOf(port)
  const failed = await viewOf(port, `?have=${next.tag}`)
  assert.deepEqual(Object.keys(failed).sort(), ['error', 'tag'])
})

test('a Host that fails slowly is not read back to back by a page that asks again: a minute passes after a failure, but for a press on Refresh', { timeout: 300_000 }, async (t) => {
  const { home } = await host(t)
  let clock = 1_000_000
  let reads = 0
  const first = hostSession(home)
  // Each read after the first fails a minute after it began.
  const open = (): Session => (reads++ ? { ask: async () => { clock += 60_000; throw new Error('gone') }, close: async () => {} } : first)
  const ui = createUi({ open, now: () => clock })
  await new Promise<void>((resolve) => ui.listen(0, '127.0.0.1', resolve))
  t.after(() => void ui.close())
  const { port } = ui.address() as AddressInfo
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

test('the manifest and the icons of the home screen are served to the allowed login alone, with their types', async (t) => {
  const { home } = await host(t)
  const port = await server(t, home, { allow: 'a@example.com' })
  const headers = { 'Tailscale-User-Login': 'a@example.com', Host: 'machine.example.ts.net' }
  const bytes = (path: string) => new Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
    httpRequest({ host: '127.0.0.1', port, path, headers, agent: false }, (answer) => {
      const chunks: Buffer[] = []
      answer.on('data', (chunk) => chunks.push(chunk)).on('end', () => resolve({ status: answer.statusCode!, headers: answer.headers, body: Buffer.concat(chunks) }))
    }).on('error', reject).end()
  })
  for (const path of ['/manifest.webmanifest', '/apple-touch-icon.png', '/icon-512.png']) {
    assert.equal((await ask(port, path)).status, 403, `${path} without a login`)
    assert.equal((await ask(port, path, { ...headers, 'Tailscale-User-Login': 'b@example.com' })).status, 403, path)
  }
  const manifest = await bytes('/manifest.webmanifest')
  assert.deepEqual([manifest.status, manifest.headers['content-type']], [200, 'application/manifest+json; charset=utf-8'])
  const said = JSON.parse(manifest.body.toString())
  assert.deepEqual([said.name, said.display, said.start_url, said.scope], ['System', 'standalone', '/', '/'])
  assert.deepEqual(said.icons.map((icon: any) => [icon.src, icon.sizes, icon.type]), [['/apple-touch-icon.png', '180x180', 'image/png'], ['/icon-512.png', '512x512', 'image/png']])
  for (const [path, side] of [['/apple-touch-icon.png', 180], ['/icon-512.png', 512]] as const) {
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

test('a read that takes too long fails, and its route to the Host is closed, as after a read that fails at once', async (t) => {
  let closed = 0
  const silent = (answer: () => Promise<unknown>) => (): Session => ({ ask: answer, close: async () => void closed++ })
  const slow = await viewOf(await server(t, '', { open: silent(() => new Promise(() => {})), readMs: 50 }))
  assert.deepEqual(slow, { error: 'the read took over 0.05 s' })
  assert.equal(closed, 1)
  const failed = await viewOf(await server(t, '', { open: silent(async () => { throw new Error('gone') }) }))
  assert.deepEqual(failed, { error: 'gone' })
  assert.equal(closed, 2)
})

test('after a read over a command its process is gone, also when the read failed or took too long', { timeout: 300_000 }, async (t) => {
  const { home } = await host(t)
  const dir = mkdtempSync(join(tmpdir(), 'system-ui-pid-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  /** A command that writes its process ID and then, in the same process, runs `program`. */
  const running = (name: string, program: string) => commandSession(['/bin/sh', '-c', `echo $$ > "${join(dir, name)}"; exec ${program}`])
  const gone = (name: string) => {
    const pid = Number(readFileSync(join(dir, name), 'utf8'))
    t.after(() => { try { process.kill(pid, 'SIGKILL') } catch {} })
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }, `the process of the ${name} read is gone`)
  }
  /** Stand-ins that end neither when their input does nor on SIGTERM: one says nothing, one refuses the handshake. */
  const stubborn = (more = '') => `'${process.execPath}' -e 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000); ${more}'`
  const refusing = stubborn('process.stdin.once("data", (line) => console.log(JSON.stringify({ jsonrpc: "2.0", id: JSON.parse(line).id, error: { code: -32603, message: "no" } })))')

  // Closed while the MCP library is still loading: no process is started afterwards.
  const early = running('early', stubborn())
  const asked = assert.rejects(early.ask('status', {}), /the read is over/)
  await early.close()
  await asked
  assert.equal(existsSync(join(dir, 'early')), false)

  const view = await read(running('good', `/usr/bin/env SYSTEM_HOME="${home}" '${process.execPath}' '${MCP}' --read-only`))
  assert.equal(view.running.length, 1)
  gone('good')
  // Each waits for the end of a process that takes no SIGTERM, so the two run side by side.
  await Promise.all([
    assert.rejects(read(running('refused', refusing)), /no/).then(() => gone('refused')),
    assert.rejects(read(running('slow', stubborn()), 1_000), /the read took over 1 s/).then(() => gone('slow')),
  ])
})

test('with --allow, only a request with that login is answered, on every path', { timeout: 300_000 }, async (t) => {
  const { home } = await host(t)
  const { port } = await command(t, home, ['--allow', 'a@example.com'])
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
  for (const name of ['example.com', 'ts.net', 'machine.example.ts.net.example.com', 'examplets.net', 'localhost.example.com']) assert.equal((await as(name)).status, 403, name)
})

test('without --allow, a request that names another host or carries a login is refused', async (t) => {
  const { home } = await host(t)
  const port = await server(t, home)
  for (const name of ['localhost', `localhost:${port}`, '127.0.0.1', `127.0.0.1:${port}`]) assert.equal((await ask(port, '/', { Host: name })).status, 200, name)
  for (const name of ['example.com', 'localhost.example.com', '127.0.0.1.example.com', 'machine.example.ts.net']) assert.equal((await ask(port, '/view.json', { Host: name })).status, 403, name)
  assert.equal((await ask(port, '/', { 'Tailscale-User-Login': 'a@example.com' })).status, 403)
})

test('every answer allows only the page\'s own script and style and requests to its own origin, and is not stored', async (t) => {
  const { home } = await host(t)
  const port = await server(t, home)
  const page = await ask(port, '/')
  const hash = (tag: string) => {
    const [, ...rest] = page.body.split(`<${tag}`)
    assert.equal(rest.length, 1, `the page has one ${tag}`)
    return `'sha256-${createHash('sha256').update(rest[0]!.slice(1, rest[0]!.indexOf(`</${tag}>`))).digest('base64')}'`
  }
  const policy = `default-src 'none'; script-src ${hash('script')}; style-src ${hash('style')}; connect-src 'self'; img-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
  // A style attribute, and anything loaded from elsewhere, is what that policy refuses.
  // The two links of the home screen are of this origin; nothing else is loaded.
  assert.doesNotMatch(page.body.replace('<link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/apple-touch-icon.png">', ''), /\sstyle="|<link|<img|src=|@import|url\(/)
  const answers = [page, await ask(port, '/view.json'), await ask(port, '/nothing'), await ask(port, '/', { Host: 'example.com' }), await ask(port, '/view.json', {}, 'POST')]
  assert.deepEqual(answers.map((one) => one.status), [200, 200, 404, 403, 405])
  for (const { headers } of answers) assert.deepEqual([headers['content-security-policy'], headers['cache-control'], headers['x-content-type-options']], [policy, 'no-store', 'nosniff'])
})

const item = (id: string, more: object = {}) => ({ id, title: id, when: 'now', state: 'to do', because: 'nothing is linked', works: [] as object[], pulls: [], ...more })
/** A Host whose Project "shop" lists an item "many" of 23 Works, over two pages of the list. */
const listing = (change: Partial<Handlers> = {}): Partial<Handlers> => ({
  status: () => status((answer) => { answer.running.items = []; answer.todo.items = [{ project: 'shop', list: { items: [], omitted: 2, omittedNotDone: 2, doneEarlier: 0 } }] }),
  'todo.list': (({ after }: { after?: string }) => after === undefined
    ? { project: 'shop', items: [item('many', { works: Array.from({ length: 23 }, (_, n) => ({ id: ID(100 - n), workflow: 'development', status: 'succeeded' })) })], next: 'many', doneEarlier: 1, foundEarlier: 1 }
    : { project: 'shop', items: [item('last')], doneEarlier: 0 }) as never,
  'work.list': (({ after }: { after?: string }) => after === undefined
    ? { works: [{ id: ID(100), status: 'succeeded', title: 'Newest', admittedAt: '2026-01-15T08:00:00.000Z' }], next: ID(100) }
    : { works: [{ id: ID(99), status: 'succeeded', title: 'On the second page', admittedAt: '2026-01-15T08:00:00.000Z' }] }) as never,
  ...change,
})

test('a read asks todo.list for each Project with a list, all its pages; with a Host that does not know it, the view has what status gives', async (t) => {
  const stand = await host(t, listing())
  const view = await viewOf(await server(t, stand.home))
  assert.deepEqual(view.tasks.map((one: any) => one.id), ['many', 'last'])
  assert.deepEqual([view.tasksLeft, view.doneEarlier, view.foundEarlier], [{}, { shop: 1 }, true])
  assert.deepEqual(stand.asked.filter(([name]) => name === 'todo.list').map(([, params]) => [(params as any).project, (params as any).after]), [['shop', undefined], ['shop', 'many']])
  const older = await host(t, listing({ 'todo.list': () => { throw new ApiError('invalid_params', 'unknown operation todo.list') } }))
  const left = await viewOf(await server(t, older.home))
  assert.deepEqual([left.tasks, left.tasksLeft], [[], { shop: 2 }])
  // A Host whose pages never end does not hold the read for ever.
  let page = 0
  const endless = await host(t, listing({ 'todo.list': (() => ({ project: 'shop', items: [], next: `n${++page}` })) as never }))
  const stopped = await viewOf(await server(t, endless.home))
  assert.deepEqual([page, stopped.tasksLeft, stopped.unknown.includes('todo.list shop: it has over 100 pages')], [100, { shop: 2 }, true])
})

const itemOf = (port: number, query: string, headers: OutgoingHttpHeaders = {}, method = 'GET') => ask(port, `/item.json?${query}`, headers, method)

test('the route of a task asks for at most 10 of its Works at a time, the newest first, with their titles', async (t) => {
  const stand = await host(t, listing())
  const port = await server(t, stand.home)
  const shows = () => stand.asked.filter(([name]) => name === 'work.show').map(([, params]) => (params as { work: string }).work)
  await viewOf(port)
  stand.asked.length = 0
  const first = JSON.parse((await itemOf(port, 'project=shop&item=many')).body)
  assert.deepEqual(shows().sort(), Array.from({ length: 10 }, (_, n) => ID(91 + n)))
  assert.deepEqual([first.works.length, first.works[0].id, first.works[0].title, first.works[1].title], [10, ID(100), 'Newest', 'On the second page'])
  stand.asked.length = 0
  const last = JSON.parse((await itemOf(port, 'project=shop&item=many&from=20')).body)
  assert.deepEqual([last.works.map((one: any) => one.id), shows().length], [[ID(80), ID(79), ID(78)], 3])
  // What `status` did not confirm stopped at the read of the view is so in the dialog too.
  const unstopped = await host(t, listing({
    status: () => status((answer) => { answer.host.unconfirmed.items = ['implement-0']; answer.todo.items = [{ project: 'shop', list: { items: [], omitted: 0, omittedNotDone: 0, doneEarlier: 0 } }] }),
    'work.show': (({ work }: { work: string }) => workShow(work, [['implement', 'running', [['running', 'codex/1']]]])) as never,
  }))
  const dialog = JSON.parse((await itemOf(await server(t, unstopped.home), 'project=shop&item=many')).body)
  assert.equal(dialog.works[0].steps[0].attempts[0].status, 'not confirmed stopped')
})

test('the route of a task answers only GET, only the allowed login and only for a listed item', async (t) => {
  const stand = await host(t, listing())
  const port = await server(t, stand.home, { allow: 'a@example.com' })
  const me = { 'Tailscale-User-Login': 'a@example.com' }
  await ask(port, '/view.json', me)
  stand.asked.length = 0
  assert.equal((await itemOf(port, 'project=shop&item=many')).status, 403)
  assert.equal((await itemOf(port, 'project=shop&item=many', { 'Tailscale-User-Login': 'b@example.com' })).status, 403)
  for (const method of ['POST', 'PUT', 'DELETE']) assert.equal((await itemOf(port, 'project=shop&item=many', me, method)).status, 405, method)
  for (const query of ['project=shop&item=none', 'project=other&item=many', 'item=many', `work=${ID(100)}`, `project=shop&item=many&work=${ID(5)}`, 'project=shop&item=many&from=-1', 'project=shop&item=many&from=x']) assert.equal((await itemOf(port, query, me)).status, 404, query)
  assert.deepEqual(stand.asked, [])
  assert.equal((await itemOf(port, 'project=shop&item=many', me)).status, 200)
})

test('a task asked for before any read is read first, and a title is not looked for past the page that names its Work', async (t) => {
  const later: string[] = []
  const stand = await host(t, listing({ 'work.list': (({ after }: { after?: string }) => {
    if (after !== undefined) later.push(after)
    // The second page names every Work asked for, none with a title, and says there are more.
    const works = after === undefined ? [] : Array.from({ length: 10 }, (_, n) => ({ id: ID(100 - n), status: 'succeeded', admittedAt: '2026-01-15T08:00:00.000Z' }))
    return { works, next: ID(1) }
  }) as never }))
  const reply = await itemOf(await server(t, stand.home), 'project=shop&item=many')
  assert.equal(JSON.parse(reply.body).works.length, 10)
  assert.deepEqual(later, [ID(1)])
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
  const both = [itemOf(port, 'project=shop&item=many'), itemOf(port, 'project=shop&item=many')]
  while (asked.length < 10) await new Promise((resolve) => setTimeout(resolve, 5))
  await new Promise((resolve) => setTimeout(resolve, 50))
  release()
  const [one, two] = (await Promise.all(both)).map((reply) => JSON.parse(reply.body))
  assert.deepEqual([asked.length, closed], [10, 1])
  assert.deepEqual(one, two)
  assert.deepEqual([one.works[1].id, one.works[1].failed, one.works[0].id], [ID(99), 'gone', ID(100)])
  // One Work that never answers, and pages that never give a title, leave the others as they are.
  const some = (): Session => ({ ...open(), ask: (name, params) => (name === 'work.list' || (params as { work: string }).work === ID(98) ? new Promise(() => {}) : open().ask(name, params)) })
  let route = open
  const later = await server(t, '', { open: () => route(), readMs: 1_000 })
  await viewOf(later)
  route = some
  const { failed, works } = JSON.parse((await itemOf(later, 'project=shop&item=many')).body)
  assert.equal(failed, undefined)
  assert.deepEqual(works.map((one: any) => one.failed), ['', 'gone', 'it did not answer within the time of a read', ...Array(7).fill('')].map((why) => why || undefined))
  // A route that does not close in time fails the whole.
  route = () => ({ ask: async () => { throw new Error('gone') }, close: async () => { throw new Error('the route did not close') } })
  assert.equal(JSON.parse((await itemOf(later, 'project=shop&item=many')).body).failed, 'the route did not close')
})

test('a todo.list that never answers, or stops on a later page, leaves that Project what status gives, with the reason', { timeout: 300_000 }, async (t) => {
  // The clock and the timers pass together by hand, so each time is exact on a machine of any speed.
  let clock = 0
  const now = t.mock.method(performance, 'now', () => clock)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let closed = false
  const silent = new Promise<never>(() => {})
  /** A Host whose list of "shop" stops at the page `from`; "library" answers at once. */
  const open = (from: number) => (): Session => {
    let pages = 0
    return {
      ask: async (name, params) => {
        // A `status` that took most of the read leaves the lists less than their third of it.
        if (name === 'status' && from === 0) await new Promise((resolve) => setTimeout(resolve, 2_400))
        if (name !== 'todo.list') return perform(standIn({ status: () => status((answer) => {
          const list = { items: [{ id: 'given', title: 'given', when: 'now', state: 'to do', because: 'nothing is linked' }], omitted: 3, omittedNotDone: 3, doneEarlier: 0 }
          answer.todo.items = [{ project: 'shop', list }, { project: 'library', list }]
        }) }), name, params as never)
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
    let done = false
    const reading = read(open(from)(), 3_000).finally(() => (done = true))
    for (; !done; clock += 20, t.mock.timers.tick(20)) await new Promise(setImmediate)
    const view = await reading
    assert.deepEqual(view.tasks.map((one) => [one.project, one.id]), [['shop', 'given'], ['library', 'whole']], `from page ${from}`)
    assert.deepEqual(view.tasksLeft, { shop: 3 })
    const why = from === 0 ? /^todo\.list shop: it was not in within 0\.3 s$/ : /^todo\.list shop: it was not in within 1 s$/
    assert.ok(view.unknown.some((line) => why.test(line)), view.unknown.join())
  }
  now.mock.restore()
  t.mock.timers.reset()
  // Past the time limit no further page is asked for.
  let asked = 0
  const slow = open(9)()
  await read({ ...slow, ask: async (name, params) => {
    if (name !== 'todo.list') return slow.ask(name, params)
    await new Promise((resolve) => setTimeout(resolve, 100))
    return { project: (params as { project: string }).project, items: [], next: `n${asked++}`, doneEarlier: 0 }
  } }, 900)
  const then = asked
  await new Promise((resolve) => setTimeout(resolve, 500))
  // The page that was under way of each of the two lists may still come in.
  assert.ok(asked <= then + 2, `${then}, then ${asked}`)
  // A page that fails after others does not give the pages so far as the whole list.
  const failing = (): Session => {
    const inner = open(9)()
    return { ...inner, ask: async (name, params) => { if (name === 'todo.list' && (params as { after?: string }).after !== undefined) throw new Error('gone'); return inner.ask(name, params) } }
  }
  closed = false
  const view = await read(failing())
  assert.deepEqual(view.tasks.map((one) => one.id), ['given', 'whole'])
  assert.ok(view.unknown.includes('todo.list shop: gone'), view.unknown.join())
})

test('a read that is over asks nothing more over the socket either', async (t) => {
  const stand = await host(t)
  const session = hostSession(stand.home)
  await session.close()
  await assert.rejects(session.ask('status', {}), /the read is over/)
  assert.deepEqual(stand.asked, [])
})

test('a clock set back does not stop reads', async (t) => {
  const stand = await host(t)
  let clock = 1_000_000
  const port = await server(t, stand.home, { now: () => clock })
  await viewOf(port)
  clock -= 600_000
  await readOf(port, '?refresh')
  assert.equal(stand.reads(), 2)
  clock -= 1_000
  await readOf(port)
  assert.equal(stand.reads(), 3, 'a view from a later time than now is old')
})

test('the route of a task says 404 only for a task that is not listed, and else why System was not read', async () => {
  const open = (): Session => ({ ask: async () => { throw new Error('not connected') }, close: async () => {} })
  const ui = createUi({ open })
  await new Promise<void>((resolve) => ui.listen(0, '127.0.0.1', resolve))
  const port = (ui.address() as AddressInfo).port
  const reply = await itemOf(port, 'project=shop&item=many')
  ui.close()
  assert.deepEqual([reply.status, JSON.parse(reply.body)], [200, { failed: 'not connected' }])
})

/** `work.list` in pages of one: a failed Work a page, the third admitted before the period. */
const older = (works: [number, string][]) => (({ after }: { after?: string }) => {
  const from = after === undefined ? 0 : works.findIndex(([n]) => ID(n) === after) + 1
  const [n, admittedAt] = works[from]!
  return { works: [{ id: ID(n), status: 'failed', title: `Work ${n}`, workflow: 'development', admittedAt, reason: 'broke' }], ...(from + 1 < works.length ? { next: ID(n) } : {}) }
}) as never
const PAGED: [number, string][] = [[31, '2026-01-15T08:00:00.000Z'], [32, '2026-01-15T07:00:00.000Z'], [33, '2026-01-13T07:00:00.000Z'], [34, '2026-01-12T07:00:00.000Z']]

test('a read follows work.list until a page ends before the period, and only a Work that failed, runs or is a published change, and is listed, can be asked for', async (t) => {
  const stand = await host(t, { 'work.list': older(PAGED) })
  const port = await server(t, stand.home)
  const view = await viewOf(port)
  assert.deepEqual(stand.asked.filter(([name]) => name === 'work.list').map(([, params]) => (params as { after?: string }).after), [undefined, ID(31), ID(32)])
  // The one of `status` that no page holds is listed by what `status` says.
  assert.deepEqual(view.failures.rows.map((row: any) => row.id), [ID(31), ID(32), ID(4)])
  stand.asked.length = 0
  const ask2 = (query: string) => ask(port, `/failed.json?${query}`)
  for (const query of [`work=${ID(33)}`, `work=${ID(9)}`, '', `work=${ID(31)}&project=shop`, `work=${ID(31)}&from=-1`]) assert.equal((await ask2(query)).status, 404, query)
  assert.deepEqual(stand.asked, [])
  const reply = JSON.parse((await ask2(`work=${ID(32)}`)).body)
  assert.deepEqual([reply.works.map((one: any) => [one.id, one.title, one.steps.length]), (stand.asked as [string, unknown][]).map(([name]) => name)], [[[ID(32), 'Work 32', 1]], ['work.show']])
  // Also one that runs or is a published change, and of those that ended well no other.
  const done = (n: number, workflow: string) => ({ id: ID(n), title: `Work ${n}`, workflow, status: 'succeeded', endedAt: '2026-01-15T08:00:00.000Z', pullRequest: `https://github.com/example/shop/pull/${n}` })
  const tasks = await server(t, (await host(t, { status: () => status((answer) => { answer.ended.latest.items.push(done(41, 'development'), done(42, 'review')) }) })).home)
  const { running } = await viewOf(tasks)
  assert.deepEqual(await Promise.all([running[0].id, ID(41), ID(42)].map(async (id) => (await ask(tasks, `/failed.json?work=${id}`)).status)), [200, 200, 404])
  // Pages with no end, or a page with no Work, do not hold the read.
  let page = 0
  const endless = await host(t, { 'work.list': (() => ({ works: [{ id: ID(++page), status: 'succeeded', admittedAt: '2026-01-15T08:00:00.000Z' }], next: ID(page) })) as never })
  await viewOf(await server(t, endless.home))
  assert.equal(page, 30)
})

test('a Host whose further pages of work.list never answer, or fail, still gives the view and says how many failed Works are not listed', { timeout: 300_000 }, async () => {
  await Promise.all([() => new Promise<never>(() => {}), async () => { throw new Error('gone') }].map(async (further) => {
    const open = (): Session => ({
      ask: async (name, params) => {
        if (name === 'work.list' && (params as { after?: string }).after !== undefined) return further()
        // Slow, and beside the pages: after them it would not be in within the read.
        if (name === 'work.show') await sleep(3_300)
        return perform(standIn({ 'work.list': older(PAGED), status: () => status((answer) => { answer.ended.submitted.failed = 5; answer.ended.schedules.failed = 0 }) }), name, params as never)
      },
      close: async () => {},
    })
    const view = await read(open(), 4_500)
    assert.deepEqual([view.failures.rows.map((row) => row.id), view.failures.left.failed, view.tasks.length, view.running[0]!.step], [[ID(31), ID(4)], 3, 1, 'implement'])
    assert.ok(view.unknown.some((line) => /^work\.list, further pages: (they were not in within 1\.5 s|gone)$/.test(line)), view.unknown.join())
  }))
})

test('an operation the Host lacks is told apart from a failure, over MCP and over the socket', { timeout: 300_000 }, async (t) => {
  const lacks = (name: string) => () => { throw new ApiError('unknown_operation', `unknown operation ${name}`) }
  const stand = await host(t, { 'research.list': lacks('research.list'), 'todo.list': lacks('todo.list') })
  const socket = await read(hostSession(stand.home))
  assert.deepEqual([socket.missing, socket.unknown.filter((line) => /research|todo/.test(line))], [['research.list', 'todo.list'], []])
  // The real MCP server, told to call tools it does not have: its answer then names them as they were asked.
  const whole = await host(t)
  const mcp = (home: string, command: string) => commandSession(['/bin/sh', '-c', command.replace('MCP', `SYSTEM_HOME='${home}' '${process.execPath}' '${MCP}' --read-only`)])
  const without = await read(mcp(whole.home, `sed -u 's/"research_list"/"x_research_list"/;s/"todo_list"/"x_todo_list"/' | MCP | sed -u 's/x_research_list/research_list/g;s/x_todo_list/todo_list/g'`))
  assert.deepEqual([without.missing, without.unknown.filter((line) => /research|todo/.test(line))], [['research.list', 'todo.list'], []])
  // A newer MCP server before an older Host passes on what the Host says.
  const behind = await read(mcp(stand.home, 'MCP'))
  assert.deepEqual(behind.missing, ['research.list', 'todo.list'])
  // Words alone are not it: not of another tool, and not of the Host.
  const another = await read(mcp(whole.home, `sed -u 's/"research_list"/"x_research_list"/' | MCP`))
  assert.deepEqual([another.missing, another.unknown.includes('research.list: Tool x_research_list not found')], [[], true])
  const words = await host(t, { 'research.list': () => { throw new ApiError('internal', 'Tool research_list not found') }, 'todo.list': () => { throw new ApiError('refused', 'unknown operation todo.list; no') } })
  for (const session of [hostSession(words.home), mcp(words.home, 'MCP')]) {
    const view = await read(session)
    assert.deepEqual([view.missing, view.unknown.filter((line) => /research|todo/.test(line)).length], [[], 2])
  }
})

test('a pull request that a running Work published or repairs is known to be in work, though the Work is of no task and no list tells its change, also where another operation never answers', async () => {
  const url = 'https://example.com/shop/pull/41'
  const published = { publication: { attempts: [], number: 41, url } }
  const running = (work: string) => workShow(work, [['implement', 'running', [['running', 'claude-code/1']]]])
  const change = { ...workShow(ID(7), []), status: 'succeeded', ...published }
  const busy = async (show: (work: string) => object, hangs?: string) => {
    const view = await read({
      ask: async (name, params) => (name === hangs ? new Promise<never>(() => {}) : perform(standIn({ 'work.show': (({ work }: { work: string }) => show(work)) as never }), name, params as never)),
      close: async () => {},
    }, 1_500)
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

test('an answer whose text does not end in the time of a read is given up, and its route to the Host is closed', async () => {
  let parts = 0
  let closed = false
  const session: Session = {
    ask: async (name) => {
      await sleep(5)
      if (closed) throw new Error('the read is over')
      return name === 'research.show' ? { result: 'text' } : { text: 'x', next: ++parts } as never
    },
    close: async () => void (closed = true),
  }
  await assert.rejects(readAnswer(session, ID(5), 50), { message: 'the read took over 0.05 s' })
  assert.equal(closed, true)
})

test('the route of an answer reads its whole text in parts, only for a listed one, and says why it could not', async (t) => {
  const listed = researchList().results[0]!
  const show = (change: object) => (() => {
    const { findings: _findings, citations: _citations, ...fields } = listed
    return { ...fields, question: {}, findings: [], citations: [], task: 'task', result: 'text', ...change }
  }) as never
  const parts = ['# One\n', 'two é']
  let refuse = false
  const stand = await host(t, {
    'research.show': show({}),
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
  assert.deepEqual(stand.asked.filter(([name]) => /^(research\.show|artifact)/.test(name)), [])
  stand.asked.length = 0
  assert.equal((await answer(`work=${listed.work}`, {})).status, 403)
  for (const query of [`work=${ID(9)}`, '', `work=${listed.work}&from=1`]) assert.equal((await answer(query)).status, 404, query)
  assert.deepEqual(stand.asked, [])
  assert.equal((await answer(`work=${listed.work}`)).body, JSON.stringify({ text: '# One\ntwo é' }))
  assert.deepEqual((stand.asked as [string, unknown][]).map(([name, params]) => [name, (params as { offset?: number }).offset]), [['research.show', undefined], ['artifact.read', 0], ['artifact.read', 6]])
  refuse = true
  assert.deepEqual(JSON.parse((await answer(`work=${listed.work}`)).body), { failed: 'the text was removed' })
  // One that failed has no text, but a reason; and a Host may lack the operation.
  for (const [change, says] of [
    [show({ status: 'failed', result: undefined, reason: 'no Worker' }), { reason: 'no Worker' }],
    [() => { throw new ApiError('unknown_operation', 'unknown operation research.show') }, { failed: 'unknown operation research.show', missing: true }],
  ] as const) {
    const other = await server(t, (await host(t, { 'research.show': change as never })).home)
    assert.deepEqual(JSON.parse((await ask(other, `/answer.json?work=${listed.work}`)).body), says)
  }
})
