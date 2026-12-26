/** The server side of the dashboard's approve button: who may press it, and what it starts, with a stand-in command. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { request as httpRequest, type OutgoingHttpHeaders } from 'node:http'
import { createServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { after, test, type TestContext } from 'node:test'
import { approvals, readSetup, type State } from '../src/approve-button.ts'
import { listenOn } from '../src/listen.ts'
import { createUi } from '../src/server.ts'
import { status } from './support/answers.ts'

const UI = join(import.meta.dirname, '..', 'bin', 'ui.ts')
const STAND_IN = join(import.meta.dirname, 'support', 'approve-command.ts')
const LOGIN = 'a@example.com'
const PAGE = 'machine.example.ts.net'
const READER = { 'Tailscale-User-Login': LOGIN, Host: 'localhost', 'X-Forwarded-Host': PAGE }
const WRITER = { ...READER, Origin: `https://${PAGE}`, 'content-type': 'application/json' }
const HEAD = 'a'.repeat(40)
const OTHER = 'b'.repeat(40)
const URL_41 = 'https://github.com/example/shop/pull/41'

/** What a page gives back of a read of `readAnswer`. */
const shownAs = (answer: string) => createHash('sha256').update(JSON.stringify([answer, ['met: all']])).digest('hex')
const line = (value: object) => `${JSON.stringify(value)}\n`
const readAnswer = (answer: string, number = 41) => ({ out: line({ ok: true, number, title: 'A receipt', head: HEAD, url: `https://github.com/example/shop/pull/${number}`, answer, reasons: ['met: all'] }) })
const mergedOf = (number: number) => ({ out: line({ ok: true, number, head: HEAD, url: `https://github.com/example/shop/pull/${number}`, merged: true }) })
const MERGED = mergedOf(41)

/**
 * The directories go after all tests. A test's clean-ups run in the order they were asked for: one that removed the directory
 * first would meet a command that still writes there, and the clean-up that ends the command and the server would not run.
 */
const dirs: string[] = []
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })))

/** A temporary directory with the stand-in command: `says` sets what it answers, `asked` gives what it was sent. */
function standIn() {
  const dir = mkdtempSync(join(tmpdir(), 'system-ui-a-'))
  dirs.push(dir)
  const file = join(dir, 'says.json')
  const says = (parts: object) => writeFileSync(file, JSON.stringify(parts))
  says({ read: readAnswer('merge'), merge: MERGED })
  const lines = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8').split('\n').slice(0, -1) : [])
  return {
    dir,
    says,
    setup: { repository: 'example/shop', command: [process.execPath, STAND_IN, file] as [string, ...string[]] },
    asked: () => lines(`${file}.log`).map((one) => {
      const { pressed, ...rest } = JSON.parse(one) as { do: string; number: number; head?: string; pressed?: string }
      return rest
    }),
    /** The time of the press that each merge was sent with. */
    pressed: () => lines(`${file}.log`).map((one) => JSON.parse(one) as { do: string; number: number; pressed?: string }).filter((one) => one.do === 'merge').map(({ number, pressed }) => [number, pressed]),
    pids: () => lines(`${file}.pids`).map(Number),
  }
}

/** The timer of the real clock, for a wait while a test mocks `setTimeout`. */
const { setTimeout: real } = globalThis
const wait = () => new Promise((resolve) => real(resolve, 20))

/** Wait up to two minutes, or `ms`, for `what`; `missed` says what was waited for and what is there in its place. */
async function until<T>(what: () => T | undefined | false | Promise<T | undefined | false>, missed: () => string = () => 'it did not come', ms = 120_000): Promise<T> {
  for (const end = performance.now() + ms; performance.now() < end; await wait()) {
    const found = await what()
    if (found) return found
  }
  throw new Error(missed())
}
const alive = (pid: number) => {
  try {
    // On Linux a process that ended and was not collected still takes a signal.
    return process.platform === 'linux' ? !/^\d+ \(.*\) Z/s.test(readFileSync(`/proc/${pid}/stat`, 'utf8')) : process.kill(pid, 0)
  } catch {
    return false
  }
}
/** The 20 s are the promise: the processes would live for ten minutes. */
const gone = (pids: number[], missed?: () => string) => until(() => pids.every((pid) => !alive(pid)), missed, 20_000)

const over = (path: string, url: string, headers: OutgoingHttpHeaders, method = 'GET', body?: string) =>
  new Promise<{ status: number; body: any }>((resolve, reject) => {
    httpRequest({ socketPath: path, path: url, method, headers, agent: false }, (answer) => {
      let text = ''
      answer.setEncoding('utf8').on('data', (chunk) => (text += chunk)).on('end', () => resolve({ status: answer.statusCode!, body: text.startsWith('{') ? JSON.parse(text) : text }))
    }).on('error', reject).end(body)
  })

/** A client of a page on a socket. */
async function client(path: string) {
  const token: string = (await over(path, '/view.json', READER)).body.approve.token
  const press = (body: object, headers: OutgoingHttpHeaders = WRITER) => over(path, '/approve', headers, 'POST', JSON.stringify({ token, ...body }))
  const state = async (number = 41): Promise<State> => (await over(path, `/approve?number=${number}`, READER)).body
  const ended = (part: 'read' | 'merge', number = 41) => {
    let seen: State | undefined
    return until(async () => {
      seen = await state(number)
      return (part === 'read' ? seen.read : seen.merge && seen.merge.merged !== undefined) && seen
    }, () => `waited 120 s for the ${part} of #${number} to end; the page's state is ${JSON.stringify(seen)}`)
  }
  const read = async (number = 41) => {
    await press({ do: 'read', number })
    return (await ended('read', number)).read!
  }
  /** What the view tells of the presses, and of the pull requests that are no longer open. */
  const told = async () => {
    const { presses, closed } = (await over(path, '/view.json', READER)).body.approve
    return { presses, closed }
  }
  return { token, press, state, ended, read, told }
}

/** A server in this process, on a socket, with no Host behind it. */
async function served(t: TestContext, options: Parameters<typeof approvals>[1] = {}, open: Parameters<typeof createUi>[0]['open'] = () => ({ ask: async () => { throw new Error('no Host') }, close: async () => {} })) {
  const stand = standIn()
  const path = join(stand.dir, 'ui.sock')
  const approve = approvals(stand.setup, options)
  const server = createUi({ open, allow: LOGIN, approve, ...(options.now ? { now: options.now } : {}) })
  await listenOn(server, path)
  t.after(async () => {
    await approve.stop()
    server.closeAllConnections()
    server.close()
  })
  return { ...stand, path, ...await client(path) }
}

test('what a read says of a pull request that is no longer open, and that a merge wrote its comment, reach the page', { timeout: 300_000 }, async (t) => {
  const page = await served(t)
  const closed = { merged: true, into: 'dev', commit: 'd'.repeat(40) }
  const reply = (more: object) => ({ out: line({ ...JSON.parse(readAnswer('not-yet').out), ...more }) })
  page.says({ read: reply({ closed }) })
  // `answer` and `reasons` are for a page that was opened before it knew of `closed`.
  assert.deepEqual(await page.read(), { title: 'A receipt', head: HEAD, url: URL_41, answer: 'not-yet', reasons: ['met: all'], closed })
  page.says({ read: readAnswer('merge'), merge: { out: line({ ok: false, number: 41, head: HEAD, merged: false, reason: 'refused', recorded: true }) } })
  const { shown } = await page.read()
  await page.press({ do: 'merge', number: 41, head: HEAD, shown })
  assert.equal((await page.ended('merge')).merge!.recorded, true)
})

test('a read or a merge is started only with the allowed login, the Origin of the page and the token of this start', { timeout: 300_000 }, async (t) => {
  const page = await served(t)
  const body = { do: 'read', number: 41 }
  const without = (name: keyof typeof WRITER) => Object.fromEntries(Object.entries(WRITER).filter(([key]) => key !== name))
  const refused: [string, object, OutgoingHttpHeaders][] = [
    ['no login', body, without('Tailscale-User-Login')],
    ['another login', body, { ...WRITER, 'Tailscale-User-Login': 'b@example.com' }],
    ['no Origin', body, without('Origin')],
    ['the Origin of another site', body, { ...WRITER, Origin: 'https://example.com' }],
    ['no X-Forwarded-Host', body, without('X-Forwarded-Host')],
    ['no token', { ...body, token: undefined }, WRITER],
    ['a wrong token', { ...body, token: 'f'.repeat(64) }, WRITER],
    ['a type that a form can send', body, { ...WRITER, 'content-type': 'text/plain' }],
    ['a number as text', { ...body, number: '41' }, WRITER],
    ['no verb that is known', { ...body, do: 'close' }, WRITER],
    ['a merge without a head', { do: 'merge', number: 41, shown: shownAs('merge') }, WRITER],
    ['a take-back without a head', { do: 'take-back', number: 41 }, WRITER],
    ['a merge without what was shown', { do: 'merge', number: 41, head: HEAD }, WRITER],
  ]
  for (const [what, sent, headers] of refused) {
    const { status } = await page.press(sent, headers)
    assert.ok(status >= 400 && status < 500, `${what}: ${status}`)
  }
  assert.equal((await over(page.path, '/approve?number=41', { ...READER, 'Tailscale-User-Login': 'b@example.com' })).status, 403)
  // A read or merge that a refused press started is held at once, however late the command logs it.
  assert.deepEqual(await page.state(), { number: 41 })
  assert.equal((await page.press(body)).status, 200)
  await page.ended('read')
  assert.deepEqual(page.asked(), [{ do: 'read', number: 41 }])
})

