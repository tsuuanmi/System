/**
 * The sign-in of a website Account on the page: presses on a server with a Host home of its own, a stand-in of muse-cli that
 * tells one person from another by the made-up cookie, and stand-ins of the two websites that are asked over HTTP.
 */
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { createLogins } from '../src/logins.ts'
import type { Options } from '../src/server.ts'
import { status, workerList } from './support/answers.ts'
import { answered, ask, linux, LOGIN, nowhere, READER, refusals, served, WRITER } from './support/press.ts'

const UI = join(import.meta.dirname, '..', 'bin', 'ui.ts')
const T0 = '2026-01-15T09:00:00.000Z'
const COOKIE = (who: string) => `hatch_sess=made-up-session-of-${who}; datr=made-up-device`
/** Answers `status` by the login in its private home, and writes down what it was given. A refusal quotes the login, as an error can. */
const MUSE = `#!${process.execPath}
const fs = require('node:fs'), path = require('node:path')
const home = process.env.HOME, file = path.join(home, '.config', 'muse-cli', 'cookies.txt')
const cookie = fs.readFileSync(file, 'utf8').trim(), mode = (one) => (fs.statSync(one).mode & 0o777).toString(8)
fs.appendFileSync(path.join(__dirname, 'calls'), JSON.stringify({ argv: process.argv.slice(2), env: process.env, home, modes: [mode(home), mode(file)] }) + '\\n')
const who = /session-of-([\\w-]+)/.exec(cookie)?.[1]
if (who === 'refused') { console.error('GET api/session -> 401 for ' + cookie); process.exit(2) }
if (who === 'denied') { console.error('auth error: auth/check -> 403 for ' + cookie); process.exit(2) }
if (who === 'unserved') { console.error('auth error: hatch/token -> 503 <html><body>connect timed out for ' + cookie); process.exit(2) }
if (who === 'broken') { console.error('no route for ' + cookie); process.exit(1) }
if (who === 'slow') setTimeout(() => {}, 120_000)
else console.log(JSON.stringify({ vm_id: 'vm-of-' + who.replace(/-again$/, '') }))
`

const SETTINGS = (command: string) => `- id: muse-website
  config:
    accounts:
      - { ref: muse-website/1, cookiesRef: MUSE_1, command: ${command} }
      - { ref: muse-website/2, cookiesRef: MUSE_2, command: ${command} }
      - { ref: muse-website/3, cookiesRef: MUSE_3, command: ${command}-gone }
- id: chatgpt-website
  config:
    accounts:
      - { ref: chatgpt-website/1, cookiesRef: CHATGPT_1, userAgent: made-up agent, email: one@example.com }
      - { ref: chatgpt-website/2, cookiesRef: CHATGPT_2, userAgent: made-up agent, email: two@example.com }
      - { ref: chatgpt-website/3, cookiesRef: CHATGPT_3, userAgent: made-up agent }
- id: gemini-website
  config:
    accounts:
      - { ref: gemini-website/1, cookiesRef: GEMINI_1 }
      - { ref: gemini-website/2, cookiesRef: GEMINI_2 }
      - { ref: gemini-website/3, cookiesRef: GEMINI_3, email: 3@example.com, machine: { name: far, ssh: far.example, checkout: /made-up, node: /made-up } }
      - { ref: gemini-website/4, cookiesRef: GEMINI_4, email: 4@example.com, unknown: made-up }
`
const STORED = `# mine
version: 1
refs:
  # the first
  MUSE_1: ${COOKIE('old')} # kept beside
  CLAUDE_TOKEN: 'made-up: token'

  MUSE_2: ${COOKIE('second')}
  GEMINI_2: who=two@example.com
`

