/** The dashboard on a Unix socket: where it listens, who may write, and what a write does to the names file. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { request as httpRequest, type OutgoingHttpHeaders } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { test, type TestContext } from 'node:test'
import { perform, type Handlers } from '@system/api'
import { serve, socketPath } from '@system/api/socket'
import { hostStatus, researchList, status, workerList, workList, workShow } from './support/answers.ts'

const UI = join(import.meta.dirname, '..', 'bin', 'ui.ts')

/** A temporary directory that only its owner can enter. */
function closed(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'system-ui-s-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

/** A stand-in Host of a temporary home; `reads` counts the reads of System that reach it. */
async function host(t: TestContext, workers = workerList()) {
  const home = closed(t)
  let reads = 0
  const handlers = {
    status: () => (reads++, status()),
    'host.status': () => hostStatus(),
    'worker.list': () => workers,
    'research.list': () => researchList(),
    'work.list': () => workList(),
    'work.show': ({ work }: { work: string }) => workShow(work, []),
  } as unknown as Handlers
  const served = await serve(socketPath(home), (name, params) => perform(handlers, name, params))
  t.after(() => served.close())
  return { home, reads: () => reads }
}

interface Reply { status: number; type: string; body: string }
/** One request over the socket of a page. */
const over = (path: string, url: string, headers: OutgoingHttpHeaders = {}, method = 'GET', body?: string) =>
  new Promise<Reply>((resolve, reject) => {
    httpRequest({ socketPath: path, path: url, method, headers, agent: false }, (answer) => {
      let text = ''
      answer.setEncoding('utf8').on('data', (chunk) => (text += chunk)).on('end', () => resolve({ status: answer.statusCode!, type: answer.headers['content-type']!, body: text }))
    }).on('error', reject).end(body)
  })

/** The command, started with `args`; it runs when its line is printed. */
async function command(t: TestContext, home: string, args: string[], env: Record<string, string> = {}) {
  const child = spawn(process.execPath, [UI, ...args], { env: { PATH: process.env.PATH, SYSTEM_HOME: home, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
  t.after(() => void child.kill())
  let errors = ''
  child.stderr.on('data', (chunk) => (errors += chunk))
  const line = await new Promise<string>((resolve, reject) => {
    createInterface({ input: child.stdout }).once('line', resolve)
    child.once('close', (code) => reject(new Error(`ui ended with ${code}: ${errors}`)))
  })
  return { line, kill: async () => { child.kill('SIGKILL'); await exited } }
}
const LOGIN = 'a@example.com'
const onSocket = (t: TestContext, home: string, path: string, args: string[] = ['--allow', LOGIN]) => command(t, home, ['--socket', path, ...args])
/** The status of the page as the allowed login asks for it. */
const asked = async (path: string) => (await over(path, '/', { Host: 'localhost', 'Tailscale-User-Login': LOGIN })).status

test('--socket serves in a directory of the user that is closed to others, and nowhere else', { timeout: 300_000 }, async (t) => {
  const { home } = await host(t)
  const dir = closed(t)
  const path = join(dir, 'ui.sock')
  // Each start that is refused stands alone, so they run side by side; each open directory is its own.
  const open = [0o755, 0o710, 0o701].map(async (mode) => {
    const own = closed(t)
    chmodSync(own, mode)
    await assert.rejects(onSocket(t, home, join(own, 'ui.sock')), /ui ended with 1: ui: the directory .* is open to other users/, mode.toString(8))
    assert.equal(existsSync(join(own, 'ui.sock')), false)
  })
  await Promise.all([
    ...open,
    // The root directory is another user's.
    assert.rejects(onSocket(t, home, '/system-ui.sock'), /ui ended with 1: ui: the directory \/ belongs to another user/),
    assert.rejects(onSocket(t, home, join(dir, 'none', 'ui.sock')), /ui ended with 1: ui: there is no directory/),
    // A socket address holds about 100 bytes, and a longer one would be cut to another path.
    assert.rejects(onSocket(t, home, join(dir, 'x'.repeat(120))), /ui ended with 1: ui: .* is too long for a Unix socket/),
    assert.rejects(onSocket(t, home, path, ['--allow', LOGIN, '--port', '0']), /ui ended with 2: ui: give --socket or --port, not both/),
    assert.rejects(onSocket(t, home, ''), /ui ended with 2: ui: --socket needs a path/),
  ])

  const page = await onSocket(t, home, path)
  assert.equal(page.line, `ui: unix:${path}`)
  assert.equal(statSync(path).mode & 0o777, 0o600)
  assert.equal(await asked(path), 200)
})

test('--socket needs --allow, and over a socket a request without a login header is refused', { timeout: 300_000 }, async (t) => {
  const { home } = await host(t)
  const path = join(closed(t), 'ui.sock')
  await assert.rejects(onSocket(t, home, path, []), /ui ended with 2: ui: --socket needs --allow: .*no login/)
  assert.equal(existsSync(path), false)

  await onSocket(t, home, path)
  // What `tailscale serve` sends for a tagged device or a visitor of Funnel: `Host: localhost` and no login.
  for (const url of ['/', '/view.json']) assert.equal((await over(path, url, { Host: 'localhost', 'X-Forwarded-Host': PAGE })).status, 403, url)
  // The name in `Host` is checked on a port alone: a socket has no address that a website's name could resolve to.
  assert.equal((await over(path, '/', { Host: 'machine.example.com', 'Tailscale-User-Login': LOGIN })).status, 200)
})

test('--socket replaces the socket of a page that ended, and leaves a live page and any other file alone', { timeout: 300_000 }, async (t) => {
  const { home } = await host(t)
  const dir = closed(t)
  const path = join(dir, 'ui.sock')
  const first = await onSocket(t, home, path)
  await assert.rejects(onSocket(t, home, path), /ui ended with 1: ui: a page already listens on/)
  assert.equal(await asked(path), 200)

  await first.kill()
  assert.equal(lstatSync(path).isSocket(), true, 'the ended page left its socket')
  await onSocket(t, home, path)
  assert.equal(await asked(path), 200)

  const file = join(dir, 'notes')
  writeFileSync(file, 'keep')
  mkdirSync(join(dir, 'folder'))
  symlinkSync(join(dir, 'nowhere'), join(dir, 'link'))
  for (const name of ['notes', 'folder', 'link']) await assert.rejects(onSocket(t, home, join(dir, name)), /exists and is not a socket/, name)
  assert.equal(readFileSync(file, 'utf8'), 'keep')
  assert.equal(lstatSync(join(dir, 'link')).isSymbolicLink(), true)
})

const PAGE = 'machine.example.ts.net'
// Over a socket `tailscale serve` sends `Host: localhost`, and the name that was asked for in `X-Forwarded-Host`.
const READER = { 'Tailscale-User-Login': LOGIN, Host: 'localhost', 'X-Forwarded-Host': PAGE }
const WRITER = { ...READER, Origin: `https://${PAGE}`, 'content-type': 'application/json' }
const NAMES = {
  'claude-code/1': { label: 'Night work', email: 'night@example.com', resets: [{ name: 'Full reset', until: '2026-12-25T14:59:00+07:00' }] },
  'codex/1': { label: ' Spare ', email: 'day@example.com' },
  'some-branch': { resets: [{}] },
}

/** A page on a socket that may write, with its names file; `write` sends one write, `token` is what this start gives. */
async function writable(t: TestContext, { absent = false, workers = workerList() } = {}) {
  const stand = await host(t, workers)
  const dir = closed(t)
  const path = join(dir, 'ui.sock')
  const names = join(dir, 'names.json')
  if (!absent) writeFileSync(names, JSON.stringify(NAMES), { mode: 0o644 })
  await onSocket(t, stand.home, path, ['--allow', LOGIN, '--names', names])
  const view = async () => JSON.parse((await over(path, '/view.json', READER)).body)
  const token: string = (await view()).write
  const write = async (body: object, headers: OutgoingHttpHeaders = WRITER) => {
    const reply = await over(path, '/label', headers, 'POST', JSON.stringify(body))
    return { status: reply.status, ...(reply.type.startsWith('application/json') ? JSON.parse(reply.body) : {}) as { label?: string; refused?: string } }
  }
  return { ...stand, dir, path, names, view, token, write, file: () => readFileSync(names, 'utf8') }
}

test('a label is written only with the allowed login, the Origin of the page and the token of this start', { timeout: 300_000 }, async (t) => {
  const page = await writable(t)
  const before = page.file()
  const earlier = (await writable(t)).token
  assert.match(page.token, /^[0-9a-f]{64}$/)
  assert.notEqual(page.token, earlier)

  const body = { token: page.token, ref: 'codex/1', label: 'New' }
  const without = (name: keyof typeof WRITER) => Object.fromEntries(Object.entries(WRITER).filter(([key]) => key !== name))
  const refused: [string, object, OutgoingHttpHeaders][] = [
    ['no login', body, without('Tailscale-User-Login')],
    ['another login', body, { ...WRITER, 'Tailscale-User-Login': 'b@example.com' }],
    ['no Origin', body, without('Origin')],
    ['the Origin of another site', body, { ...WRITER, Origin: 'https://example.com' }],
    ['an Origin without TLS', body, { ...WRITER, Origin: `http://${PAGE}` }],
    ['the Origin of the Host header', body, { ...WRITER, Origin: 'https://localhost' }],
    ['no X-Forwarded-Host', body, { ...without('X-Forwarded-Host'), Origin: 'https://localhost' }],
    ['no X-Forwarded-Host and an Origin that names nothing', body, { ...without('X-Forwarded-Host'), Origin: 'https://undefined' }],
    ['the Origin null', body, { ...WRITER, Origin: 'null' }],
    ['no token', { ref: 'codex/1', label: 'New' }, WRITER],
    ['a wrong token', { ...body, token: 'f'.repeat(64) }, WRITER],
    ['the token of another start', { ...body, token: earlier }, WRITER],
    ['the type that a form of another site can send', body, { ...WRITER, 'content-type': 'text/plain' }],
    ['no type', body, without('content-type')],
    ['a body that is too long', { ...body, more: 'x'.repeat(5000) }, WRITER],
  ]
  for (const [what, sent, headers] of refused) {
    const { status } = await page.write(sent, headers)
    assert.ok(status >= 400 && status < 500, `${what}: ${status}`)
    assert.equal(page.file(), before, what)
  }
  for (const [broken, status] of [['null', 403], ['{', 400]] as const) assert.equal((await over(page.path, '/label', WRITER, 'POST', broken)).status, status, broken)
  assert.equal((await over(page.path, '/label', WRITER, 'PUT', JSON.stringify(body))).status, 405)
  assert.equal(page.file(), before)
  // With every part it is written, and the view is another one to a page that holds it.
  const { tag } = await page.view()
  assert.deepEqual(await page.write(body), { status: 200, label: 'New' })
  assert.notEqual((await page.view()).tag, tag)
})

test('on Linux a port with --allow saves a label by the rules of the socket', { skip: process.platform !== 'linux' && 'the guard of a port is Linux\'s', timeout: 300_000 }, async (t) => {
  const { home } = await host(t)
  const names = join(closed(t), 'names.json')
  writeFileSync(names, JSON.stringify(NAMES))
  const before = readFileSync(names, 'utf8')
  // The login comes in the environment here, as the row of the Profile gives it.
  const { line } = await command(t, home, ['--port', '0', '--names', names], { SYSTEM_UI_ALLOW: LOGIN })
  const at = `http://127.0.0.1:${/:(\d+)\/$/.exec(line)![1]}`
  // `fetch` sends a Host of its own, `127.0.0.1`.
  const { write: token } = await (await fetch(`${at}/view.json`, { headers: READER })).json() as { write: string }
  assert.match(token, /^[0-9a-f]{64}$/)
  const write = async (sent: object, headers: Record<string, string>) => (await fetch(`${at}/label`, { method: 'POST', headers, body: JSON.stringify(sent) })).status

  const good = { token, ref: 'codex/1', label: 'New' }
  const without = (name: keyof typeof WRITER) => Object.fromEntries(Object.entries(WRITER).filter(([key]) => key !== name))
  const refused: [string, object, Record<string, string>][] = [
    ['no login', good, without('Tailscale-User-Login')],
    ['another login', good, { ...WRITER, 'Tailscale-User-Login': 'b@example.com' }],
    ['no Origin', good, without('Origin')],
    ['the Origin of the port itself', good, { ...WRITER, Origin: at }],
    ['no token', { ref: 'codex/1', label: 'New' }, WRITER],
    ['a wrong token', { ...good, token: 'f'.repeat(64) }, WRITER],
  ]
  for (const [what, sent, headers] of refused) {
    assert.equal(await write(sent, headers), 403, what)
    assert.equal(readFileSync(names, 'utf8'), before, what)
  }
  assert.equal(await write(good, WRITER), 200)
  assert.equal(JSON.parse(readFileSync(names, 'utf8'))['codex/1'].label, 'New')
})

test('without --allow, --names and a socket or a port of Linux no request writes, and the view gives no token', { timeout: 300_000 }, async (t) => {
  const { home } = await host(t)
  const dir = closed(t)
  const names = join(dir, 'names.json')
  writeFileSync(names, JSON.stringify(NAMES))
  const before = readFileSync(names, 'utf8')
  const body = JSON.stringify({ ref: 'codex/1', label: 'New' })

  if (process.platform !== 'linux') {
    const { line } = await command(t, home, ['--port', '0', '--allow', LOGIN, '--names', names])
    const at = `http://127.0.0.1:${/:(\d+)\/$/.exec(line)![1]}`
    assert.equal((await (await fetch(`${at}/view.json`, { headers: READER })).json() as { write?: string }).write, undefined)
    assert.equal((await fetch(`${at}/label`, { method: 'POST', headers: WRITER, body })).status, 405)
  }

  const path = join(dir, 'ui.sock')
  await onSocket(t, home, path)
  const view = await over(path, '/view.json', READER)
  assert.equal(view.status, 200)
  assert.equal(JSON.parse(view.body).write, undefined, 'without --names')
  assert.equal((await over(path, '/label', WRITER, 'POST', body)).status, 405, 'without --names')

  const open = await command(t, home, ['--port', '0', '--names', names])
  const at = `http://127.0.0.1:${/:(\d+)\/$/.exec(open.line)![1]}`
  assert.equal((await (await fetch(`${at}/view.json`)).json() as { write?: string }).write, undefined, 'without --allow')
  assert.equal((await fetch(`${at}/label`, { method: 'POST', headers: { Origin: at, 'content-type': 'application/json' }, body })).status, 405, 'without --allow')
  assert.equal(readFileSync(names, 'utf8'), before)
})

test('saving a label changes that one label, keeps all else and a later edit by hand, and leaves the file at mode 0600', { timeout: 300_000 }, async (t) => {
  const page = await writable(t)
  const reads = page.reads()
  const before = statSync(page.names).ino
  assert.deepEqual(await page.write({ token: page.token, ref: 'claude-code/1', label: ' Day work ' }), { status: 200, label: 'Day work' })
  assert.deepEqual(JSON.parse(page.file()), { ...NAMES, 'claude-code/1': { ...NAMES['claude-code/1'], label: 'Day work' } })
  assert.equal(statSync(page.names).mode & 0o777, 0o600)
  // Another file took its place in one step: it was not written over, where a stop halfway would cut it.
  assert.notEqual(statSync(page.names).ino, before)
  // The page has it with no read of System.
  assert.deepEqual((await page.view()).labels, { 'claude-code/1': 'Day work', 'codex/1': 'Spare' })
  assert.equal(page.reads(), reads)

  const edited = JSON.parse(page.file())
  edited['codex/1'].email = 'hand@example.com'
  edited['gemini-website/2'] = { email: 'web@example.com' }
  writeFileSync(page.names, JSON.stringify(edited))
  assert.equal((await page.write({ token: page.token, ref: 'gemini-website/2', label: 'Web' })).status, 200)
  // An empty label removes one.
  assert.deepEqual(await page.write({ token: page.token, ref: 'claude-code/1', label: '' }), { status: 200 })
  const { label: _, ...rest } = edited['claude-code/1']
  assert.deepEqual(JSON.parse(page.file()), { ...edited, 'claude-code/1': rest, 'gemini-website/2': { email: 'web@example.com', label: 'Web' } })
  assert.deepEqual((await page.view()).labels, { 'codex/1': 'Spare', 'gemini-website/2': 'Web' })
  assert.deepEqual(readdirSync(page.dir).sort(), ['names.json', 'ui.sock'])
})

test('a names file that is not there is made by the first label, and one that is a link stays one', { timeout: 300_000 }, async (t) => {
  const page = await writable(t, { absent: true })
  const save = (label: string) => page.write({ token: page.token, ref: 'codex/1', label })
  assert.equal((await page.view()).namesFailed, 'there is no such file')
  // An empty label of an Account without an entry makes nothing.
  assert.equal((await save('')).status, 200)
  assert.equal(existsSync(page.names), false)
  assert.equal((await save('Spare')).status, 200)
  assert.deepEqual(JSON.parse(page.file()), { 'codex/1': { label: 'Spare' } })
  assert.equal(statSync(page.names).mode & 0o777, 0o600)
  assert.equal((await page.view()).namesFailed, undefined)

  const target = join(page.dir, 'kept.json')
  writeFileSync(target, '{}')
  rmSync(page.names)
  symlinkSync(target, page.names)
  assert.equal((await save('Again')).status, 200)
  assert.equal(lstatSync(page.names).isSymbolicLink(), true)
  assert.deepEqual(JSON.parse(readFileSync(target, 'utf8')), { 'codex/1': { label: 'Again' } })

  rmSync(target)
  assert.deepEqual(await save('Lost'), { status: 422, refused: 'the file cannot be written (ENOENT)' })
  assert.equal(lstatSync(page.names).isSymbolicLink(), true)
})

test('a label that breaks a rule of the file, a ref that is no Account and a refused file are refused with a reason', { timeout: 300_000 }, async (t) => {
  const page = await writable(t)
  const before = page.file()
  const cases: [string, string, string][] = [
    ['claude-code/1', 'x'.repeat(41), 'label is over 40 characters'],
    ['claude-code/1', '   ', 'label shows nothing'],
    ['claude-code/1', 'codex/1', 'label has the form of the ref of another Account'],
    ['claude-code/1', 'Spare', 'label is also that of another entry'],
    ['codex/9', 'New', 'that is no Account of System'],
    ['citations/note', 'New', 'that is no Account of System'],
    ['some-branch', 'New', 'that is no Account of System'],
    ['__proto__', 'New', 'that is no Account of System'],
  ]
  for (const [ref, label, refused] of cases) {
    assert.deepEqual(await page.write({ token: page.token, ref, label }), { status: 422, refused }, `${ref} ${label}`)
    assert.equal(page.file(), before, `${ref} ${label}`)
  }
  assert.equal((await page.write({ token: page.token, ref: 'codex/1', label: 7 })).status, 400)
  const broken = '{"codex/1": {"email": secret@example.com}}'
  writeFileSync(page.names, broken)
  assert.deepEqual(await page.write({ token: page.token, ref: 'codex/1', label: 'New' }), { status: 422, refused: 'the names file is refused: it is not JSON' })
  assert.equal(page.file(), broken)
})

test('a refused names file that is repaired by hand shows its labels with its emails and resets, and the line goes', { timeout: 300_000 }, async (t) => {
  const page = await writable(t, { absent: true })
  writeFileSync(page.names, '{')
  // The view is read while the file is refused.
  await page.write({ token: page.token, ref: 'codex/1', label: 'x' })
  const refused = JSON.parse((await over(page.path, '/view.json?refresh', READER)).body)
  assert.equal(refused.namesFailed, 'there is no such file')
  writeFileSync(page.names, JSON.stringify(NAMES))
  const repaired = await page.view()
  assert.deepEqual(repaired.labels, { 'claude-code/1': 'Night work', 'codex/1': 'Spare' })
  assert.equal(repaired.namesFailed, undefined)
  assert.deepEqual(repaired.accounts.slice(0, 2).map(({ ref, email, resets }: any) => [ref, email, resets]), [
    ['claude-code/1', 'night@example.com', [{ name: 'Full reset', until: '2026-12-25T07:59:00.000Z' }]],
    ['codex/1', 'day@example.com', undefined],
  ])
})

test('after a label was saved, an Account keeps the free resets of its reading beside those of the names file', { timeout: 300_000 }, async (t) => {
  const workers = workerList()
  const resets = { available: 0, known: [] }
  workers.workers[0]!.quota!.resets = resets
  const page = await writable(t, { workers })
  await page.write({ token: page.token, ref: 'claude-code/1', label: 'New' })
  const { accounts, labels } = await page.view()
  assert.equal(labels['claude-code/1'], 'New')
  assert.deepEqual(accounts[0].freeResets, resets)
})