/** A page on a port, with a client of it; `uid` makes every connection to it one of that user. */
async function onPort(t: TestContext, stand: ReturnType<typeof standIn>, options: Partial<Parameters<typeof createUi>[0]> = {}, uid?: number) {
  const approve = approvals(stand.setup)
  const table = join(stand.dir, 'tcp')
  const server = createUi({ open: () => ({ ask: async () => { throw new Error('no Host') }, close: async () => {} }), allow: LOGIN, approve, ...(uid === undefined ? {} : { table }), ...options })
  const end = (port: number) => `0100007F:${port.toString(16).toUpperCase().padStart(4, '0')}`
  if (uid !== undefined) server.prependListener('connection', (socket: Socket) => writeFileSync(table, `heading\n 1: ${end(socket.remotePort!)} ${end(socket.localPort!)} 01 0:0 0:0 0 ${uid} 0 4711 1\n`))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => { await approve.stop(); server.closeAllConnections(); server.close() })
  const at = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  const { 'X-Forwarded-Host': name, Origin, 'content-type': type, 'Tailscale-User-Login': login } = WRITER
  const headers = { 'X-Forwarded-Host': name, Origin, 'content-type': type, 'Tailscale-User-Login': login }
  const view = async (sent: Record<string, string> = headers) => (await (await fetch(`${at}/view.json`, { headers: sent })).json()) as { approve?: { token: string } }
  const press = (body: object, sent: Record<string, string> = headers) => fetch(`${at}/approve`, { method: 'POST', headers: sent, body: JSON.stringify(body) })
  const state = async (number = 41) => (await (await fetch(`${at}/approve?number=${number}`, { headers })).json()) as State
  return { at, headers, view, press, state }
}

test('on a port of Linux with a login to allow, a read and then a merge go through /approve', { skip: process.platform !== 'linux' && 'the guard of a port is Linux\'s', timeout: 300_000 }, async (t) => {
  const stand = standIn()
  const page = await onPort(t, stand)
  const token = (await page.view()).approve!.token
  const { 'Tailscale-User-Login': _, ...nobody } = page.headers
  assert.equal((await page.press({ token, do: 'read', number: 41 }, nobody)).status, 403)
  assert.equal((await page.press({ token, do: 'read', number: 41 }, { ...page.headers, Origin: page.at })).status, 403)
  assert.deepEqual(stand.asked(), [])
  assert.equal((await page.press({ token, do: 'read', number: 41 })).status, 200)
  await until(async () => (await page.state()).read)
  assert.equal((await page.press({ token, do: 'merge', number: 41, head: HEAD, shown: shownAs('merge') })).status, 200)
  await until(async () => (await page.state()).merge?.merged)
  assert.deepEqual(stand.asked(), [{ do: 'read', number: 41 }, { do: 'merge', number: 41, head: HEAD, answer: 'merge', reasons: ['met: all'] }])

  const other = await onPort(t, stand, {}, process.getuid!() + 1)
  await assert.rejects(other.press({ token, do: 'read', number: 41 }))
  assert.equal(stand.asked().length, 2)
})

test('without --approve or a login to allow there is no token and every request of the button is refused; so on a port without the guard', { timeout: 300_000 }, async (t) => {
  const stand = standIn()
  const body = JSON.stringify({ do: 'read', number: 41 })
  const open = () => ({ ask: async () => { throw new Error('no Host') }, close: async () => {} })
  const path = join(stand.dir, 'ui.sock')
  const plain = createUi({ open, allow: LOGIN, names: join(stand.dir, 'names.json') })
  await listenOn(plain, path)
  const anybody = createUi({ open, approve: approvals(stand.setup) })
  const loose = join(stand.dir, 'any.sock')
  await listenOn(anybody, loose)
  t.after(() => { plain.close(); anybody.close() })
  // Without a login to allow, the page is given to whoever is on this machine.
  const local = { 'X-Forwarded-Host': 'localhost', Origin: 'https://localhost', 'content-type': 'application/json' }
  for (const [one, reader, writer] of [[path, READER, WRITER], [loose, { Host: 'localhost' }, { Host: 'localhost', ...local }]] as const) {
    const view = await over(one, '/view.json', reader)
    assert.deepEqual([view.status, view.body.approve], [200, undefined])
    assert.equal((await over(one, '/approve', writer, 'POST', body)).status, 405)
    assert.equal((await over(one, '/approve?number=41', reader)).status, 404)
  }

  // Another system than Linux has no guard, and without a login to allow there is none either.
  for (const [options, login] of [[{ platform: 'darwin' }, true], [{ allow: undefined }, false]] as const) {
    const page = await onPort(t, stand, options as Partial<Parameters<typeof createUi>[0]>)
    const { 'Tailscale-User-Login': _, ...nobody } = page.headers
    const headers = login ? page.headers : nobody
    assert.equal((await page.view(headers)).approve, undefined)
    assert.equal((await page.press({ do: 'read', number: 41 }, headers)).status, 405)
    assert.equal((await fetch(`${page.at}/approve?number=41`, { headers })).status, 404)
  }
  assert.deepEqual(stand.asked(), [])
})

test('a merge is passed on only for a head that a read of the last 30 minutes gave as one to approve', { timeout: 300_000 }, async (t) => {
  let now = 1_000_000
  const page = await served(t, { now: () => now })
  let answer = 'merge'
  const merge = (number: number, head: string) => page.press({ do: 'merge', number, head, shown: shownAs(answer) })
  const merges = () => page.asked().filter((one) => one.do === 'merge')
  const refused = async (number: number, head: string) => {
    assert.deepEqual(await merge(number, head), { status: 409, body: { refused: 'no read of the last 30 minutes showed this head as one to approve: read it again' } })
  }

  await refused(41, HEAD)
  await page.read()
  await refused(41, OTHER)
  await refused(42, HEAD)
  page.says({ read: readAnswer('not-yet'), merge: MERGED })
  assert.equal((await page.read()).answer, 'not-yet')
  await refused(41, HEAD)
  page.says({ read: readAnswer('ask'), merge: MERGED })
  await page.read()
  now += 30 * 60_000 + 1
  await refused(41, HEAD)
  assert.equal((await page.state()).read, undefined)
  // A read that fails takes back what the one before gave.
  await page.read()
  page.says({ read: { out: 'not JSON' }, merge: MERGED })
  await page.read()
  await refused(41, HEAD)
  assert.deepEqual(merges(), [])

  page.says({ read: readAnswer('ask'), merge: MERGED })
  await page.read()
  answer = 'ask'
  now += 30 * 60_000
  assert.equal((await merge(41, HEAD)).status, 200)
  assert.equal((await page.ended('merge')).merge!.merged, true)
  assert.deepEqual(merges(), [{ do: 'merge', number: 41, head: HEAD, answer: 'ask', reasons: ['met: all'] }])
  // Pressed again after its end: the end is shown, and nothing is sent.
  assert.equal((await merge(41, HEAD)).body.merge.merged, true)
  assert.equal(merges().length, 1)

  // A press has no end by time: one that waited a day for its turn is sent.
  const gate = join(page.dir, 'go')
  page.says({ read: readAnswer('ask'), 'read 42': readAnswer('ask', 42), merge: { ...MERGED, after: gate }, 'merge 42': mergedOf(42) })
  for (const number of [41, 42]) await page.read(number)
  for (const number of [41, 42]) assert.equal((await merge(number, HEAD)).status, 200)
  now += 24 * 60 * 60_000
  writeFileSync(gate, '')
  assert.equal((await page.ended('merge', 42)).merge!.merged, true)
  assert.deepEqual(merges().map(({ number }) => number), [41, 41, 42])
})

test('a merge sends what the server read for the pressed page; after a refusal for what was not shown, only what is shown now can merge', { timeout: 300_000 }, async (t) => {
  const page = await served(t)
  const press = (shown?: unknown) => page.press({ do: 'merge', number: 41, head: HEAD, shown })
  const answered = (answer: string, reasons: string[]) => ({ out: line({ ok: true, number: 41, title: 'A receipt', head: HEAD, url: URL_41, answer, reasons }) })
  const moved = { status: 409, body: { refused: 'another read of this pull request gave another answer: look at what is shown now' } }
  page.says({ read: answered('ask', ['ask: one']), merge: MERGED })
  const first = (await page.read()).shown!
  for (const shown of [undefined, 1, ['ask: one']]) assert.equal((await press(shown)).status, 400, String(shown))
  // Another device read it again, and this page still shows the read before.
  page.says({ read: answered('ask', ['ask: one', 'ask: two']), merge: MERGED })
  const second = (await page.read()).shown!
  assert.notEqual(second, first)
  assert.deepEqual(await press(first), moved)
  // The same reasons in another order are the same answer.
  page.says({ read: answered('ask', ['ask: two', 'ask: one']), merge: MERGED })
  assert.equal((await page.read()).shown, second)
  page.says({ read: answered('ask', ['ask: one', 'ask: two']), merge: MERGED })
  await page.read()
  assert.ok(page.asked().every((one) => one.do === 'read'))

  const refusal = { ok: false, number: 41, head: HEAD, merged: false, unshown: true, reason: 'not shown', answer: 'ask', reasons: ['ask: two', 'ask: three'], ready: true }
  page.says({ merge: { out: line(refusal), status: 1 } })
  assert.equal((await press(second)).status, 200)
  const ended = await page.ended('merge')
  assert.deepEqual(page.asked().at(-1), { do: 'merge', number: 41, head: HEAD, answer: 'ask', reasons: ['ask: one', 'ask: two'] })
  assert.deepEqual([ended.merge!.merged, ended.merge!.unshown, ended.read!.answer, ended.read!.reasons, ended.read!.title], [false, true, 'ask', ['ask: two', 'ask: three'], 'A receipt'])
  assert.deepEqual(await press(second), moved)
  page.says({ merge: MERGED })
  assert.equal((await press(ended.read!.shown)).status, 200)
  assert.equal((await page.ended('merge')).merge!.merged, true)
  // It was marked ready since the read: the second approval holds only while it is.
  assert.deepEqual(page.asked().at(-1), { do: 'merge', number: 41, head: HEAD, answer: 'ask', reasons: ['ask: two', 'ask: three'], ready: true })

  // A refusal for another reason grants nothing, whatever answer it holds.
  page.says({ read: answered('ask', ['ask: one']), merge: { out: line({ ...refusal, unshown: undefined }), status: 1 } })
  await page.read()
  const shown = (await page.state()).read!.shown
  await press(shown)
  await page.ended('merge')
  assert.equal((await press(shown)).body.merge.merged, false)
  assert.equal(page.asked().filter((one) => one.do === 'merge').length, 3)
})

