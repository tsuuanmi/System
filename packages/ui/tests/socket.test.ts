/**
 * The dashboard on a Unix socket: where it listens, who may write, and what a write does to the names file. `page` and
 * `writable` are its server in this process; `command` runs the program, for its options, its end and what it leaves behind.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, request as httpRequest, type OutgoingHttpHeaders } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { test, type TestContext } from 'node:test'
import { perform, type Handlers } from '@system/api'
import { serve, socketPath } from '@system/api/socket'
import { listenOn } from '../src/listen.ts'
import { hostSession } from '../src/read.ts'
import { createUi, type Options } from '../src/server.ts'
import { hostStatus, researchList, status, workerList, workList, workShow } from './support/answers.ts'

const UI = join(import.meta.dirname, '..', 'bin', 'ui.ts')
const CACHE: Record<string, string> = process.env.NODE_COMPILE_CACHE ? { NODE_COMPILE_CACHE: process.env.NODE_COMPILE_CACHE } : {}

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

interface Reply {
  status: number
  type: string
  body: string
}
/** One request over the socket of a page. */
const over = (path: string, url: string, headers: OutgoingHttpHeaders = {}, method = 'GET', body?: string) =>
  new Promise<Reply>((resolve, reject) => {
    httpRequest({ socketPath: path, path: url, method, headers, agent: false }, (answer) => {
      let text = ''
      answer
        .setEncoding('utf8')
        .on('data', (chunk) => (text += chunk))
        .on('end', () => resolve({ status: answer.statusCode!, type: answer.headers['content-type']!, body: text }))
    })
      .on('error', reject)
      .end(body)
  })