/** A Host home with stored logins, and a page on it. `sent` are the Cookie headers that the two HTTP websites got. */
async function site(t: TestContext, options: Partial<Options> = {}, step?: () => void) {
  const home = mkdtempSync(join(tmpdir(), 'system-ui-l-'))
  const before = process.env.SYSTEM_HOME
  process.env.SYSTEM_HOME = home
  t.after(() => {
    if (before === undefined) delete process.env.SYSTEM_HOME
    else process.env.SYSTEM_HOME = before
    rmSync(home, { recursive: true, force: true })
  })
  mkdirSync(join(home, 'bin'))
  const command = join(home, 'bin', 'muse-cli')
  writeFileSync(command, MUSE, { mode: 0o755 })
  writeFileSync(join(home, 'cordis.patch.yml'), SETTINGS(command))
  const file = join(home, '.credentials.yaml')
  writeFileSync(file, STORED, { mode: 0o600 })
  const sent: string[] = []
  // Each says the email that the cookie `who` holds, ChatGPT none for `nobody`; without that cookie the login is refused.
  const http = (async (url: string, { headers }: { headers: Record<string, string> }) => {
    sent.push(headers.Cookie!)
    const who = /(?:^|; )who=([^;]*)/.exec(headers.Cookie!)?.[1]
    if (who === 'down') throw new TypeError(`fetch failed for ${headers.Cookie}`)
    if (url.startsWith('https://gemini.google.com/'))
      return new Response(who ? `<script>window.WIZ_global_data = ${JSON.stringify({ oPEP7c: who })};</script>` : '<html></html>')
    return Response.json(who ? { accessToken: 'made-up', user: who === 'nobody' ? {} : { email: who } } : {})
  }) as unknown as typeof fetch
  const logins = createLogins(home, { http, now: () => Date.parse(T0), ...(step ? { step } : {}) })
  const { port } = await served(t, { logins, ...options })
  const view = async () => (await ask(port, '/view.json', READER)).body
  const token: string = (await view()).logins
  const press = (ref: string, login: string, more: object = {}, headers: object = WRITER) =>
    ask(port, '/login', headers as never, JSON.stringify({ token, ref, login, ...more }))
  const calls = (): any[] =>
    existsSync(join(home, 'bin', 'calls'))
      ? readFileSync(join(home, 'bin', 'calls'), 'utf8')
          .split('\n')
          .slice(0, -1)
          .map((line) => JSON.parse(line))
      : []
  return {
    home,
    file,
    port,
    token,
    press,
    calls,
    sent,
    view,
    logins,
    text: () => readFileSync(file, 'utf8'),
    kept: () => readFileSync(join(home, 'ui', 'logins.json'), 'utf8'),
  }
}
const homes = (home: string) => readdirSync(home).filter((name) => name.startsWith('system-muse-'))