test('an approval on an old view, while System is read again, rests on the read of the command alone', { timeout: 300_000 }, async (t) => {
  const stand = standIn()
  const path = join(stand.dir, 'ui.sock')
  let clock = 1_000_000
  let asked = 0
  const approve = approvals(stand.setup, { now: () => clock })
  // The first read of System is answered, and no later one ends.
  const open = () => ({ ask: async (name: string) => { if (name !== 'status') throw new Error('not here'); return asked++ ? new Promise<never>(() => {}) : status() }, close: async () => {} })
  const server = createUi({ open, allow: LOGIN, approve, now: () => clock, readMs: 5_000 })
  await listenOn(server, path)
  t.after(async () => {
    await approve.stop()
    server.closeAllConnections()
    server.close()
  })
  const page = await client(path)
  clock += 270_000
  const old = (await over(path, '/view.json', READER)).body
  assert.equal(old.reading, true)
  assert.ok(old.pulls.length > 0)
  const merge = () => page.press({ do: 'merge', number: 41, head: HEAD, shown: shownAs('merge') })
  assert.equal((await merge()).status, 409)
  // The command reads another head than the one pressed: refused.
  stand.says({ read: { out: line({ ok: true, number: 41, title: 'A receipt', head: OTHER, url: URL_41, answer: 'merge', reasons: [] }) }, merge: MERGED })
  await page.read()
  assert.equal((await merge()).status, 409)
  assert.ok(stand.asked().every((one) => one.do === 'read'))
})

test('a read of a pull request of another repository than the file names is a read that failed, and nothing is merged', { timeout: 300_000 }, async (t) => {
  const page = await served(t)
  const answers = (url: string) => page.says({ read: { out: line({ ok: true, number: 41, title: 'A receipt', head: HEAD, url, answer: 'merge', reasons: [] }) }, merge: MERGED })
  for (const url of ['https://github.com/example/other/pull/41', 'https://github.com/example/shop-old/pull/41', 'https://example.com/example/shop/pull/41']) {
    answers(url)
    assert.deepEqual(await page.read(), { failed: `the command read ${url}, which is not pull request #41 of example/shop` })
    assert.equal((await page.press({ do: 'merge', number: 41, head: HEAD, shown: shownAs('merge') })).status, 409)
  }
  assert.ok(page.asked().every((one) => one.do === 'read'))
  // GitHub does not tell the cases of a name apart.
  answers('https://github.com/Example/Shop/pull/41')
  assert.equal((await page.read()).answer, 'merge')
})

test('the end of a merge is kept with its time, and said to be old after 30 minutes', { timeout: 300_000 }, async (t) => {
  let now = 1_000_000
  const page = await served(t, { now: () => now })
  await page.read()
  now += 60_000
  await page.press({ do: 'merge', number: 41, head: HEAD, shown: shownAs('merge') })
  const { merge } = await page.ended('merge')
  assert.equal(merge!.ended, new Date(now).toISOString())
  now += 30 * 60_000
  assert.equal((await page.state()).merge!.old, undefined)
  now += 1
  assert.equal((await page.state()).merge!.old, true)
  // A new read takes the end of the earlier merge away.
  await page.read()
  assert.equal((await page.state()).merge, undefined)
})

test('a command that cannot be started for want of file descriptors is told as one that did not start', { timeout: 300_000 }, async (t) => {
  const stand = standIn()
  const script = `
    import { closeSync, openSync } from 'node:fs'
    import { approvals } from ${JSON.stringify(join(import.meta.dirname, '..', 'src', 'approve-button.ts'))}
    const approve = approvals(${JSON.stringify(stand.setup)})
    const held = []
    try { for (;;) held.push(openSync('/dev/null', 'r')) } catch {}
    approve.read(41)
    const wait = () => {
      const { read } = approve.state(41)
      if (!read) return setTimeout(wait, 20)
      held.forEach(closeSync)
      console.log(JSON.stringify(read))
    }
    wait()`
  const child = spawn('/bin/sh', ['-c', 'ulimit -n 64 && exec "$0" --input-type=module -e "$1"', process.execPath, script], { stdio: ['ignore', 'pipe', 'pipe'] })
  t.after(() => void child.kill('SIGKILL'))
  let out = ''
  let errors = ''
  child.stdout.on('data', (chunk) => (out += chunk))
  child.stderr.on('data', (chunk) => (errors += chunk))
  assert.equal(await new Promise((resolve) => child.once('close', resolve)), 0, errors)
  assert.match((JSON.parse(out) as { failed: string }).failed, /^the command could not start: .*EMFILE/)
})

test('two presses start one merge and both show its end; a press during another merge waits for it, in the order of the presses; a merge goes on without the browser', { timeout: 300_000 }, async (t) => {
  let now = Date.parse('2026-01-15T10:00:00.000Z')
  const page = await served(t, { now: () => now })
  const other = await client(page.path)
  const gate = join(page.dir, 'go')
  page.says({ read: readAnswer('merge'), 'read 42': readAnswer('merge', 42), 'read 43': readAnswer('merge', 43), merge: { ...MERGED, after: gate }, 'merge 42': mergedOf(42), 'merge 43': mergedOf(43) })
  for (const number of [42, 43, 41]) await page.read(number)

  const body = JSON.stringify({ token: page.token, do: 'merge', number: 41, head: HEAD, shown: shownAs('merge') })
  // The browser goes away as soon as it has sent the press.
  const lost = httpRequest({ socketPath: page.path, path: '/approve', method: 'POST', headers: WRITER, agent: false })
  lost.on('error', () => {})
  lost.end(body, () => setTimeout(() => lost.destroy(), 50))
  await until(() => page.asked().some((one) => one.do === 'merge'))
  const [first, second] = await Promise.all([page.press({ do: 'merge', number: 41, head: HEAD, shown: shownAs('merge') }), other.press({ do: 'merge', number: 41, head: HEAD, shown: shownAs('merge') })])
  for (const { status, body } of [first, second]) assert.deepEqual([status, body.merge], [200, { head: HEAD, url: URL_41 }])
  const waiting = (number: number) => ({ head: HEAD, url: `https://github.com/example/shop/pull/${number}`, waits: 41 })
  // The later number first, and one of them pressed twice.
  for (const number of [43, 42, 43]) {
    now += 60_000
    const { status, body } = await page.press({ do: 'merge', number, head: HEAD, shown: shownAs('merge') })
    assert.deepEqual([status, body.merge], [200, waiting(number)])
  }
  // Nor does a read take the place of one that waits.
  assert.deepEqual((await page.press({ do: 'read', number: 42 })).body.merge, waiting(42))
  // A read of the pull request that is being merged does not take its place.
  assert.equal((await page.press({ do: 'read', number: 41 })).body.merge.head, HEAD)

  writeFileSync(gate, '')
  for (const one of [page, other]) assert.equal((await one.ended('merge')).merge!.merged, true)
  for (const number of [42, 43]) assert.equal((await page.ended('merge', number)).merge!.merged, true)
  assert.deepEqual(page.asked().filter((one) => one.do === 'merge').map(({ number }) => number), [41, 43, 42])
  // Each with the time of its first press by the server's clock, also when it waited.
  assert.deepEqual(page.pressed(), [[41, '2026-01-15T10:00:00.000Z'], [43, '2026-01-15T10:01:00.000Z'], [42, '2026-01-15T10:02:00.000Z']])
})

test('of the presses that are due the one due longest goes next, so that three that are asked again and again leave a later one its turn', { timeout: 300_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const stand = standIn()
  const approve = approvals(stand.setup)
  t.after(() => approve.stop())
  const numbers = [41, 42, 43, 44]
  /** The stand-in answers the n-th merge once the n-th file is there. */
  const gate = (n: number) => join(stand.dir, `go-${n}`)
  const says = (n: number) => stand.says(Object.fromEntries(numbers.flatMap((number) => [
    [`read ${number}`, readAnswer('merge', number)],
    [`merge ${number}`, { out: line({ ok: false, number, head: HEAD, merged: false, later: true, reason: 'the check of dev runs' }), after: gate(n) }],
  ])))
  const order = () => stand.asked().filter((one) => one.do === 'merge').map(({ number }) => number)
  const press = (number: number) => approve.merge(number, HEAD, shownAs('merge'))
  says(1)
  for (const number of numbers) {
    approve.read(number)
    await until(() => approve.state(number).read)
  }
  for (const number of [41, 42, 43]) press(number)
  // Each ask takes 40 seconds, so the first is due again before the third has answered, and the second after the new one.
  for (let n = 1; n <= 6; n++) {
    await until(() => order().length === n)
    t.mock.timers.tick(10_000)
    if (n === 4) press(44)
    t.mock.timers.tick(30_000)
    says(n + 1)
    writeFileSync(gate(n), '')
    const asked = order()[n - 1]!
    // The next starts at once, or this one is seen to wait.
    await until(() => approve.state(asked).merge!.waits)
  }
  assert.deepEqual(order().slice(0, 6), [41, 42, 43, 41, 44, 42])
})