/** The program, started with `args`; it runs when its line is printed. */
async function command(t: TestContext, home: string, args: string[], env: Record<string, string> = {}) {
  const child = spawn(process.execPath, [UI, ...args], {
    env: { PATH: process.env.PATH, SYSTEM_HOME: home, ...CACHE, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
  t.after(() => void child.kill())
  let errors = ''
  child.stderr.on('data', (chunk) => (errors += chunk))
  const line = await new Promise<string>((resolve, reject) => {
    createInterface({ input: child.stdout }).once('line', resolve)
    child.once('close', (code) => reject(new Error(`ui ended with ${code}: ${errors}`)))
  })
  return {
    line,
    errors: () => errors,
    kill: async () => {
      child.kill('SIGKILL')
      await exited
    },
  }
}
const LOGIN = 'a@example.com'
const PAGE = 'machine.example.ts.net'
// Over a socket `tailscale serve` sends `Host: localhost`, and the name that was asked for in `X-Forwarded-Host`.
const READER = { 'Tailscale-User-Login': LOGIN, Host: 'localhost', 'X-Forwarded-Host': PAGE }
const WRITER = { ...READER, Origin: `https://${PAGE}`, 'content-type': 'application/json' }
const without = (name: keyof typeof WRITER) => Object.fromEntries(Object.entries(WRITER).filter(([key]) => key !== name))
const NAMES = {
  'claude-code/1': { label: 'Night work', email: 'night@example.com', resets: [{ name: 'Full reset', until: '2026-12-25T14:59:00+07:00' }] },
  'codex/1': { label: ' Spare ', email: 'day@example.com' },
  'some-branch': { resets: [{}] },
}

/** The address of a page on a port of this process. */
async function page(t: TestContext, home: string, options: Partial<Options>): Promise<string> {
  const server = createUi({ open: () => hostSession(home), ...options })
  t.after(() => void server.close())
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

/** What a page on the socket `path` with the names file `names` gives and takes; `token` is what this start gives. */
async function writer(path: string, names: string) {
  const view = async (query = '') => JSON.parse((await over(path, `/view.json${query}`, READER)).body)
  const token: string = (await view()).write
  const write = async (body: object, headers: OutgoingHttpHeaders = WRITER) => {
    const reply = await over(path, '/label', headers, 'POST', JSON.stringify(body))
    return { status: reply.status, ...((reply.type.startsWith('application/json') ? JSON.parse(reply.body) : {}) as { label?: string; refused?: string }) }
  }
  return {
    path,
    names,
    dir: dirname(names),
    view,
    token,
    write,
    save: (ref: string, label: unknown) => write({ token, ref, label }),
    file: () => readFileSync(names, 'utf8'),
  }
}

/** A page in this process that may write, with its names file. */
async function writable(t: TestContext, { absent = false, workers = workerList() } = {}) {
  const { home, reads } = await host(t, workers)
  const names = join(closed(t), 'names.json')
  if (!absent) writeFileSync(names, JSON.stringify(NAMES), { mode: 0o644 })
  const server = createUi({ open: () => hostSession(home), allow: LOGIN, names })
  t.after(() => void server.close())
  const path = join(closed(t), 'ui.sock')
  await listenOn(server, path)
  return { reads, ...(await writer(path, names)) }
}

test('a page listens in a directory of the user that is closed to others, and nowhere else, and leaves any other file alone', {
  timeout: 300_000,
}, async (t) => {
  const dir = closed(t)
  const open = [0o755, 0o710, 0o701].map((mode): [string, RegExp] => {
    const own = closed(t)
    chmodSync(own, mode)
    return [join(own, 'ui.sock'), /^the directory .* is open to other users/]
  })
  writeFileSync(join(dir, 'notes'), 'keep')
  mkdirSync(join(dir, 'folder'))
  symlinkSync(join(dir, 'nowhere'), join(dir, 'link'))
  const refused: [string, RegExp][] = [
    ...open,
    // The root directory is another user's.
    ['/system-ui.sock', /^the directory \/ belongs to another user/],
    [join(dir, 'none', 'ui.sock'), /^there is no directory/],
    // A socket address holds about 100 bytes, and a longer one would be cut to another path.
    [join(dir, 'x'.repeat(120)), /is too long for a Unix socket/],
    ...['notes', 'folder', 'link'].map((name): [string, RegExp] => [join(dir, name), /exists and is not a socket/]),
  ]
  for (const [path, message] of refused) {
    const server = createServer()
    t.after(() => void server.close())
    await assert.rejects(listenOn(server, path), { message }, path)
  }
  for (const [path] of open) assert.equal(existsSync(path), false, path)
  assert.equal(readFileSync(join(dir, 'notes'), 'utf8'), 'keep')
  assert.equal(lstatSync(join(dir, 'link')).isSymbolicLink(), true, 'the link at the path')
})

test('the program refuses --socket with --port, without a path and without --allow', { timeout: 300_000 }, async (t) => {
  const path = join(closed(t), 'ui.sock')
  await Promise.all(
    (
      [
        [['--socket', path, '--allow', LOGIN, '--port', '0'], /ui ended with 2: ui: give --socket or --port, not both/],
        [['--socket', '', '--allow', LOGIN], /ui ended with 2: ui: --socket needs a path/],
        [['--socket', path], /ui ended with 2: ui: --socket needs --allow: .*no login/],
      ] as const
    ).map(([args, message]) => assert.rejects(command(t, closed(t), [...args]), message)),
  )
  assert.equal(existsSync(path), false)
})

test('--socket answers the allowed login alone, leaves a live page alone and replaces the socket of one that ended, and writes only with --names', {
  timeout: 300_000,
}, async (t) => {
  const { home } = await host(t)
  const path = join(closed(t), 'ui.sock')
  const names = join(closed(t), 'names.json')
  writeFileSync(names, JSON.stringify(NAMES))
  const args = ['--socket', path, '--allow', LOGIN]
  const first = await command(t, home, args)
  assert.equal(first.line, `ui: unix:${path}`)
  assert.equal(statSync(path).mode & 0o777, 0o600, 'the mode of the socket')
  // What `tailscale serve` sends for a tagged device or a visitor of Funnel: `Host: localhost` and no login.
  for (const url of ['/', '/view.json']) assert.equal((await over(path, url, { Host: 'localhost', 'X-Forwarded-Host': PAGE })).status, 403, url)
  // The name in `Host` is checked on a port alone: a socket has no address that a website's name could resolve to.
  assert.equal((await over(path, '/', { Host: 'machine.example.com', 'Tailscale-User-Login': LOGIN })).status, 200, 'another Host')
  const reader = await writer(path, names)
  assert.equal(reader.token, undefined, 'the token without --names')
  assert.equal((await reader.save('codex/1', 'New')).status, 405, 'a write without --names')

  await assert.rejects(command(t, home, args), /ui ended with 1: ui: a page already listens on/)
  assert.equal((await over(path, '/', READER)).status, 200, 'the live page after the refusal')
  await first.kill()
  assert.equal(lstatSync(path).isSocket(), true, 'the ended page left its socket')
  await command(t, home, [...args, '--names', names])
  assert.equal((await over(path, '/', READER)).status, 200, 'the page that took its place')
  const second = await writer(path, names)
  assert.deepEqual(await second.save('codex/1', 'New'), { status: 200, label: 'New' })
  assert.equal(JSON.parse(second.file())['codex/1'].label, 'New')
})

/** The writes that a page with this token refuses, each with its status; `origin` is what the page has by its own address. */
const refusals = (token: string, origin: string): [string, number, object, Record<string, string>][] => {
  const body = { token, ref: 'codex/1', label: 'New' }
  return [
    ['no login', 403, body, without('Tailscale-User-Login')],
    ['another login', 403, body, { ...WRITER, 'Tailscale-User-Login': 'b@example.com' }],
    ['no Origin', 403, body, without('Origin')],
    ['the Origin of another site', 403, body, { ...WRITER, Origin: 'https://example.com' }],
    ['an Origin without TLS', 403, body, { ...WRITER, Origin: `http://${PAGE}` }],
    ['the Origin of the address itself', 403, body, { ...WRITER, Origin: origin }],
    ['no X-Forwarded-Host', 403, body, { ...without('X-Forwarded-Host'), Origin: origin }],
    ['no X-Forwarded-Host and an Origin that names nothing', 403, body, { ...without('X-Forwarded-Host'), Origin: 'https://undefined' }],
    ['the Origin null', 403, body, { ...WRITER, Origin: 'null' }],
    ['no token', 403, { ref: 'codex/1', label: 'New' }, WRITER],
    ['a wrong token', 403, { ...body, token: 'f'.repeat(64) }, WRITER],
    ['the type that a form of another site can send', 400, body, { ...WRITER, 'content-type': 'text/plain' }],
    ['no type', 400, body, without('content-type')],
    ['a body that is too long', 400, { ...body, more: 'x'.repeat(5000) }, WRITER],
  ]
}

test('a label is written only with the allowed login, the Origin of the page and the token of this start', { timeout: 300_000 }, async (t) => {
  const page = await writable(t)
  const before = page.file()
  const earlier = (await writable(t)).token
  assert.match(page.token, /^[0-9a-f]{64}$/)
  assert.notEqual(page.token, earlier)

  const body = { token: page.token, ref: 'codex/1', label: 'New' }
  for (const [what, status, sent, headers] of [
    ...refusals(page.token, 'https://localhost'),
    ['the token of another start', 403, { ...body, token: earlier }, WRITER],
  ] as const) {
    assert.equal((await page.write(sent, headers)).status, status, what)
    assert.equal(page.file(), before, what)
  }
  for (const [broken, status] of [
    ['null', 403],
    ['{', 400],
  ] as const)
    assert.equal((await over(page.path, '/label', WRITER, 'POST', broken)).status, status, broken)
  assert.equal((await over(page.path, '/label', WRITER, 'PUT', JSON.stringify(body))).status, 405)
  assert.equal(page.file(), before)
  // With every part it is written, and the view is another one to a page that holds it.
  const { tag } = await page.view()
  assert.deepEqual(await page.write(body), { status: 200, label: 'New' })
  assert.notEqual((await page.view()).tag, tag)
})

test('on Linux a port with --allow saves a label by the rules of the socket', {
  skip: process.platform !== 'linux' && "the guard of a port is Linux's",
  timeout: 300_000,
}, async (t) => {
  const { home } = await host(t)
  const names = join(closed(t), 'names.json')
  writeFileSync(names, JSON.stringify(NAMES))
  const before = readFileSync(names, 'utf8')
  // The login comes in the environment here, as the row of the Profile gives it.
  const { line } = await command(t, home, ['--port', '0', '--names', names], { SYSTEM_UI_ALLOW: LOGIN })
  const at = `http://127.0.0.1:${/:(\d+)\/$/.exec(line)![1]}`
  // `fetch` sends a Host of its own, `127.0.0.1`.
  const { write: token } = (await (await fetch(`${at}/view.json`, { headers: READER })).json()) as { write: string }
  assert.match(token, /^[0-9a-f]{64}$/)
  const write = async (sent: object, headers: Record<string, string>) =>
    (await fetch(`${at}/label`, { method: 'POST', headers, body: JSON.stringify(sent) })).status
  for (const [what, status, sent, headers] of refusals(token, at)) {
    assert.equal(await write(sent, headers), status, what)
    assert.equal(readFileSync(names, 'utf8'), before, what)
  }
  assert.equal(await write({ token, ref: 'codex/1', label: 'New' }, WRITER), 200)
  assert.equal(JSON.parse(readFileSync(names, 'utf8'))['codex/1'].label, 'New')
})

test('without --allow, without a names file and on a port of another system than Linux no request writes, and the view gives no token', {
  timeout: 300_000,
}, async (t) => {
  const { home } = await host(t)
  const names = join(closed(t), 'names.json')
  writeFileSync(names, JSON.stringify(NAMES))
  const open = (await command(t, home, ['--port', '0', '--names', names])).line.slice('ui: '.length, -1)
  for (const [what, at, headers] of [
    ['no --allow', open, { Origin: open }],
    ['no names file', await page(t, home, { allow: LOGIN }), WRITER],
    ['another system', await page(t, home, { allow: LOGIN, names, platform: 'darwin' }), WRITER],
  ] as [string, string, Record<string, string>][]) {
    const view = await fetch(`${at}/view.json`, { headers })
    assert.deepEqual([view.status, ((await view.json()) as { write?: string }).write], [200, undefined], what)
    assert.equal(
      (
        await fetch(`${at}/label`, {
          method: 'POST',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify({ ref: 'codex/1', label: 'New' }),
        })
      ).status,
      405,
      what,
    )
  }
  // A socket has no guard of a port: the missing login to allow alone keeps this server from a write. The program refuses
  // that pair, so the server is made here.
  const server = createUi({ open: () => hostSession(home), names })
  t.after(() => void server.close())
  const path = join(closed(t), 'ui.sock')
  await listenOn(server, path)
  const view = await over(path, '/view.json', { Host: 'localhost' })
  assert.deepEqual([view.status, (JSON.parse(view.body) as { write?: string }).write], [200, undefined], 'a socket without a login')
  const saved = await over(path, '/label', { Host: 'localhost', 'content-type': 'application/json' }, 'POST', JSON.stringify({ ref: 'codex/1', label: 'New' }))
  assert.equal(saved.status, 405, 'a socket without a login')
  assert.equal(readFileSync(names, 'utf8'), JSON.stringify(NAMES))
})

test('saving a label changes that one label, keeps all else and a later edit by hand, and leaves the file at mode 0600', { timeout: 300_000 }, async (t) => {
  const workers = workerList()
  const resets = { available: 0, known: [] }
  workers.workers[0]!.quota!.resets = resets
  const page = await writable(t, { workers })
  const reads = page.reads()
  const before = statSync(page.names).ino
  assert.deepEqual(await page.save('claude-code/1', ' Day work '), { status: 200, label: 'Day work' })
  assert.deepEqual(JSON.parse(page.file()), { ...NAMES, 'claude-code/1': { ...NAMES['claude-code/1'], label: 'Day work' } })
  assert.equal(statSync(page.names).mode & 0o777, 0o600, 'the mode of the file')
  // Another file took its place in one step: it was not written over, where a stop halfway would cut it.
  assert.notEqual(statSync(page.names).ino, before, 'the same file was written over')
  // The page has it with no read of System.
  const { accounts, labels } = await page.view()
  assert.deepEqual(labels, { 'claude-code/1': 'Day work', 'codex/1': 'Spare' })
  assert.deepEqual(accounts[0].freeResets, resets, 'the free resets of the reading, beside those of the names file')
  assert.equal(page.reads(), reads, 'the reads of System')

  const edited = JSON.parse(page.file())
  edited['codex/1'].email = 'hand@example.com'
  edited['gemini-website/2'] = { email: 'web@example.com' }
  writeFileSync(page.names, JSON.stringify(edited))
  assert.equal((await page.save('gemini-website/2', 'Web')).status, 200, 'a label after an edit by hand')
  // An empty label removes one.
  assert.deepEqual(await page.save('claude-code/1', ''), { status: 200 })
  const { label: _, ...rest } = edited['claude-code/1']
  assert.deepEqual(JSON.parse(page.file()), { ...edited, 'claude-code/1': rest, 'gemini-website/2': { email: 'web@example.com', label: 'Web' } })
  assert.deepEqual((await page.view()).labels, { 'codex/1': 'Spare', 'gemini-website/2': 'Web' })
  assert.deepEqual(readdirSync(page.dir).sort(), ['names.json'])
})

test('a names file that is not there or refused shows its names when it is written by hand, or is made by the first label, and one that is a link stays one', {
  timeout: 300_000,
}, async (t) => {
  const page = await writable(t, { absent: true })
  const save = (label: string) => page.save('codex/1', label)
  assert.equal((await page.view()).namesFailed, 'there is no such file')
  writeFileSync(page.names, '{')
  assert.equal((await page.view('?refresh')).namesFailed, 'there is no such file', 'a refused file')
  writeFileSync(page.names, JSON.stringify(NAMES))
  const repaired = await page.view()
  assert.deepEqual([repaired.labels, repaired.namesFailed], [{ 'claude-code/1': 'Night work', 'codex/1': 'Spare' }, undefined], 'a repaired file')
  assert.deepEqual(
    repaired.accounts.slice(0, 2).map(({ ref, email, resets }: any) => [ref, email, resets]),
    [
      ['claude-code/1', 'night@example.com', [{ name: 'Full reset', until: '2026-12-25T07:59:00.000Z' }]],
      ['codex/1', 'day@example.com', undefined],
    ],
  )
  rmSync(page.names)

  // An empty label of an Account without an entry makes nothing.
  assert.equal((await save('')).status, 200, 'an empty label')
  assert.equal(existsSync(page.names), false, 'an empty label made the file')
  assert.equal((await save('Spare')).status, 200, 'the first label')
  assert.deepEqual(JSON.parse(page.file()), { 'codex/1': { label: 'Spare' } })
  assert.equal(statSync(page.names).mode & 0o777, 0o600, 'the mode of the made file')
  assert.equal((await page.view()).namesFailed, undefined, 'the made file')

  const target = join(page.dir, 'kept.json')
  writeFileSync(target, '{}')
  rmSync(page.names)
  symlinkSync(target, page.names)
  assert.equal((await save('Again')).status, 200, 'a label through a link')
  assert.equal(lstatSync(page.names).isSymbolicLink(), true, 'the link after a label')
  assert.deepEqual(JSON.parse(readFileSync(target, 'utf8')), { 'codex/1': { label: 'Again' } })

  rmSync(target)
  assert.deepEqual(await save('Lost'), { status: 422, refused: 'the file cannot be written (ENOENT)' })
  assert.equal(lstatSync(page.names).isSymbolicLink(), true, 'the link that names nothing')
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
    assert.deepEqual(await page.save(ref, label), { status: 422, refused }, `${ref} ${label}`)
    assert.equal(page.file(), before, `${ref} ${label}`)
  }
  assert.equal((await page.save('codex/1', 7)).status, 400)
  const broken = '{"codex/1": {"email": secret@example.com}}'
  writeFileSync(page.names, broken)
  assert.deepEqual(await page.save('codex/1', 'New'), { status: 422, refused: 'the names file is refused: it is not JSON' })
  assert.equal(page.file(), broken)
})

test('a page started with --approve serves, says once that it is ignored, and refuses what asks it to read or merge a pull request as any unknown path, with no command started', {
  timeout: 300_000,
}, async (t) => {
  const { home } = await host(t)
  const dir = closed(t)
  const [path, names, started] = [join(dir, 'ui.sock'), join(dir, 'names.json'), join(dir, 'started')]
  writeFileSync(names, JSON.stringify(NAMES))
  // A file that names a command, one of another form and one that is not there; the last two on a port.
  const good = join(dir, 'approve.json')
  writeFileSync(good, JSON.stringify({ repository: 'example/shop', command: ['/bin/sh', '-c', `echo started >> '${started}'`] }))
  const bad = join(dir, 'bad.json')
  writeFileSync(bad, '{')
  const said = /^ui: --approve is ignored: the dashboard merges no pull request, and an approval kept in ui\/approvals\.json is not carried out\n$/
  for (const file of [bad, join(dir, 'none')]) {
    const { line, errors } = await command(t, home, ['--port', '0', '--approve', file])
    assert.equal((await fetch(line.slice('ui: '.length))).status, 200, file)
    assert.match(errors(), said, file)
  }

  const page = await command(t, home, ['--socket', path, '--allow', LOGIN, '--names', names, '--approve', good])
  assert.equal((await over(path, '/', READER)).status, 200)
  const view = JSON.parse((await over(path, '/view.json', READER)).body)
  assert.match(view.write, /^[0-9a-f]{64}$/)
  const head = 'a'.repeat(40)
  for (const body of [
    { do: 'read', number: 41 },
    { do: 'merge', number: 41, head, shown: 'b'.repeat(64) },
    { do: 'take-back', number: 41, head },
  ]) {
    const sent = JSON.stringify({ token: view.write, ...body })
    const refused = await over(path, '/approve', WRITER, 'POST', sent)
    assert.deepEqual(refused, await over(path, '/no-such-path', WRITER, 'POST', sent), body.do)
    assert.equal(refused.status, 405, body.do)
  }
  const state = await over(path, '/approve?number=41', READER)
  assert.deepEqual(state, await over(path, '/no-such-path?number=41', READER))
  assert.equal(state.status, 404)
  assert.deepEqual([view.approve, existsSync(started)], [undefined, false])
  assert.match(page.errors(), said)
})