test(
  'a login that the website takes replaces that one entry and leaves every other byte, and one that is refused, unanswered, unreadable or too long changes nothing and is told apart',
  linux,
  async (t) => {
    let meanwhile = () => {}
    // Of the Host only `worker.list` is asked in a check, just before the write.
    let asked = () => {}
    const open = () => ({ ...nowhere(), ask: async (op: string) => (op === 'worker.list' && asked(), answered(op)) })
    const { home, file, press, text, calls } = await site(t, { open: open as never }, () => meanwhile())
    for (const [login, why, code = 422] of [
      [COOKIE('refused'), /^muse\.ai refused this login\./],
      [COOKIE('broken'), /^muse\.ai did not answer the check\./],
      [COOKIE('denied'), /^muse\.ai refused this login\./],
      [COOKIE('unserved'), /^muse\.ai did not answer the check\./],
      ['hello', /^That text holds no cookie\.$/],
      ['', /^That text holds no cookie\.$/],
      [`a=${'x'.repeat(300_000)}`, /^That text is too long: /, 400],
    ] as const) {
      const answer = await press('muse-website/1', login)
      assert.deepEqual([answer.status, why.test(answer.body.refused)], [code, true], JSON.stringify(answer.body))
      assert.doesNotMatch(JSON.stringify(answer.body), /made-up/)
    }
    // What is at fault here is not told as the website's silence, which would pass.
    const path = process.env.PATH
    t.after(() => void (process.env.PATH = path))
    process.env.PATH = `${join(home, 'bin')}:${path}`
    writeFileSync(join(home, 'bin', 'ssh'), '#!/bin/sh\nexit 255\n', { mode: 0o755 })
    for (const [ref, login, why] of [
      ['muse-website/3', COOKIE('new'), 'muse-cli'],
      ['gemini-website/3', 'who=3@example.com', 'machine'],
      ['gemini-website/4', 'who=4@example.com', 'machine'],
    ] as const)
      assert.deepEqual((await press(ref, login)).body, { refused: `The check could not be made: look at the ${why} and the settings of this Account.` })
    assert.equal((await press('muse-website/9', COOKIE('new'))).status, 422)
    assert.equal((await press('codex/1', COOKIE('new'))).status, 422)
    assert.equal(text(), STORED)
    assert.equal(existsSync(join(home, 'ui', 'logins.json')), false)

    // The minute of a check ends while the website is asked, and while the Host is.
    let minute: AbortController | undefined
    const timeout = AbortSignal.timeout
    const limited = t.mock.method(AbortSignal, 'timeout', (ms: number) =>
      ms === 60_000 ? (minute = new AbortController()).signal : timeout.call(AbortSignal, ms),
    )
    const before = calls().length
    const slow = press('muse-website/1', COOKIE('slow'))
    for (const end = Date.now() + 20_000; calls().length === before && Date.now() < end; ) await new Promise((done) => setTimeout(done, 20))
    assert.ok(minute, 'a check has a minute')
    minute.abort()
    assert.match((await slow).body.refused, /did not answer the check/)
    asked = () => minute!.abort()
    assert.match((await press('muse-website/1', COOKIE('new'))).body.refused, /did not answer the check/)
    asked = () => {}
    limited.mock.restore()
    assert.deepEqual([text(), homes(home)], [STORED, []])

    // An entry that another one repeats by an alias: the edit would change both.
    const tied = STORED.replace('MUSE_1: ', 'MUSE_1: &one ').replace(/GEMINI_2: .*/, 'GEMINI_2: *one')
    writeFileSync(file, tied)
    assert.match((await press('muse-website/1', COOKIE('new'))).body.refused, /change it by hand/)
    assert.equal(text(), tied)
    writeFileSync(file, STORED)

    // Somebody else stores another entry between the read of the file and its write.
    const theirs = STORED.replace('made-up: token', 'made-up: other')
    meanwhile = () => writeFileSync(file, theirs)
    const crossed = await press('muse-website/1', COOKIE('new'))
    assert.deepEqual([crossed.status, /press Check again/.test(crossed.body.refused), text()], [422, true, theirs])
    meanwhile = () => {}

    chmodSync(file, 0o640)
    const good = await press('muse-website/1', COOKIE('new'))
    assert.deepEqual([good.status, good.body], [200, { said: 'Signed in. The next Work uses it.', at: T0 }])
    assert.equal(text(), theirs.replace('session-of-old', 'session-of-new'))
    assert.equal(statSync(file).mode & 0o777, 0o600)
    assert.deepEqual(
      readdirSync(home).filter((name) => name.endsWith('.tmp')),
      [],
    )

    // The login was in the private home alone: in no argument and no variable, and the home is gone.
    assert.ok(calls().length >= 4)
    for (const { argv, env, home: own, modes } of calls()) {
      assert.deepEqual([argv, modes, own.startsWith(join(home, 'system-muse-'))], [['status'], ['700', '600'], true])
      assert.doesNotMatch(JSON.stringify(env), /made-up/)
    }
    assert.deepEqual(homes(home), [])
  },
)