test('a merge that has only to wait is tried again a minute after each answer and later on every ten, for more than a day, holds up no other, says what it waits for, and ends with another answer', { timeout: 300_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let clock = 1_000_000
  const stand = standIn()
  const approve = approvals(stand.setup, { now: () => clock })
  t.after(() => approve.stop())
  const pass = (ms: number) => { clock += ms; t.mock.timers.tick(ms) }
  const refusal = { ok: false, number: 41, head: HEAD, merged: false }
  const says = (more: object) => stand.says({ read: readAnswer('ask'), 'read 42': readAnswer('merge', 42), merge: { out: line({ ...refusal, ...more }), status: 1 }, 'merge 42': mergedOf(42) })
  const asks = (number = 41) => stand.asked().filter((one) => one.do === 'merge' && one.number === number)
  const press = async (number: number, answer: string) => {
    approve.read(number)
    await until(() => approve.state(number).read)
    approve.merge(number, HEAD, shownAs(answer))
  }
  const waits = () => until(() => { const { merge } = approve.state(41); return merge?.waits && merge })
  const end = (number = 41) => until(() => approve.state(number).merge?.merged !== undefined && approve.state(number).merge)
  const is = { head: HEAD, url: URL_41 }

  says({ later: true, red: true, recorded: true, reason: 'the check of dev failed' })
  await press(41, 'ask')
  assert.deepEqual(await waits(), { ...is, waits: 'dev', reason: 'the check of dev failed' })
  // A read asked for meanwhile starts nothing, and the press still waits.
  const commands = stand.asked().length
  const waiting = approve.state(41)
  assert.deepEqual(approve.read(41), waiting)
  assert.deepEqual([approve.state(41), stand.asked().length], [waiting, commands])
  // Another press meanwhile does not wait for it.
  await press(42, 'merge')
  assert.equal((await end(42)).merged, true)

  // Each later answer says anew what it waits for; also one that could not say whether somebody else merged.
  const reasons = ['missing: a review', 'ask: a test file']
  const answers: [object, object][] = [
    [{ later: true, answer: 'not-yet', reasons, reason: 'not-yet' }, { waits: 'gate', reasons, reason: 'not-yet' }],
    [{ later: true, merged: 'unknown', reason: 'could not view' }, { waits: 'again', reason: 'could not view' }],
  ]
  let asked = 1
  const next = async (ms: number) => {
    pass(ms - 1)
    assert.equal(asks().length, asked, `not before ${ms} ms`)
    assert.ok(approve.state(41).merge!.waits)
    pass(1)
    assert.equal(approve.state(41).merge!.waits, undefined, `after ${ms} ms`)
    const found = await waits()
    assert.equal(asks().length, ++asked)
    return found
  }
  for (const [more, shown] of answers) {
    says(more)
    assert.deepEqual(await next(60_000), { ...is, ...shown })
  }
  while (asked <= 10) await next(60_000)
  for (let n = 0; n < 3; n++) await next(600_000)
  clock += 24 * 60 * 60_000
  await next(600_000)
  // The same head, answer, reasons and press each time.
  for (const one of asks()) assert.deepEqual(one, { do: 'merge', number: 41, head: HEAD, answer: 'ask', reasons: ['met: all'] })
  assert.equal(new Set(stand.pressed().filter(([number]) => number === 41).map(([, at]) => at)).size, 1)
  // The first other answer ends it, and tells of the comment that an earlier one saw written.
  says({ reason: 'the pull request is closed' })
  pass(600_000)
  const { merged, reason, recorded } = await end()
  assert.deepEqual([merged, reason, recorded], [false, 'the pull request is closed', true])
  pass(1_200_000)
  assert.equal(asks().length, asked + 1)

  // What does not say that it can be tried again is not.
  says({ merged: 'unknown' })
  await press(41, 'ask')
  assert.equal((await end()).merged, 'unknown')
})

test('an approval that waits can be taken back, for its turn or for another try, and nothing is sent for it then; one that runs, or is of another head, cannot', { timeout: 300_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const stand = standIn()
  const file = join(stand.dir, 'ui', 'approvals.json')
  const approve = approvals(stand.setup, { file })
  t.after(() => approve.stop())
  const gate = join(stand.dir, 'go')
  stand.says({
    read: readAnswer('merge'), 'read 42': readAnswer('merge', 42), 'read 43': readAnswer('merge', 43), 'merge 42': { ...mergedOf(42), after: gate },
    merge: { out: line({ ok: false, number: 41, head: HEAD, merged: false, later: true, red: true, reason: 'the check of dev failed' }) },
  })
  for (const number of [41, 42, 43]) {
    approve.read(number)
    await until(() => approve.state(number).read)
  }
  const press = (number: number) => approve.merge(number, HEAD, shownAs('merge'))
  press(41)
  await until(() => approve.state(41).merge!.waits)
  press(42)
  press(43)
  assert.equal(approve.takeBack(42, HEAD), 'its merge runs already, so it cannot be taken back')
  assert.equal(approve.takeBack(41, OTHER), 'no approval of this head waits')
  for (const number of [41, 43]) {
    const { merge } = approve.takeBack(number, HEAD) as State
    assert.deepEqual([merge!.merged, merge!.reason], [false, 'the approval was taken back'])
  }
  assert.equal(approve.takeBack(41, HEAD), 'no approval of this head waits')
  // Nor after a new start.
  assert.deepEqual((JSON.parse(readFileSync(file, 'utf8')) as { number: number }[]).map(({ number }) => number), [42])
  writeFileSync(gate, '')
  await until(() => approve.state(42).merge!.merged)
  t.mock.timers.tick(600_000)
  await wait()
  assert.deepEqual(stand.asked().filter((one) => one.do === 'merge').map(({ number }) => number), [41, 42])
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), [])
})

test('when a merge ends, also one that did not succeed, System is read again by itself, however soon after the last read, and after one that began before, whose view is not fresh', { timeout: 300_000 }, async (t) => {
  let reads = 0
  let hold: Promise<void> | undefined
  let now = Date.parse('2026-01-15T10:00:00.000Z')
  const page = await served(t, { now: () => now }, () => ({ ask: async (name) => { if (name !== 'status') throw new Error('not here'); if (++reads === 3) throw new Error('busy'); await hold; return status() }, close: async () => {} }))
  assert.equal(reads, 1)
  const merge = async (number: number, merge = mergedOf(number)) => {
    page.says({ read: readAnswer('merge', number), merge })
    await page.read(number)
    await page.press({ do: 'merge', number, head: HEAD, shown: shownAs('merge') })
    await page.ended('merge', number)
  }
  let release = () => {}
  hold = new Promise((resolve) => (release = resolve))
  await merge(41)
  assert.equal(reads, 2)
  await merge(42, { out: line({ ok: false, number: 42, head: HEAD, merged: false, reason: 'refused' }) })
  assert.equal(reads, 2, 'one read at a time')
  release()
  await until(() => reads === 3)
  // That one failed, so what is kept is the view of before the merge: it is read again before it is 4.5 minutes old.
  const kept = await until(async () => { const { body } = await over(page.path, '/view.json', READER); return !body.reading && body })
  assert.match(kept.error, /busy/)
  now += 61_000
  await over(page.path, '/view.json', READER)
  await until(() => reads === 4, () => `${reads} reads`, 5000)
})

test('the view tells each press with its state, reason and time until 30 minutes after its end, and the pull requests a read found closed', { timeout: 300_000 }, async (t) => {
  let now = Date.parse('2026-01-15T10:00:00.000Z')
  const time = (ms = 0) => new Date(now + ms).toISOString()
  const page = await served(t, { now: () => now })
  const gate = join(page.dir, 'go')
  const says = (number: number, more: object) => ({ out: line({ ok: false, number, head: HEAD, ...more }) })
  const closed = { merged: true, into: 'dev', commit: OTHER }
  page.says({
    ...Object.fromEntries([41, 42, 43, 44].map((number) => [`read ${number}`, readAnswer('merge', number)])),
    'read 45': { out: line({ ...JSON.parse(readAnswer('not-yet', 45).out), closed }) },
    'merge 41': says(41, { merged: false, later: true, answer: 'not-yet', reasons: ['missing: a review', 'ask: one'], reason: 'the gate answers not-yet' }),
    'merge 42': { ...mergedOf(42), after: gate },
    'merge 43': says(43, { merged: false, reason: 'refused' }),
    'merge 44': says(44, { merged: 'unknown', reason: 'stopped' }),
  })
  assert.deepEqual(await page.told(), { presses: [], closed: [] })
  for (const number of [41, 42, 43, 44, 45]) await page.read(number)
  const press = (number: number) => page.press({ do: 'merge', number, head: HEAD, shown: shownAs('merge') })
  await press(41)
  await until(async () => (await page.state()).merge?.waits === 'gate')
  for (const number of [42, 43, 44]) await press(number)
  const at = time()
  const entry = (number: number, more: object) => ({ number, head: HEAD, url: `https://github.com/example/shop/pull/${number}`, at, ...more })
  const first = entry(41, { state: 'waits', waits: 'gate', reason: 'the gate answers not-yet', reasons: ['missing: a review', 'ask: one'] })
  const shut = [{ number: 45, url: 'https://github.com/example/shop/pull/45', at, ...closed }]
  assert.deepEqual(await page.told(), { presses: [first, entry(42, { state: 'runs' }), entry(43, { state: 'waits', waits: 42 }), entry(44, { state: 'waits', waits: 42 })], closed: shut })
  now += 60_000
  const ended = time()
  writeFileSync(gate, '')
  await page.ended('merge', 44)
  const ends = [first, entry(42, { state: 'merged', ended }), entry(43, { state: 'not-merged', reason: 'refused', ended }), entry(44, { state: 'not-known', reason: 'stopped', ended })]
  assert.deepEqual(await page.told(), { presses: ends, closed: shut })
  // A later read that finds one open again takes it from those.
  page.says({ 'read 43': readAnswer('merge', 43), 'read 45': readAnswer('merge', 45) })
  await page.read(45)
  assert.deepEqual((await page.told()).closed, [])
  page.says({ 'read 43': readAnswer('merge', 43), 'read 45': { out: line({ ...JSON.parse(readAnswer('not-yet', 45).out), closed }) } })
  now -= 60_000
  await page.read(45)
  now += 60_000
  assert.deepEqual((await page.told()).closed, shut)
  // A new read takes an end from the dialog, and not from here.
  await page.read(43)
  now += 29 * 60_000 + 1
  assert.deepEqual(await page.told(), { presses: ends, closed: [] })
  now += 60_000
  assert.deepEqual((await page.told()).presses, [first])
  assert.deepEqual([(await page.press({ do: 'take-back', number: 41, head: HEAD })).status, (await page.press({ do: 'take-back', number: 41, head: HEAD })).status], [200, 409])
  assert.deepEqual(await page.told(), { presses: [entry(41, { at: first.at, state: 'not-merged', reason: 'the approval was taken back', ended: time() })], closed: [] })
})

test('a read that is under way is not started twice', { timeout: 300_000 }, async (t) => {
  const page = await served(t)
  const gate = join(page.dir, 'go')
  page.says({ read: { ...readAnswer('merge'), after: gate } })
  for (const _ of [1, 2]) assert.deepEqual((await page.press({ do: 'read', number: 41 })).body, { number: 41, reading: true })
  writeFileSync(gate, '')
  await page.ended('read')
  assert.equal(page.asked().length, 1)
})

