/**
 * The dashboard on a Unix socket: where it listens, that nobody presses without a login to allow, and an edit of the names
 * file. `onSocket` is its server in this process; `command` runs the program, for its options, its end and what it leaves behind.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, request as httpRequest, type OutgoingHttpHeaders } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { test, type TestContext } from 'node:test'
import { perform, type Handlers } from '@system/api'
import { serve, socketPath } from '@system/api/socket'
import { listenOn } from '../src/listen.ts'
import type { Logins } from '../src/logins.ts'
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
async function host(t: TestContext) {
  const home = closed(t)
  let reads = 0
  const handlers = {
    status: () => (reads++, status()),
    'host.status': () => hostStatus(),
    'worker.list': () => workerList(),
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

/** A page in this process on a socket of its own. */
async function onSocket(t: TestContext, options: Options): Promise<string> {
  const server = createUi(options)
  t.after(() => void server.close())
  const path = join(closed(t), 'ui.sock')
  await listenOn(server, path)
  return path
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

test('the program refuses --socket with --port, without a path and without --allow, and an option or a word it does not have', {
  timeout: 300_000,
}, async (t) => {
  const path = join(closed(t), 'ui.sock')
  await Promise.all(
    (
      [
        [['--socket', path, '--allow', LOGIN, '--port', '0'], /ui ended with 2: ui: give --socket or --port, not both/],
        [['--socket', '', '--allow', LOGIN], /ui ended with 2: ui: --socket needs a path/],
        [['--socket', path], /ui ended with 2: ui: --socket needs --allow: .*no login/],
        [['--socket', path, '--allow', LOGIN, '--feedback'], /ui ended with 2: ui: --feedback needs --schedules/],
        [['--approve', 'x'], /ui ended with 2: ui: Unknown option '--approve'/],
        [['--', 'ssh', 'system-host'], /ui ended with 2: ui: Unexpected argument 'ssh'/],
      ] as const
    ).map(([args, message]) => assert.rejects(command(t, closed(t), [...args]), message)),
  )
  assert.equal(existsSync(path), false)
})

test('--socket answers the allowed login alone, leaves a live page alone and replaces the socket of one that ended', {
  timeout: 300_000,
}, async (t) => {
  const { home } = await host(t)
  const path = join(closed(t), 'ui.sock')
  const args = ['--socket', path, '--allow', LOGIN]
  const first = await command(t, home, args)
  assert.equal(first.line, `ui: unix:${path}`)
  assert.equal(statSync(path).mode & 0o777, 0o600, 'the mode of the socket')
  // What `tailscale serve` sends for a tagged device or a visitor of Funnel: `Host: localhost` and no login.
  for (const url of ['/', '/view.json']) assert.equal((await over(path, url, { Host: 'localhost', 'X-Forwarded-Host': PAGE })).status, 403, url)
  // The name in `Host` is checked on a port alone: a socket has no address that a website's name could resolve to.
  assert.equal((await over(path, '/', { Host: 'machine.example.com', 'Tailscale-User-Login': LOGIN })).status, 200, 'another Host')

  await assert.rejects(command(t, home, args), /ui ended with 1: ui: a page already listens on/)
  assert.equal((await over(path, '/', READER)).status, 200, 'the live page after the refusal')
  await first.kill()
  assert.equal(lstatSync(path).isSocket(), true, 'the ended page left its socket')
  await command(t, home, args)
  assert.equal((await over(path, '/', READER)).status, 200, 'the page that took its place')
})
test('with --schedules and --feedback a page on a socket keeps a press as a file of its Host home', { timeout: 300_000 }, async (t) => {
  const { home } = await host(t)
  const research = join(home, 'projects', 'shop', 'research')
  mkdirSync(research, { recursive: true })
  const path = join(closed(t), 'ui.sock')
  await command(t, home, ['--socket', path, '--allow', LOGIN, '--schedules', '--feedback'])
  const { token } = JSON.parse((await over(path, '/view.json', READER)).body).feedback
  const headers = { ...READER, Origin: `https://${PAGE}`, 'content-type': 'application/json' }
  const answer = await over(path, '/feedback', headers, 'POST', JSON.stringify({ token, project: 'shop', kind: 'direction', goal: 'Why?' }))
  assert.equal(answer.status, 200, answer.body)
  const [name, ...more] = readdirSync(join(research, 'inbox'))
  assert.deepEqual([JSON.parse(readFileSync(join(research, 'inbox', name!), 'utf8')).goal, more], ['Why?', []])
})

test('without a login to allow no page takes a login of a website, on a port or on a socket, and the view gives no token', async (t) => {
  const { home } = await host(t)
  const logins = { shown: (view: object) => view, waits: () => false, press: () => assert.fail('it was pressed'), stop: async () => {} } as unknown as Logins
  const options: Options = { open: () => hostSession(home), logins }
  const server = createUi(options)
  t.after(() => void server.close())
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const path = await onSocket(t, options)
  const headers = { Origin: `https://${PAGE}`, 'X-Forwarded-Host': PAGE, 'content-type': 'application/json' }
  const body = JSON.stringify({ ref: 'muse-website/1', login: 'a=made-up' })
  assert.equal('logins' in ((await (await fetch(`${at}/view.json`)).json()) as object), false, 'a port')
  assert.equal((await fetch(`${at}/login`, { method: 'POST', headers, body })).status, 405, 'a port')
  const local = { ...headers, Host: 'localhost' }
  assert.equal('logins' in JSON.parse((await over(path, '/view.json', local)).body), false, 'a socket')
  assert.equal((await over(path, '/login', local, 'POST', body)).status, 405, 'a socket')
})

test('an edit of the names file by hand shows with no read of System, and a file that is refused leaves the refs and says why, without a word of it', async (t) => {
  const { home, reads } = await host(t)
  const names = join(closed(t), 'names.json')
  const options: Options = { open: () => hostSession(home), allow: LOGIN, names }
  const path = await onSocket(t, options)
  const view = async (of = path, headers: object = READER) => JSON.parse((await over(of, '/view.json', headers as never)).body)
  assert.equal((await view()).namesFailed, 'there is no such file')
  // Also on a page without a login to allow, which can write nothing.
  const open = await onSocket(t, { ...options, allow: undefined })
  assert.deepEqual((await view(open, { Host: 'localhost' })).labels, {})
  writeFileSync(names, '{"codex/1": {"label": "Night work", "email": "night@example.com", "resets": [{"until": "2026-12-25T14:59:00+07:00"}]}}')
  const edited = await view()
  const one = edited.accounts.find(({ ref }: { ref: string }) => ref === 'codex/1')
  assert.deepEqual([edited.labels, one.email, 'resets' in one, edited.namesFailed], [{ 'codex/1': 'Night work' }, 'night@example.com', false, undefined])
  assert.deepEqual((await view(open, { Host: 'localhost' })).labels, { 'codex/1': 'Night work' })
  assert.equal(reads(), 2, 'one for each page')

  writeFileSync(names, '{"codex/1": {"email": secret@example.com}}')
  const refused = await view(await onSocket(t, options))
  assert.deepEqual([refused.namesFailed, refused.labels, refused.error, refused.accounts.length], ['it is not JSON', {}, undefined, 3])
  assert.doesNotMatch(JSON.stringify(refused), /secret/)
})