test('a request as cURL and the Cookie header give one Cookie header, and a request to another site or any other text is told', linux, async (t) => {
  const { press, sent, text } = await site(t)
  const cookies = `who=one@example.com; q="a\\b"; s=it's`
  const url = 'https://chatgpt.com/backend-api/me'
  // As the browser writes it for `cmd`: each of these signs has a caret before it.
  const cmd = (value: string) =>
    `^"${value
      .replace(/\\/g, '\\\\')
      .replace(/"/g, '\\"')
      .replace(/[^a-zA-Z0-9\s_\-:=+~'/.',?;()*`]/g, '^$&')}^"`
  const bash = cookies.replaceAll("'", "'\\''")
  const forms: Record<string, string> = {
    'the value': cookies,
    'the header': `Cookie: ${cookies}\n`,
    'cURL with -H': `curl '${url}' \\\n  -H 'accept: */*' \\\n  -H 'cookie: ${bash}' \\\n  -H 'referer: https://other.example/' --compressed`,
    'cURL with -b': `curl '${url}' \\\n  -X 'POST' \\\n  -b '${bash}' \\\n  --data-raw 'https://other.example/'`,
    'cURL with --cookie and escapes': `curl --cookie $'${cookies.replaceAll('\\', '\\\\').replaceAll("'", "\\'").replace('@', '\\u0040')}' "${url}"`,
    'cURL of Windows': `curl ${cmd(url)} ^\r\n  -H ${cmd('accept: */*')} ^\r\n  -b ${cmd(cookies)} ^\r\n  --compressed`,
    'cURL of Windows with -H': `curl.exe ${cmd(url)} ^\n  -H ${cmd(`Cookie: ${cookies}`)}`,
    // Longer than any other write may be, as a request with all that a browser sends is.
    'cURL of many bytes': `curl '${url}' -H 'x-made-up: ${'x'.repeat(100_000)}' -b '${bash}'`,
    'all requests of a page as cURL': `curl 'https://other.example/' -b 'far=1' ;\ncurl '${url}' -b '${bash}' ;\ncurl 'https://other.example/2' \\\n  -b 'far=2'`,
    'all requests as cURL of Windows': `curl ${cmd(url)} ^\r\n  -b ${cmd(cookies)} &\r\ncurl ${cmd('https://other.example/')} ^\r\n  -b ${cmd('far=1')}`,
  }
  for (const [form, login] of Object.entries(forms)) {
    sent.length = 0
    const answer = await press('chatgpt-website/1', login)
    assert.deepEqual([answer.status, sent[0]], [200, cookies], `${form}: ${JSON.stringify(answer.body)}`)
  }
  const stored = text()
  sent.length = 0
  for (const [login, why] of [
    [`curl 'https://other.example/' -b '${bash}'`, /another site/],
    [`curl 'https://notchatgpt.com/' -b '${bash}'`, /another site/],
    [`curl '${url}' -H 'accept: */*'`, /no cookie/],
    [`curl '${url}' -b 'who=made-up`, /not whole/],
    // JSON and a cookie file are no login: a piece of each of these reads as a pair of a header.
    ['{"cookies": {"who": "made-up"}}', /^That text holds no cookie\.$/],
    ['[{"name":"who","value":"made-up=="}]', /^That text holds no cookie\.$/],
    ['{"who":"made-up=="}', /^That text holds no cookie\.$/],
    ['# Netscape HTTP Cookie File\n.chatgpt.com\tTRUE\t/\tTRUE\t0\twho\tmade-up', /^That text holds no cookie\.$/],
    ['#made=up\n.chatgpt.com\tTRUE\t/\tTRUE\t0\twho\tmade-up', /^That text holds no cookie\.$/],
    ['$session = New-Object made-up; a=b', /no cookie/],
    ['who=made-up\u2026', /character/],
  ] as const) {
    const answer = await press('chatgpt-website/1', login)
    assert.deepEqual([answer.status, why.test(answer.body.refused), /made-up/.test(answer.body.refused)], [422, true, false], login)
  }
  assert.deepEqual([sent, text()], [[], stored])
})