test('each answer of the command, and each way to have none, is kept as what is known', { timeout: 300_000 }, async (t) => {
  // Each case has a stand-in of its own, so that they run side by side.
  const given = (parts: object) => {
    const own = standIn()
    own.says(parts)
    return approvals(own.setup)
  }
  const read = async (part: object) => {
    const one = given({ read: part })
    one.read(41)
    return until(() => one.state(41).read)
  }
  const merge = async (part: object) => {
    const one = given({ read: readAnswer('merge'), merge: part })
    one.read(41)
    await until(() => one.state(41).read)
    one.merge(41, HEAD, shownAs('merge'))
    const { head: _, url: __, ended: ___, ...end } = await until(() => (one.state(41).merge?.merged === undefined ? undefined : one.state(41).merge))
    return end
  }

  const cases: Promise<void>[] = []
  const gives = (got: Promise<unknown>, expected: object) => void cases.push(got.then((is) => assert.deepEqual(is, expected)))
  gives(read({ out: line({ ok: false, reason: 'gh failed' }), status: 1 }), { failed: 'gh failed' })
  gives(read({ out: 'hello' }), { failed: 'the command\'s answer is not the one JSON line that was expected' })
  gives(read({ err: 'Permission\ndenied\n', status: 255 }), { failed: 'the command ended without an answer (status 255): Permission denied' })
  // Another number, a head that is no whole commit, and reasons that are no list of texts.
  const good = readAnswer('merge').out
  for (const part of [readAnswer('merge', 7), ...[HEAD.slice(1), `${HEAD}a`, 'g'.repeat(40)].map((head) => ({ out: good.replace(HEAD, head) })), { out: good.replace('"met: all"', '1') }]) {
    gives(read(part), { failed: 'the command\'s answer is not one to this read' })
  }

  // What it says of one that is no longer open has its form as well, and never comes with an answer that can merge.
  const over = { merged: true, into: 'dev', commit: OTHER }
  const ended = (closed: unknown, answer = 'not-yet') => read({ out: line({ ...JSON.parse(good), answer, closed }) })
  gives(ended({ merged: false, into: 'dev' }), { title: 'A receipt', head: HEAD, url: URL_41, answer: 'not-yet', reasons: ['met: all'], closed: { merged: false, into: 'dev' } })
  for (const closed of [null, { ...over, merged: 'yes' }, { ...over, into: 1 }, { ...over, commit: [OTHER] }, { ...over, commit: `${OTHER}b` }, { ...over, commit: `b${OTHER}` }, { ...over, commit: OTHER.slice(1) }]) {
    gives(ended(closed), { failed: 'the command\'s answer is not one to this read' })
  }
  gives(ended(over, 'merge'), { failed: 'the command\'s answer is not one to this read' })

  const told = { ok: false, number: 41, head: HEAD, merged: false, reason: 'the gate answers not-yet', answer: 'not-yet', reasons: ['missing: x'] }
  gives(merge({ out: line(told), status: 1 }), { ok: false, merged: false, reason: told.reason, answer: 'not-yet', reasons: told.reasons })
  gives(merge({ out: line({ ok: true, merged: true, reason: 'it was merged already' }) }), { ok: true, merged: true, reason: 'it was merged already' })
  gives(merge({ out: line({ ok: false, merged: 'unknown', reason: 'stopped' }) }), { ok: false, merged: 'unknown', reason: 'stopped' })
  gives(merge({ out: '{"ok":' }), { ok: false, merged: 'unknown', reason: 'the command\'s answer is not the one JSON line that was expected' })
  gives(merge({ status: 1 }), { ok: false, merged: 'unknown', reason: 'the command ended without an answer (status 1)' })
  gives(merge({ out: line({ ok: true }) }), { ok: false, merged: 'unknown', reason: 'the command\'s answer does not say what happened' })
  gives(merge({ out: line({ ok: true, merged: true, head: OTHER }) }), { ok: false, merged: 'unknown', reason: 'the command answered about another pull request or head' })
  gives(merge({ out: line({ ok: true, merged: true, number: 42 }) }), { ok: false, merged: 'unknown', reason: 'the command answered about another pull request or head' })
  gives(merge({ out: 'x'.repeat(2 * 1024 * 1024) }), { ok: false, merged: 'unknown', reason: 'the command said more than 1 MiB' })
  await Promise.all(cases)

  // A command that cannot start has sent nothing, so the approval is tried again. It is there for the read, and gone for the merge.
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const stand = standIn()
  const program = join(stand.dir, 'program')
  symlinkSync(process.execPath, program)
  const going = approvals({ ...stand.setup, command: [program, ...stand.setup.command.slice(1)] })
  stand.says({ read: readAnswer('merge') })
  going.read(41)
  await until(() => going.state(41).read)
  rmSync(program)
  going.merge(41, HEAD, shownAs('merge'))
  const again = await until(() => (going.state(41).merge!.waits || going.state(41).merge!.ended ? going.state(41).merge : undefined))
  assert.equal(again.waits, 'again')
  assert.match(again.reason!, /^the command could not start: .*ENOENT/)
  symlinkSync(process.execPath, program)
  stand.says({ merge: MERGED })
  t.mock.timers.tick(60_000)
  assert.equal((await until(() => (going.state(41).merge!.ended ? going.state(41).merge : undefined))).merged, true)
  rmSync(program)
  going.read(41)
  assert.match((await until(() => going.state(41).read)).failed!, /^the command could not start/)
})

test('at its time limit, 11 minutes for a read and 35 for a merge, the command and its process group are ended', { timeout: 300_000 }, async (t) => {
  const stand = standIn()
  /** The process group of each command that was started, and whether it runs. */
  const commands = new Map<number, boolean>()
  const approve = approvals(stand.setup, { watch: (group, running) => void commands.set(group, running) })
  // Also after a wait that failed, when a timer that would have ended a command was a mocked one and is gone.
  t.after(() => {
    for (const group of commands.keys()) try { process.kill(-group, 'SIGKILL') } catch {}
    return approve.stop()
  })
  const missed = (what: string) => () => `waited 120 s for ${what}; in its place: the page's state is ${JSON.stringify(approve.state(41))}; `
    + `the commands started, by process group: ${[...commands].map(([group, running]) => `${group} ${running ? 'running' : 'ended'}`).join(', ') || 'none'}; `
    + `the process IDs the stand-in wrote: ${stand.pids().map((pid) => `${pid} ${alive(pid) ? 'alive' : 'ended'}`).join(', ') || 'none'}`
  const limit = async (minutes: number, start: () => void, done: () => unknown) => {
    rmSync(join(stand.dir, 'says.json.pids'), { force: true })
    let pids: number[]
    t.mock.timers.enable({ apis: ['setTimeout'] })
    try {
      start()
      await until(() => stand.pids().length === 2, missed(`the command of the ${minutes} min limit and its child to write their process IDs`))
      pids = stand.pids()
      t.mock.timers.tick(minutes * 60_000 - 1)
      for (let n = 0; n < 5; n++) await wait()
      assert.ok(pids.every(alive), 'not before the limit')
      t.mock.timers.tick(1)
      // The command ends on SIGTERM; what it started does not, and gets SIGKILL with it.
      // Once, for the grace after the limit: a tick at each look would let a limit that is much later pass.
      t.mock.timers.tick(3000)
      await until(done, missed(`the page to say the end of the command at its ${minutes} min limit`))
    } finally {
      t.mock.timers.reset()
    }
    await gone(pids, missed(`the processes of the ${minutes} min limit to end`))
  }
  stand.says({ read: { hang: true } })
  await limit(11, () => approve.read(41), () => approve.state(41).read)
  assert.deepEqual(approve.state(41).read, { failed: 'the command did not answer within 11 min' })

  stand.says({ read: readAnswer('merge'), merge: { hang: true, deaf: true } })
  approve.read(41)
  await until(() => approve.state(41).read, missed('the read before the merge to end'))
  await limit(35, () => approve.merge(41, HEAD, shownAs('merge')), () => approve.state(41).merge?.merged)
  assert.deepEqual([approve.state(41).merge!.merged, approve.state(41).merge!.reason], ['unknown', 'the command did not answer within 35 min'])
})

test('what the command leaves in its group is ended, one that left holds up no answer, and a stopped dashboard starts nothing', { timeout: 300_000 }, async (t) => {
  const stand = standIn()
  const file = join(stand.dir, 'approvals.json')
  const approve = approvals(stand.setup, { file })
  for (const leaves of ['group', 'escaped'] as const) {
    rmSync(join(stand.dir, 'says.json.pids'), { force: true })
    stand.says({ read: { ...readAnswer('merge'), leaves } })
    approve.read(41)
    // The 20 s are the promise: what holds the output lives for ten minutes.
    assert.equal((await until(() => approve.state(41).read, () => 'the answer was held up', 20_000)).answer, 'merge', leaves)
    const pids = stand.pids()
    if (leaves === 'group') await gone(pids)
    else process.kill(pids[0]!, 'SIGKILL')
  }
  stand.says({ read: readAnswer('merge'), 'read 42': readAnswer('merge', 42), 'read 43': readAnswer('merge', 43), merge: { hang: true } })
  for (const number of [42, 43]) {
    approve.read(number)
    await until(() => approve.state(number).read)
  }
  approve.merge(42, HEAD, shownAs('merge'))
  approve.merge(43, HEAD, shownAs('merge'))
  await until(() => stand.asked().length === 5)
  await approve.stop()
  await until(() => approve.state(42).merge!.merged === 'unknown')
  assert.equal(approve.state(43).merge!.merged, undefined)
  // Both are there for the next start, the one that ran too.
  assert.equal(approve.takeBack(43, HEAD), 'the dashboard is stopping')
  assert.deepEqual((JSON.parse(readFileSync(file, 'utf8')) as { number: number }[]).map(({ number }) => number), [42, 43])
  assert.deepEqual(approve.read(44), { number: 44 })
  assert.equal(approve.merge(41, HEAD, shownAs('merge')), 'the dashboard is stopping')
  assert.equal(stand.asked().length, 5)
})

/** The command `ui`, on a socket. */
async function ui(t: TestContext, args: string[], home: string, node: string[] = [], env: NodeJS.ProcessEnv = {}, channel = false) {
  const child = spawn(process.execPath, [...node, UI, ...args], { env: { PATH: process.env.PATH, SYSTEM_HOME: home, ...env }, stdio: ['ignore', 'pipe', 'pipe', ...(channel ? ['ipc' as const] : [])] })
  const exited = new Promise<NodeJS.Signals | number | null>((resolve) => child.once('exit', (code, signal) => resolve(signal ?? code)))
  t.after(() => void child.kill('SIGKILL'))
  let errors = ''
  child.stderr!.on('data', (chunk) => (errors += chunk))
  const line = await new Promise<string>((resolve, reject) => {
    createInterface({ input: child.stdout! }).once('line', resolve)
    child.once('close', (code) => reject(new Error(`ui ended with ${code}: ${errors}`)))
  })
  return { child, exited, line }
}

/**
 * For the Node of `ui`: the 2 s between SIGTERM and SIGKILL do not run out within the test. However slow the machine is,
 * a command that is sent SIGTERM then has its time to end on it, and one that is sent SIGKILL first still has none.
 */
const HELD_GRACE = `data:text/javascript,${encodeURIComponent('const later = setTimeout; globalThis.setTimeout = (run, ms, ...args) => later(run, ms === 2000 ? 600_000 : ms, ...args)')}`

test('a server that gets SIGTERM, SIGINT or SIGHUP ends the command and its process group, and then ends by that signal', { timeout: 300_000 }, async (t) => {
  await Promise.all((['SIGTERM', 'SIGINT', 'SIGHUP'] as const).map(async (signal) => {
    const stand = standIn()
    stand.says({ read: { hang: true, tidies: true } })
    const file = join(stand.dir, 'approve.json')
    writeFileSync(file, JSON.stringify(stand.setup))
    const path = join(stand.dir, 'ui.sock')
    // A run that fails leaves none of them behind.
    t.after(() => stand.pids().filter(alive).forEach((pid) => { try { process.kill(pid, 'SIGKILL') } catch {} }))
    const { child, exited } = await ui(t, ['--socket', path, '--allow', LOGIN, '--approve', file], stand.dir, ['--import', HELD_GRACE])
    const page = await client(path)
    await page.press({ do: 'read', number: 41 })
    await until(() => stand.pids().length === 2)
    child.kill(signal)
    assert.equal(await exited, signal)
    await gone(stand.pids())
    // SIGTERM first: on it `approve.ts` ends what it started in groups of its own.
    assert.equal(existsSync(join(stand.dir, 'says.json.term')), true, 'SIGTERM first')
  }))
})

test('approvals go on when the page is stopped and started again: one that ran, one that waited for its turn and one to try again, each with its press; a file that cannot be read is said and stops nothing', { timeout: 300_000 }, async (t) => {
  const stand = standIn()
  t.after(() => stand.pids().filter(alive).forEach((pid) => { try { process.kill(pid, 'SIGKILL') } catch {} }))
  const file = join(stand.dir, 'approve.json')
  writeFileSync(file, JSON.stringify(stand.setup))
  const kept = join(stand.dir, 'ui', 'approvals.json')
  const path = join(stand.dir, 'ui.sock')
  const start = async () => {
    const { child, exited } = await ui(t, ['--socket', path, '--allow', LOGIN, '--approve', file], stand.dir)
    return { ...await client(path), stop: async () => { child.kill('SIGTERM'); await exited } }
  }
  const missing = { ok: false, number: 43, head: HEAD, merged: false, later: true, answer: 'not-yet', reasons: ['missing: a review'], reason: 'the gate answers not-yet' }
  stand.says({ ...Object.fromEntries([41, 42, 43].map((number) => [`read ${number}`, readAnswer('merge', number)])), 'merge 43': { out: line(missing) }, merge: { hang: true, tidies: true } })
  const first = await start()
  const trouble = async () => (await over(path, '/view.json', READER)).body.approve.trouble
  assert.equal(await trouble(), undefined, 'no file is no trouble')
  for (const number of [43, 41, 42]) {
    await first.read(number)
    await first.press({ do: 'merge', number, head: HEAD, shown: shownAs('merge') })
    if (number === 43) await until(async () => (await first.state(43)).merge!.waits)
  }
  await until(() => stand.pids().length === 2)
  const at = new Map((await first.told()).presses.map((one: { number: number; at: string }) => [one.number, one.at]))
  const before = stand.pressed().length
  await first.stop()
  assert.equal(statSync(kept).mode & 0o777, 0o600)

  // GitHub had merged the one that ran.
  const already = 'it was merged already; nothing was sent'
  stand.says({ 'merge 41': { out: line({ ok: true, number: 41, head: HEAD, url: URL_41, merged: true, reason: already }) }, 'merge 42': mergedOf(42), 'merge 43': mergedOf(43) })
  const second = await start()
  for (const number of [41, 42, 43]) assert.equal((await second.ended('merge', number)).merge!.merged, true)
  assert.equal((await second.state(41)).merge!.reason, already)
  assert.deepEqual(stand.pressed().slice(before), [43, 41, 42].map((number) => [number, at.get(number)]))
  assert.deepEqual(JSON.parse(readFileSync(kept, 'utf8')), [])
  await second.stop()

  // One of another repository is not carried out in this one.
  const entry = { number: 41, head: HEAD, url: 'https://github.com/example/other/pull/41', answer: 'merge', reasons: ['met: all'], at: '2026-01-15T10:00:00.000Z' }
  for (const [text, why] of [
    [JSON.stringify([entry]), undefined], ['{', /it is not JSON/], ['{}', /it is not a list of approvals/], ...['number', 'head', 'url', 'answer', 'reasons', 'at'].map((key) => [JSON.stringify([{ ...entry, [key]: undefined }]), /it is not a list of approvals/] as const),
  ] as const) {
    const asked = stand.asked().length
    writeFileSync(kept, text)
    const one = approvals(stand.setup, { file: kept })
    one.start()
    if (why) assert.match(one.told().trouble!, why)
    assert.deepEqual([one.told().presses, one.told().trouble === undefined, stand.asked().length], [[], !why, asked], text)
    await one.stop()
  }
  writeFileSync(kept, '{')
  const third = await start()
  assert.match(await trouble(), /could not be read: it is not JSON/)
  stand.says({ read: readAnswer('merge'), merge: MERGED })
  await third.read()
  await third.press({ do: 'merge', number: 41, head: HEAD, shown: shownAs('merge') })
  assert.equal((await third.ended('merge')).merge!.merged, true)
  // A page whose address is taken goes on with none: the file would say that a merge had begun.
  const waiting = JSON.stringify([{ ...entry, url: URL_41 }])
  await third.stop()
  writeFileSync(kept, waiting)
  // The ended page left its socket there.
  rmSync(path, { force: true })
  const taken = createServer().listen(path)
  t.after(() => taken.close())
  await once(taken, 'listening')
  await assert.rejects(start(), /ui ended with 1/)
  assert.equal(readFileSync(kept, 'utf8'), waiting)
})

test('of two pages on one Host home only the first carries out approvals, the second says why it offers none and leaves the file alone; when the first was killed the second carries out once what still waits', { timeout: 300_000 }, async (t) => {
  const stand = standIn()
  const file = join(stand.dir, 'approve.json')
  writeFileSync(file, JSON.stringify(stand.setup))
  const kept = () => (JSON.parse(readFileSync(join(stand.dir, 'ui', 'approvals.json'), 'utf8')) as { number: number }[]).map(({ number }) => number)
  const start = async (name: string) => {
    const path = join(stand.dir, name)
    const { child, exited } = await ui(t, ['--socket', path, '--allow', LOGIN, '--approve', file], stand.dir)
    const offered = async () => (await over(path, '/view.json', READER)).body.approve as { repository: string; presses: object[]; trouble?: string }
    return { ...await client(path), child, exited, offered }
  }
  stand.says({ ...Object.fromEntries([41, 42].map((number) => [`read ${number}`, readAnswer('merge', number)])), merge: { out: line({ ok: false, merged: false, later: true, reason: 'dev is red' }) } })
  const first = await start('first.sock')
  for (const number of [41, 42]) {
    await first.read(number)
    await first.press({ do: 'merge', number, head: HEAD, shown: shownAs('merge') })
    await until(async () => (await first.state(number)).merge!.reason === 'dev is red')
  }
  // From here on whatever is sent merges.
  stand.says({ read: readAnswer('merge'), 'merge 41': mergedOf(41), 'merge 42': mergedOf(42) })
  const sent = stand.asked().length
  const second = await start('second.sock')
  const { repository, presses, trouble } = await second.offered()
  assert.deepEqual([repository, presses], ['', []])
  assert.match(trouble!, /^Another dashboard page of this Host home carries out the approvals, so this one offers none until that one has ended\.$/)
  for (const press of [{ do: 'read', number: 41 }, { do: 'merge', number: 41, head: HEAD, shown: shownAs('merge') }]) {
    const { status: code, body } = await second.press(press)
    assert.equal(code, 409)
    assert.match(body.refused, /^another dashboard page of this Host home/)
  }
  assert.deepEqual(kept(), [41, 42])
  assert.equal((await first.press({ do: 'take-back', number: 41, head: HEAD })).body.merge.reason, 'the approval was taken back')
  assert.deepEqual([kept(), stand.asked().length], [[42], sent])

  first.child.kill('SIGKILL')
  await first.exited
  assert.equal((await second.ended('merge', 42)).merge!.merged, true)
  assert.deepEqual(stand.asked().slice(sent).map(({ do: verb, number }) => [verb, number]), [['merge', 42]])
  const after = await second.offered()
  assert.deepEqual([after.repository, after.trouble, kept()], ['example/shop', undefined, []])
  assert.deepEqual(readdirSync(join(stand.dir, 'ui')).sort(), ['approvals.json', 'approvals.lock'])
})