test('a login of another person is not stored, by the email that the website gives or for Muse by whom it names', linux, async (t) => {
  let meanwhile = () => {}
  const { press, text, kept, logins } = await site(t, {}, () => meanwhile())
  const refused = async (ref: string, login: string, why: RegExp) => {
    const before = text()
    const answer = await press(ref, login)
    assert.deepEqual([answer.status, why.test(answer.body.refused), text()], [422, true, before], `${ref} ${JSON.stringify(answer.body)}`)
  }
  const taken = async (ref: string, login: string) => {
    const answer = await press(ref, login)
    assert.equal(answer.status, 200, `${ref} ${JSON.stringify(answer.body)}`)
    return answer.body.said
  }
  await refused('chatgpt-website/1', 'who=three@example.com', /another email than this Account/)
  await refused('chatgpt-website/1', 'who=nobody', /did not say whose login/)
  await refused('chatgpt-website/1', 'who=down', /did not answer/)
  await refused('chatgpt-website/1', 'other=x', /refused this login/)
  // No email is declared for the third, nor for either of Gemini, whose other Account is asked with its stored login.
  await refused('chatgpt-website/3', 'who=t**@example.com', /login of chatgpt-website\/2/)
  await refused('gemini-website/1', 'who=two@example.com', /login of gemini-website\/2/)
  await taken('chatgpt-website/1', 'who=o**@example.com')
  await taken('chatgpt-website/3', 'who=three@example.com')
  await taken('gemini-website/1', 'who=one@example.com')

  await refused('muse-website/1', COOKIE('second-again'), /login of muse-website\/2/)
  assert.equal(await taken('muse-website/1', COOKIE('first')), 'Signed in. The next Work uses it.')
  assert.equal(await taken('muse-website/1', COOKIE('first-again')), 'Signed in. The next Work uses it.')
  assert.equal(await taken('muse-website/1', COOKIE('third')), 'Signed in, as another person than before. The next Work uses it.')
  // The stored login of the first is refused now, and the hash of the check before says whose it is.
  writeFileSync(join(process.env.SYSTEM_HOME!, '.credentials.yaml'), text().replace('session-of-third', 'session-of-refused'))
  await refused('muse-website/2', COOKIE('third-again'), /login of muse-website\/1/)
  assert.doesNotMatch(kept(), /made-up|vm-of|@/)

  // The Host says of the second that it works while the first is checked: that stays said.
  await taken('muse-website/2', COOKIE('second'))
  const rest = () => JSON.parse(kept())['muse-website/2'].rest
  assert.equal(rest(), '')
  meanwhile = () => void logins.shown({ at: '2026-01-15T10:00:00.000Z', accounts: [{ ref: 'muse-website/2' }], signedOut: [] } as never)
  await taken('muse-website/1', COOKIE('first'))
  assert.equal(rest(), undefined)
})

test('another Account whose check hangs is compared by what is remembered of it, within the time that the press can spare, and a stop ends its question', {
  ...linux,
  timeout: 60_000,
}, async (t) => {
  const { home, file, press, text, kept, calls, logins } = await site(t)
  const second = (who: string) => writeFileSync(file, text().replace(/MUSE_2: .*/, `MUSE_2: ${COOKIE(who)}`))
  // Each limit ends by hand. `spent` is what the check of the pasted login took of the minute.
  let limits: { ms: number; end: AbortController }[] = []
  let [late, spent] = [0, 0]
  // Whole milliseconds, so that no sum of them is rounded.
  const began = Math.floor(performance.now())
  t.mock.method(performance, 'now', () => began + late)
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    const end = new AbortController()
    limits.push({ ms, end })
    if (ms === 60_000) late += spent
    return end.signal
  })
  /** A press on the first, and `act` once the second is asked and hangs. */
  const hanging = async (login: string, act: () => unknown) => {
    limits = []
    const before = calls().length
    const answer = press('muse-website/1', login)
    for (const end = Date.now() + 20_000; calls().length < before + 2 && Date.now() < end; ) await new Promise((done) => setTimeout(done, 20))
    assert.equal(calls().length, before + 2, 'the second is asked')
    await act()
    return answer
  }
  const lastLimit = () => limits.at(-1)!.end.abort()

  second('slow')
  const stopped = await hanging(COOKIE('new'), () => logins.stop())
  assert.deepEqual([stopped.status, /session-of-old/.test(text()), homes(home)], [422, true, []])

  // Nothing is remembered of the second yet.
  for (const [took, others, login] of [
    [0, 54_000, 'new'],
    // One that answers as slowly as the pasted login did is still heard.
    [25_000, 29_000, 'newer'],
    [50_000, 5_000, 'newest'],
  ] as const) {
    spent = took
    const good = await hanging(COOKIE(login), lastLimit)
    assert.equal(good.status, 200, JSON.stringify(good.body))
    assert.match(text(), new RegExp(`MUSE_1: .*session-of-${login};`))
    assert.deepEqual(homes(home), [])
    assert.deepEqual(
      limits.map(({ ms }) => ms),
      [60_000, others],
    )
  }

  spent = 0
  second('second')
  assert.equal((await press('muse-website/1', COOKIE('first'))).status, 200)
  second('slow')
  const before = [text(), kept()]
  const answer = await hanging(COOKIE('second-again'), lastLimit)
  assert.deepEqual([answer.status, answer.body], [422, { refused: 'That is the login of muse-website/2, another Account.' }])
  assert.deepEqual([[text(), kept()], homes(home)], [before, []])
})