test('a merge that is refused for what was not shown after the page was started again shows it, though no read is there, and an approval of another repository stays in the file', { timeout: 300_000 }, async (t) => {
  const stand = standIn()
  const file = join(stand.dir, 'approvals.json')
  const entry = { number: 41, head: HEAD, url: URL_41, answer: 'merge', reasons: ['met: all'], at: '2026-01-15T10:00:00.000Z' }
  const elsewhere = { ...entry, url: 'https://github.com/example/other/pull/41' }
  writeFileSync(file, JSON.stringify([elsewhere, entry]))
  stand.says({ merge: { out: line({ ok: false, number: 41, head: HEAD, merged: false, unshown: true, reason: 'not shown', answer: 'not-yet', reasons: ['missing: a review', 'ask: two'] }), status: 1 } })
  const approve = approvals(stand.setup, { file })
  t.after(() => approve.stop())
  approve.start()
  await until(() => approve.state(41).merge?.ended)
  const { merge, read } = approve.state(41)
  assert.deepEqual([merge!.unshown, merge!.reasons, read], [true, ['missing: a review', 'ask: two'], undefined])
  // That of another repository stays for a page of that one.
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), [elsewhere])
})

test('of an approval whose merge was cut off by the end of the page, one taken back before a try has read what became of it is told as not known; one that only waited, as not sent', { timeout: 300_000 }, async (t) => {
  const stand = standIn()
  const file = join(stand.dir, 'approvals.json')
  stand.says({ ...Object.fromEntries([41, 42, 43].map((number) => [`read ${number}`, readAnswer('merge', number)])), 'merge 41': { out: line({ ok: false, number: 41, head: HEAD, merged: false, later: true }) }, merge: { hang: true } })
  const first = approvals(stand.setup, { file })
  t.after(() => first.stop())
  for (const number of [41, 42, 43]) {
    first.read(number)
    await until(() => first.state(number).read)
    first.merge(number, HEAD, shownAs('merge'))
    if (number === 41) await until(() => first.state(41).merge!.waits)
    // Written before the command has started, for a page that is killed.
    if (number === 42) assert.deepEqual((JSON.parse(readFileSync(file, 'utf8')) as { begun?: true }[]).map(({ begun }) => begun), [undefined, true])
  }
  await until(() => stand.pids().length === 2)
  await first.stop()
  const kept = readFileSync(file, 'utf8')
  // A try that could not read the pull request, or did not start, does not say what the one before the stop did.
  stand.says({ merge: { out: line({ ok: false, merged: 'unknown', later: true, reason: 'could not view' }) } })
  for (const [setup, why] of [[stand.setup, /^could not view$/], [{ ...stand.setup, command: [join(stand.dir, 'none')] as [string] }, /^the command could not start/]] as const) {
    writeFileSync(file, kept)
    const page = approvals(setup, { file })
    t.after(() => page.stop())
    page.start()
    assert.match((await until(() => (page.state(42).merge!.reason ? page.state(42).merge : undefined))).reason!, why)
    assert.equal((page.takeBack(42, HEAD) as State).merge!.merged, 'unknown', `${why}`)
    await page.stop()
  }
  writeFileSync(file, kept)
  // The next start has not come to any of them yet.
  const second = approvals(stand.setup, { file })
  t.after(() => second.stop())
  const taken = [41, 42, 43].map((number) => (second.takeBack(number, HEAD) as State).merge!)
  assert.deepEqual(taken.map(({ merged }) => merged), [false, 'unknown', false])
  assert.match(taken[1]!.reason!, /^the approval was taken back, but its merge had begun/)
})

test('approvals that cannot be written are said and merged all the same, until a write goes well; a file of over 1 MiB is read back', { timeout: 300_000 }, async (t) => {
  const stand = standIn()
  const [folder, gate] = [join(stand.dir, 'ui'), join(stand.dir, 'go')]
  const file = join(folder, 'approvals.json')
  writeFileSync(folder, 'not a folder')
  const reasons = [`ask: ${'x'.repeat(600_000)}`]
  const large = (number: number) => ({ out: line({ ...JSON.parse(readAnswer('ask', number).out), reasons }) })
  stand.says({ 'read 41': large(41), 'read 42': large(42), 'merge 41': { ...mergedOf(41), after: gate }, 'merge 42': mergedOf(42) })
  const approve = approvals(stand.setup, { file })
  t.after(() => approve.stop())
  const press = async (number: number) => {
    approve.read(number)
    approve.merge(number, HEAD, (await until(() => approve.state(number).read)).shown!)
  }
  await press(41)
  assert.match(approve.told().trouble!, /^The approvals that wait could not be written: the file cannot be written \(E[A-Z]+\)\./)
  rmSync(folder)
  await press(42)
  assert.equal(approve.told().trouble, undefined)
  assert.ok(statSync(file).size > 1024 * 1024)
  const copy = join(stand.dir, 'approvals.json')
  copyFileSync(file, copy)
  const other = approvals(stand.setup, { file: copy })
  t.after(() => other.stop())
  assert.deepEqual([other.told().trouble, other.told().presses.map(({ number }) => number)], [undefined, [41, 42]])
  writeFileSync(gate, '')
  await until(() => approve.state(42).merge!.merged)
  assert.equal(approve.state(41).merge!.merged, true)
})

test('a page that could not reach the file goes on with its own approvals; while another page has the file it writes and sends nothing and can still take them back; when that one has ended it joins the two and sends what waits, also when a take-back is what gets the file', { timeout: 300_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const stand = standIn()
  const folder = join(stand.dir, 'ui')
  const file = join(folder, 'approvals.json')
  const held = () => (JSON.parse(readFileSync(file, 'utf8')) as { number: number }[]).map(({ number }) => number)
  let clock = Date.parse('2026-01-15T10:00:00.000Z')
  const start = (at = file) => {
    const page = approvals(stand.setup, { file: at, now: () => clock })
    t.after(() => page.stop())
    return page
  }
  const reads = (head: string) => stand.says({ ...Object.fromEntries([41, 42, 43, 44, 45, 46, 47, 48].map((number) => [`read ${number}`, { out: line({ ...JSON.parse(readAnswer('merge', number).out), head: [45, 47, 48].includes(number) ? head : HEAD }) }])), merge: { out: line({ ok: false, merged: false, later: true }) } })
  reads(OTHER)
  const press = async (page: ReturnType<typeof approvals>, number: number) => {
    page.read(number)
    const { head } = (await until(() => page.state(number).read))
    page.merge(number, head!, shownAs('merge'))
    await until(() => page.state(number).merge!.waits === 'again')
  }
  // No file can be a lock where a directory stands.
  mkdirSync(join(folder, 'approvals.lock'), { recursive: true })
  writeFileSync(file, JSON.stringify([40, 45, 48].map((number) => ({ number, head: HEAD, url: `https://github.com/example/shop/pull/${number}`, answer: 'merge', reasons: ['met: all'], at: new Date(clock - 1000).toISOString() }))))
  const cut = start()
  assert.match(cut.told().trouble!, /could not be written: their lock cannot be taken \(.*Until then those that the file holds from before are neither shown nor carried out\./)
  for (const number of [41, 43, 44, 45, 46, 47, 48]) await press(cut, number)
  const sent = () => stand.pressed().filter(([number, at]) => number === 43 && at === '2026-01-15T10:00:00.000Z').length
  assert.equal(sent(), 1)
  cut.takeBack(44, HEAD)
  cut.takeBack(48, OTHER)
  rmdirSync(join(folder, 'approvals.lock'))
  clock += 1000
  reads(HEAD)
  const holder = start()
  // 44 is approved again there, after it was taken back here.
  for (const number of [41, 42, 44, 47]) await press(holder, number)
  t.mock.timers.tick(60_000)
  await until(() => [40, 41, 42, 44, 45, 47, 48].every((number) => holder.state(number).merge!.waits === 'again'))
  assert.deepEqual([held(), sent()], [[40, 45, 48, 41, 42, 44, 47], 1])
  assert.match(cut.told().trouble!, /The approvals that wait could not be written: another dashboard page/)
  assert.doesNotMatch(cut.told().trouble!, /neither shown nor carried out/)
  // The browser offers the way to take one back only in the repository that is named.
  const { waits, reason } = cut.state(43).merge!
  assert.deepEqual([cut.repository, waits], ['example/shop', 'again'])
  assert.match(reason!, /^another dashboard page of this Host home/)
  assert.equal((cut.takeBack(41, HEAD) as State).merge!.merged, false)
  // An end is told for 30 minutes, and holds after them.
  clock += 31 * 60_000
  assert.deepEqual(cut.told().presses.map(({ number }) => number), [43, 45, 46, 47])
  await holder.stop()
  // Before the next try for the file: this gets it, and what waits is sent without another press or timer.
  assert.equal((cut.takeBack(46, HEAD) as State).merge!.merged, false)
  await until(() => sent() === 2, () => `43 was sent ${sent()} times`, 30_000)
  // The one that both had was taken back here; of two heads both wait.
  assert.deepEqual([held().sort(), cut.told().trouble, cut.state(41).merge!.merged], [[40, 42, 43, 44, 45, 45, 47, 47, 48], undefined, false])
  // The dialog has the one that waits, and of two the later one, which can then be taken back.
  assert.deepEqual([44, 45, 47, 48].map((number) => [cut.state(number).merge!.head, cut.state(number).merge!.ended]), [[HEAD, undefined], [OTHER, undefined], [HEAD, undefined], [HEAD, undefined]])

  // A page that was stopped while it waited for the file does not take it.
  const late = start()
  await late.stop()
  await cut.stop()
  t.mock.timers.tick(60_000)
  const last = start()
  assert.equal(last.repository, 'example/shop')
  // One whose own are all over offers no Review while another page has the file.
  const lock = join(stand.dir, 'other', 'approvals.lock')
  mkdirSync(lock, { recursive: true })
  const mine = start(join(stand.dir, 'other', 'approvals.json'))
  await press(mine, 41)
  rmdirSync(lock)
  start(join(stand.dir, 'other', 'approvals.json'))
  t.mock.timers.tick(60_000)
  assert.equal(mine.repository, 'example/shop')
  await until(() => mine.state(41).merge!.waits === 'again')
  mine.takeBack(41, HEAD)
  assert.equal(mine.repository, '')
  // The end of a merge that answered as the page stopped is in the file before the lock is free.
  stand.says({ merge: { out: line({ ok: false, merged: false, later: true }) }, 'merge 42': { ...mergedOf(42), hang: true } })
  last.start()
  await until(() => stand.pids().length === 2)
  await last.stop()
  assert.equal(held().includes(42), false)
})

test('an approval that ended or was taken back while the file cannot be written is said to be tried again by a page that starts or takes over, until the page has written the file, each minute or at its stop', { timeout: 300_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const by of ['a minute', 'the stop']) {
    const stand = standIn()
    const [folder, away] = [join(stand.dir, 'ui'), join(stand.dir, 'away')]
    const file = join(folder, 'approvals.json')
    const held = () => (JSON.parse(readFileSync(file, 'utf8')) as { number: number }[]).map(({ number }) => number)
    stand.says({ read: readAnswer('merge'), 'read 42': readAnswer('merge', 42), merge: { out: line({ ok: false, merged: false, later: true }) }, 'merge 42': { hang: true } })
    const approve = approvals(stand.setup, { file })
    t.after(() => approve.stop())
    for (const number of [41, 42]) {
      approve.read(number)
      await until(() => approve.state(number).read)
      approve.merge(number, HEAD, shownAs('merge'))
      if (number === 41) await until(() => approve.state(41).merge!.waits)
    }
    await until(() => stand.pids().length === 2)
    renameSync(folder, away)
    writeFileSync(folder, 'not a folder')
    const { merge } = approve.takeBack(41, HEAD) as State
    assert.deepEqual([merge!.merged, merge!.reason], [false, 'the approval was taken back'])
    const why = /could not be written: the file cannot be written \(E[A-Z]+\)\. .*A page that starts or takes over before that would try this approval again\.$/
    assert.match(merge!.unkept ?? '', why)
    // Not of one that is no longer over: the one whose merge runs is to be tried again.
    assert.match(approve.told().trouble!, /would try again what is over: the approval of PR 41\.$/)
    // Still not to be written.
    t.mock.timers.tick(60_000)
    assert.match(approve.state(41).merge!.unkept ?? '', why)
    rmSync(folder)
    renameSync(away, folder)
    assert.deepEqual(held(), [41, 42])
    if (by === 'a minute') {
      t.mock.timers.tick(60_000)
      assert.deepEqual([held(), approve.told().trouble, approve.state(41).merge!.unkept], [[42], undefined, undefined])
    }
    await approve.stop()
    // The one that the stop cut off goes on.
    assert.deepEqual(held(), [42], by)
    const sent = stand.asked().length
    stand.says({ merge: MERGED, 'merge 42': mergedOf(42) })
    const next = approvals(stand.setup, { file })
    t.after(() => next.stop())
    next.start()
    await until(() => next.state(42).merge!.ended)
    assert.deepEqual(stand.asked().slice(sent).map(({ number }) => number), [42], by)
  }
})

test('a server that ends on an error after it listens first ends the command and its process group', { timeout: 300_000 }, async (t) => {
  const stand = standIn()
  stand.says({ read: { hang: true } })
  // A run that fails leaves none of them behind.
  let started: number[] = []
  t.after(() => started.forEach((pid) => { try { process.kill(pid, 'SIGKILL') } catch {} }))
  const file = join(stand.dir, 'approve.json')
  writeFileSync(file, JSON.stringify(stand.setup))
  const path = join(stand.dir, 'ui.sock')
  // Loaded into the page's process: SIGUSR2 makes the listening server report an error, as a failed accept does.
  const failing = `import { Server } from 'node:net'
    const listen = Server.prototype.listen
    Server.prototype.listen = function (...args) {
      process.once('SIGUSR2', () => this.emit('error', new Error('made-up failure')))
      return listen.apply(this, args)
    }`
  const { child, exited } = await ui(t, ['--socket', path, '--allow', LOGIN, '--approve', file], stand.dir, ['--import', `data:text/javascript,${encodeURIComponent(failing)}`])
  const page = await client(path)
  await page.press({ do: 'read', number: 41 })
  await until(() => stand.pids().length === 2)
  started = stand.pids()
  child.kill('SIGUSR2')
  assert.equal(await exited, 1)
  await gone(stand.pids())
})

test('--approve needs --socket, --allow and a file that is right, and the row\'s command a login and a socket or a port of Linux, else the page does not start and says why', { timeout: 300_000 }, async (t) => {
  const stand = standIn()
  const file = join(stand.dir, 'approve.json')
  writeFileSync(file, JSON.stringify(stand.setup))
  const path = join(stand.dir, 'ui.sock')
  const start = (args: string[]) => ui(t, args, stand.dir)
  const refused = /ended with 2: ui: --approve needs --socket and --allow/
  // The row gives its command in the environment, with a channel to the page.
  const given = { SYSTEM_UI_APPROVE: JSON.stringify(stand.setup) }
  const row = (args: string[], node: string[] = []) => ui(t, args, stand.dir, node, given, true)
  const unfit = /ended with 2: ui: the command of the row needs --allow, and --socket or a port on Linux/
  const darwin = `data:text/javascript,${encodeURIComponent("Object.defineProperty(process, 'platform', { value: 'darwin' })")}`
  await Promise.all([
    assert.rejects(start(['--port', '0', '--approve', file]), refused),
    // Also on Linux: by hand the address does not go with the page.
    assert.rejects(start(['--port', '0', '--allow', LOGIN, '--approve', file]), refused),
    assert.rejects(row(['--port', '0']), unfit),
    assert.rejects(row(['--port', '0', '--allow', LOGIN], ['--import', darwin]), unfit),
    assert.rejects(start(['--socket', path, '--approve', file]), /ended with 2: ui: --socket needs --allow/),
    assert.rejects(start(['--socket', path, '--allow', LOGIN, '--approve', '']), /ended with 2: ui: --approve needs a file/),
  ])
  if (process.platform === 'linux') {
    const button = async ({ line }: { line: string }) => ((await (await fetch(`${line.slice('ui: '.length)}view.json`, { headers: { 'Tailscale-User-Login': LOGIN } })).json()) as { approve?: object }).approve !== undefined
    assert.equal(await button(await row(['--port', '0', '--allow', LOGIN])), true)
    // Without a channel no row gave it, and the page has no button.
    assert.equal(await button(await ui(t, ['--port', '0', '--allow', LOGIN], stand.dir, [], given)), false)
  }
  writeFileSync(file, '{}')
  await assert.rejects(start(['--socket', path, '--allow', LOGIN, '--approve', file]), /ended with 2: ui: the file of --approve is refused: repository is not/)
  assert.equal(existsSync(path), false)

  const good = { repository: 'example/shop', command: ['ssh', 'host'] }
  const wrong: [string, RegExp][] = [
    ['{', /it is not JSON/],
    ['[]', /it is not an object/],
    [JSON.stringify({ ...good, extra: 1 }), /a field that is not/],
    ['{"repository":"a/b","command":["x"],"command":["y"]}', /a key stands twice/],
    [JSON.stringify({ ...good, repository: 'shop' }), /repository is not/],
    [JSON.stringify({ ...good, repository: 'https://github.com/a/b' }), /repository is not/],
    [JSON.stringify({ ...good, command: 'ssh host' }), /command is not/],
    [JSON.stringify({ ...good, command: [] }), /command is not/],
    [JSON.stringify({ ...good, command: [''] }), /command is not/],
    [JSON.stringify({ ...good, command: ['ssh', 1] }), /command is not/],
    [JSON.stringify({ ...good, command: ['ssh', '\0'] }), /command is not/],
  ]
  for (const [text, why] of wrong) {
    writeFileSync(file, text)
    assert.throws(() => readSetup(file), why, text)
  }
  assert.throws(() => readSetup(join(stand.dir, 'none')), /there is no such file/)
  writeFileSync(file, JSON.stringify(good))
  assert.deepEqual(readSetup(file), good)
})

test('an exception in a request is answered with 500 and logged by its name and route alone, and the page and its merge go on', { timeout: 300_000 }, async (t) => {
  const stand = standIn()
  const gate = join(stand.dir, 'go')
  stand.says({ read: readAnswer('merge'), merge: { ...MERGED, after: gate } })
  const file = join(stand.dir, 'approve.json')
  writeFileSync(file, JSON.stringify(stand.setup))
  const path = join(stand.dir, 'ui.sock')
  // Loaded into the page's process: an answer fails once, before it begins or after, where the query says so.
  const failing = `import { ServerResponse } from 'node:http'
    for (const name of ['writeHead', 'end']) {
      const real = ServerResponse.prototype[name]
      ServerResponse.prototype[name] = function (...args) {
        if (this.req.url.endsWith('fail=' + name) && !this.failed) {
          this.failed = true
          throw new RangeError('made-up secret')
        }
        return real.apply(this, args)
      }
    }`
  const { child } = await ui(t, ['--socket', path, '--allow', LOGIN, '--approve', file], stand.dir, ['--import', `data:text/javascript,${encodeURIComponent(failing)}`])
  let log = ''
  child.stderr!.on('data', (chunk) => (log += chunk))
  const page = await client(path)
  await page.read()
  await page.press({ do: 'merge', number: 41, head: HEAD, shown: shownAs('merge') })
  await until(() => stand.asked().some((one) => one.do === 'merge'))

  const fail = (url: string, method?: string) => over(path, url, method ? WRITER : READER, method, method && '{}').catch((error: Error) => error.message)
  assert.deepEqual(await fail('/view.json?fail=writeHead'), { status: 500, body: 'The page could not answer.\n' })
  assert.deepEqual(await fail('/approve?fail=writeHead', 'POST'), { status: 500, body: 'The page could not answer.\n' })
  assert.deepEqual(await fail('/a-secret?fail=writeHead'), { status: 500, body: 'The page could not answer.\n' })
  assert.deepEqual(await fail('/answer.json?fail=writeHead'), { status: 500, body: 'The page could not answer.\n' })
  // One that has begun is ended as it is.
  assert.deepEqual(await fail('/?fail=end'), { status: 200, body: '' })
  await until(() => log.split('\n').length > 5, () => log)
  assert.equal(log, 'ui: RangeError in /view.json\nui: RangeError in /approve\nui: RangeError in another route\nui: RangeError in /answer.json\nui: RangeError in /\n')

  assert.equal((await page.state()).merge!.merged, undefined)
  writeFileSync(gate, '')
  assert.equal((await page.ended('merge')).merge!.merged, true)
})