test('the command with --logins checks one login at a time, and leaves none on disk when a signal, an error of its server or the end of what started it ends it in a check, or when it starts after it was killed in one', {
  timeout: 120_000,
}, async (t) => {
  const { home, calls, text } = await site(t)
  const socket = join(home, 'own', 'ui.sock')
  mkdirSync(join(home, 'own'), { mode: 0o700 })
  // SIGUSR2 gives the server that listens an error.
  const failing = `import net from 'node:net'
    const { listen } = net.Server.prototype
    net.Server.prototype.listen = function (...args) {
      process.on('SIGUSR2', () => this.emit('error', new Error('made-up failure')))
      return listen.apply(this, args)
    }`
  const bySocket = ['--socket', socket]
  const byPort = ['--port', '0']
  /** Where the page that started last listens. */
  let at: { socketPath: string } | { host: string; port: number }
  /** By hand it has no channel; the row starts it with one, on a port. */
  const start = async (where = bySocket, channel?: 'ipc') => {
    const child = spawn(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(failing)}`, UI, ...where, '--allow', LOGIN, '--logins'], {
      env: { PATH: process.env.PATH, SYSTEM_HOME: home },
      stdio: ['ignore', 'pipe', 'inherit', ...(channel ? [channel] : [])],
    })
    t.after(() => void child.kill('SIGKILL'))
    const [line] = await once(child.stdout!, 'data')
    at = where === bySocket ? { socketPath: socket } : { host: '127.0.0.1', port: Number(/:(\d+)\/\n/.exec(String(line))![1]) }
    return child
  }
  const over = (path: string, body?: object) =>
    new Promise<{ status: number; body: any }>((done, failed) => {
      request({ ...at, path, method: body ? 'POST' : 'GET', headers: WRITER, agent: false }, (answer) => {
        let got = ''
        answer.on('data', (chunk) => (got += chunk)).on('end', () => done({ status: answer.statusCode!, body: JSON.parse(got) }))
      })
        .on('error', failed)
        .end(body && JSON.stringify(body))
    })
  /** A press whose check does not end by itself, once it runs. */
  const slow = async () => {
    const [token, before] = [(await over('/view.json')).body.logins, calls().length]
    void over('/login', { token, ref: 'muse-website/1', login: COOKIE('slow') }).catch(() => {})
    for (const end = Date.now() + 20_000; calls().length === before && Date.now() < end; ) await new Promise((done) => setTimeout(done, 20))
    assert.deepEqual([calls().length, homes(home).length], [before + 1, 1], 'the check runs')
    return token
  }
  const first = await start()
  const token = await slow()
  const second = await over('/login', { token, ref: 'muse-website/2', login: COOKIE('new') })
  assert.deepEqual([second.status, /being checked/.test(second.body.refused)], [409, true])
  first.kill('SIGTERM')
  await once(first, 'exit')
  assert.deepEqual(homes(home), [])
  for (const signal of ['SIGINT', 'SIGHUP'] as const) {
    const child = await start()
    await slow()
    child.kill(signal)
    const [, by] = await once(child, 'exit')
    assert.deepEqual([by, homes(home)], [signal, []])
  }
  // Each kind of address listens for errors of its own.
  for (const [where, channel, end, status] of [
    [bySocket, undefined, (child: ChildProcess) => child.kill('SIGUSR2'), 1],
    [byPort, 'ipc', (child: ChildProcess) => child.kill('SIGUSR2'), 1],
    [byPort, 'ipc', (child: ChildProcess) => child.disconnect(), 0],
  ] as const) {
    // Over a port a login is stored only on Linux.
    if (where === byPort && process.platform !== 'linux') continue
    const child = await start(where, channel)
    await slow()
    end(child)
    const [code] = await once(child, 'exit')
    assert.deepEqual([code, homes(home), text()], [status, [], STORED])
  }

  const killed = await start()
  await slow()
  killed.kill('SIGKILL')
  await once(killed, 'exit')
  assert.equal(homes(home).length, 1)
  await start()
  assert.deepEqual([homes(home), text()], [[], STORED])
})

test(
  'the route is there only with the setting, for the login, the origin and the token of the page, and says nothing of the paste where it fails',
  linux,
  async (t) => {
    const said = t.mock.method(process.stderr, 'write', () => true)
    const { port, press, token, text } = await site(t)
    assert.match(token, /^[0-9a-f]{64}$/)
    const earlier = await site(t)
    for (const [headers, code, more] of [...refusals(token), [WRITER, 403, { token: earlier.token }] as const])
      assert.equal((await press('muse-website/1', COOKIE('new'), more, headers)).status, code)
    assert.equal((await press('muse-website/1', COOKIE('new'), { login: 7 })).status, 400)
    for (const [body, code] of [
      ['null', 403],
      ['{', 400],
    ] as const)
      assert.equal((await ask(port, '/login', WRITER, body)).status, code, body)
    assert.equal(text(), STORED)
    for (const options of [{ logins: undefined }, { platform: 'darwin' as const }]) {
      const off = await site(t, options as Partial<Options>)
      assert.equal((await off.view()).logins, undefined)
      assert.equal((await off.press('muse-website/1', COOKIE('new'))).status, 405)
      assert.equal(off.text(), STORED)
    }
    // A fault that nobody expected, which quotes what it was given.
    const broken = await site(t, {}, () => {
      throw new Error(`cannot write ${COOKIE('new')}`)
    })
    const answer = await broken.press('muse-website/1', COOKIE('new'))
    assert.deepEqual([answer.status, answer.body], [422, { refused: 'The check failed, and nothing was stored.' }])
    assert.deepEqual(
      readdirSync(broken.home).filter((name) => name.endsWith('.tmp')),
      [],
    )
    assert.doesNotMatch(JSON.stringify(said.mock.calls.map((call) => call.arguments)), /made-up/)
  },
)

test('after a login was stored the view asks for no sign-in, also of a page started again, until the Host refuses the new one', linux, async (t) => {
  const ref = 'muse-website/1'
  let at = T0
  /** What the Host says: since when it is signed out, and the rest it has now. */
  let host: { since?: string; until?: string } = { since: '2026-01-15T03:00:00.000Z', until: '2026-01-15T09:05:00.000Z' }
  const open = () => ({
    ...nowhere(),
    ask: async (op: string) =>
      op === 'status'
        ? status((answer) => {
            answer.at = at
            answer.accounts.items = [{ account: ref, state: 'blind', used: {}, ...(host.since ? { signedOutSince: host.since } : {}) }]
            answer.operator.signedOut.items = host.since ? [{ account: ref, since: host.since }] : []
          })
        : op === 'worker.list'
          ? {
              workers: [
                { ...workerList().workers[0]!, ref, runtime: 'muse-website', quota: undefined, state: host.until ? 'signed-out' : 'blind', until: host.until },
              ],
            }
          : answered(op),
  })
  /** The Account as a page that starts now shows it, once at `time` by the Host. */
  const seen = async (time: string, now: typeof host) => {
    ;[at, host] = [time, now]
    const { port } = await served(t, { logins, open: open as never })
    const { accounts, signedOut } = (await ask(port, '/view.json', READER)).body
    return [signedOut.length, accounts[0].state, accounts[0].saved]
  }
  const { press, logins, view } = await site(t, { open: open as never })
  assert.equal((await view()).signedOut.length, 1)
  const old = host
  assert.equal((await press(ref, COOKIE('new'))).status, 200)
  const told = (await view()).accounts[0]
  assert.deepEqual([told.state, told.saved, told.signedOutSince], ['blind', T0, undefined])
  // The rest of the refused login goes on until the Host looks, and ends then.
  assert.deepEqual(await seen('2026-01-15T09:01:00.000Z', old), [0, 'blind', T0])
  assert.deepEqual(await seen('2026-01-15T09:02:00.000Z', { since: old.since! }), [0, 'blind', T0])
  // Another rest is of the new login, and once it is over the Host tells nothing more of it.
  assert.deepEqual(await seen('2026-01-15T09:03:00.000Z', { since: old.since!, until: '2026-01-15T09:13:00.000Z' }), [1, 'signed-out', undefined])
  assert.deepEqual(await seen('2026-01-15T09:20:00.000Z', { since: old.since! }), [1, 'signed-out', undefined])

  // One that worked, and is refused much later, whether or not anybody looked in between.
  assert.equal((await press(ref, COOKIE('new-again'))).status, 200)
  assert.deepEqual(await seen('2026-01-16T10:00:00.000Z', { since: '2026-01-16T09:00:00.000Z' }), [1, 'signed-out', undefined])
  host = old
  assert.equal((await press(ref, COOKIE('new'))).status, 200)
  assert.equal(logins.waits(), true)
  assert.deepEqual(await seen('2026-01-15T10:00:00.000Z', {}), [0, 'blind', undefined])
  assert.equal(logins.waits(), false, 'the Host is not read for it any more')

  // A refusal whose rest begins and ends while nobody has the page open.
  host = old
  assert.equal((await press(ref, COOKIE('new-again'))).status, 200)
  t.mock.timers.enable({ apis: ['setInterval'] })
  let clock = Date.parse(T0)
  let reads = 0
  await served(t, { logins, now: () => clock, open: (() => (reads++, open())) as never })
  const five = async () => {
    clock += 5 * 60_000
    t.mock.timers.tick(5 * 60_000)
    for (let n = 0; n < 50; n++) await new Promise(setImmediate)
  }
  ;[at, host] = ['2026-01-15T09:06:00.000Z', { since: old.since!, until: '2026-01-15T09:15:00.000Z' }]
  await five()
  assert.equal(reads, 2, 'the Host is read')
  ;[at, host] = ['2026-01-15T09:16:00.000Z', { since: old.since! }]
  await five()
  assert.deepEqual(await seen('2026-01-15T09:20:00.000Z', host), [1, 'signed-out', undefined])
})

test('a view asked for after a login was stored is of a read that began after it', linux, async (t) => {
  let reads = 0
  let time = 0
  let held: Promise<void> | undefined
  let fails = false
  // A read that succeeds, since a failed one keeps no view.
  const { port, press } = await site(t, {
    now: () => time,
    open: () => ({
      ...nowhere(),
      ask: async (op) => {
        // A press asks for the Accounts by itself; a read of the view begins with the status.
        if (op === 'status') reads++
        else if (op === 'worker.list') return answered(op)
        await held
        if (fails) throw new Error('gone')
        return answered(op)
      },
    }),
  })
  const store = async (who: string) => assert.equal((await press('muse-website/1', COOKIE(who))).status, 200)
  let release!: () => void
  const hold = () => (held = new Promise<void>((resolve) => (release = resolve)))
  const view = async (path = '/view.json') => (await ask(port, path, READER)).body
  /** Ask as the page does, until nothing is being read. */
  const settled = async () => {
    while ((await view()).reading) await new Promise((done) => setTimeout(done, 5))
  }
  hold()
  time = 60_000
  assert.equal((await view('/view.json?refresh')).reading, true)
  assert.equal(reads, 2)
  await store('new')
  release()
  await settled()
  assert.equal(reads, 3)
  // Also when that read has ended by the time of the next ask, and one that fails does not hold up the one after the write.
  hold()
  time = 120_000
  await view('/view.json?refresh')
  await store('new-again')
  fails = true
  release()
  await new Promise((done) => setTimeout(done, 50))
  fails = false
  await settled()
  assert.equal(reads, 5)
  fails = true
  time = 180_000
  await view('/view.json?refresh')
  await settled()
  fails = false
  await store('new')
  await settled()
  assert.equal(reads, 7)
})
