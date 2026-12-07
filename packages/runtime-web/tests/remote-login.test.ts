/**
 * The remote sign-in and the private display (PROP-0005), against the local
 * fake ChatGPT page: `startRemoteLogin` serves noVNC over a real Xvfb and VNC
 * server (x11vnc or x0vncserver; skipped, with that as the reason, where there
 * is none), the WebSocket reaches the VNC socket, real pointer input arrives
 * in the page, Save and expiry.
 * No network and no account. A headed Chrome that cannot start fails it (packages/testing/support/headed.ts). Every test stops what it starts.
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync } from 'node:fs'
import { createServer, request as httpRequest, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { CHROME, skipHeaded } from '../../testing/support/headed.ts'
import { realSubprocess } from '../../testing/support/process.ts'
import { webDefaults, type WebConfig } from '../src/config.ts'
import { profileLockPid } from '../src/launch.ts'
import { apply } from '../src/index.ts'
import { startXvfb, findXvfb, findVnc } from '../src/display.ts'
import { serve, startRemoteLogin, type RemoteSession } from '../src/remote-login.ts'
import { WebSocketServer } from 'ws'
import { MAP } from './chatgpt-site.ts'

const skip = skipHeaded
const pages = join(dirname(fileURLToPath(import.meta.url)), 'fake-chatgpt')
const root = mkdtempSync(join(tmpdir(), 'system-remote-'))
const events: Record<string, any>[] = []
let server: Server
let base = ''
before(async () => {
  server = createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/event') {
      let body = ''
      req.on('data', (d) => {
        body += d
      })
      req.on('end', () => {
        events.push(JSON.parse(body))
        res.end()
      })
      return
    }
    const file = req.url?.startsWith('/chat.js') ? 'chat.js' : 'index.html'
    res.setHeader('content-type', file === 'chat.js' ? 'text/javascript' : 'text/html')
    res.end(readFileSync(join(pages, file)))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
})
after(() => {
  server.closeAllConnections()
  server.close()
  rmSync(root, { recursive: true, force: true })
})

let count = 0
function web(query: string, extra: Partial<WebConfig> = {}): WebConfig {
  return {
    ...webDefaults(join(root, `profile-${count++}`), MAP),
    url: `${base}?${query}`,
    executablePath: CHROME,
    timeouts: { load: 10, answer: 20, stable: 0.5 },
    ...extra,
  }
}
const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
const until = async (what: string, check: () => boolean | Promise<boolean>, ms = 15_000) => {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    if (await check()) return
    await new Promise((r) => setTimeout(r, 50))
  }
  assert.fail(`timed out waiting for ${what}`)
}
const get = (url: string, headers: Record<string, string> = {}) => fetch(url, { headers })
const post = (url: string, body: unknown) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

/** Run a test with a session and always stop it, with the browser and display it started. */
async function withSession(config: WebConfig, run: (s: RemoteSession, pids: { chrome: number }) => Promise<void>, options: { ttlMs?: number } = {}) {
  const session = await startRemoteLogin(realSubprocess(), config, MAP, options)
  try {
    await until('the page to load', () => events.some((e) => e.type === 'load' && e.scenario === 'remote'))
    await run(session, { chrome: profileLockPid(config.profileDir)! })
  } finally {
    await session.cancel()
    await session.done
  }
}

const vnc = findVnc()
const skipVnc = skip || (vnc ? false : 'neither x11vnc nor x0vncserver is on PATH (see docs/operations/accounts-and-workers.md, "The web account")')
const gone = (session: RemoteSession, chrome: number) => {
  assert.equal(alive(session.xvfbPid), false, 'Xvfb is still running')
  assert.deepEqual(session.vncPids(), [], 'a VNC server is still running')
  assert.equal(alive(chrome), false, 'the browser is still running')
  assert.equal(existsSync(session.socketDir), false, 'the VNC socket directory is still there')
}

/** The TCP ports the processes listen on, read from their sockets and the kernel's tables. */
function listening(pids: number[]): string[] {
  const inodes = new Set(
    pids.flatMap((pid) =>
      readdirSync(`/proc/${pid}/fd`)
        .map((fd) => readlinkSync(`/proc/${pid}/fd/${fd}`))
        .map((l) => /^socket:\[(\d+)\]$/.exec(l)?.[1])
        .filter(Boolean),
    ),
  )
  return ['tcp', 'tcp6'].flatMap((table) =>
    readFileSync(`/proc/net/${table}`, 'utf8')
      .split('\n')
      .slice(1)
      .map((l) => l.trim().split(/\s+/))
      .filter((f) => f[3] === '0A' && inodes.has(f[9]))
      .map((f) => `${table} ${f[1]}`),
  )
}

/** The status of a GET with a given Host header (fetch will not send one). */
const statusWithHost = (url: string, host: string) =>
  new Promise<number | undefined>((done, fail) =>
    httpRequest(url, { headers: { host } }, (res) => {
      res.resume()
      done(res.statusCode)
    })
      .on('error', fail)
      .end(),
  )

/** A minimal RFB 3.8 client over the WebSocket the page gets: the handshake with no security, then pointer events, which the X server sees as real input. */
async function rfb(url: string) {
  const ws = new WebSocket(`${url.replace(/^http/, 'ws')}websockify`)
  ws.binaryType = 'arraybuffer'
  let buffer = Buffer.alloc(0)
  const waiting: (() => void)[] = []
  let closed = false
  ws.onmessage = (m) => {
    buffer = Buffer.concat([buffer, Buffer.from(m.data as ArrayBuffer)])
    waiting.splice(0).forEach((w) => w())
  }
  await new Promise<void>((ok, fail) => {
    ws.onopen = () => ok()
    ws.onerror = () => fail(new Error('the WebSocket was refused'))
  })
  // A VNC server that exits (one the Sandbox cannot run, 2026-12-02) closes the WebSocket: fail now, not at the test's timeout with the session left running.
  ws.onclose = () => {
    closed = true
    waiting.splice(0).forEach((w) => w())
  }
  const take = async (n: number) => {
    while (buffer.length < n) {
      if (closed) throw new Error(`the WebSocket closed after ${buffer.length} of ${n} bytes: the VNC server ended the connection`)
      await new Promise<void>((w) => waiting.push(w))
    }
    const out = buffer.subarray(0, n)
    buffer = buffer.subarray(n)
    return out
  }
  const banner = (await take(12)).toString()
  ws.send(Buffer.from('RFB 003.008\n'))
  await take((await take(1))[0]!)
  ws.send(Buffer.from([1]))
  assert.equal((await take(4)).readUInt32BE(0), 0, 'security result')
  ws.send(Buffer.from([1]))
  const init = await take(24)
  await take(init.readUInt32BE(20))
  // Like noVNC, ask for raw updates of the whole screen before any input.
  ws.send(Buffer.from([2, 0, 0, 1, 0, 0, 0, 0]))
  ws.send(Buffer.from([3, 0, 0, 0, 0, 0, init.readUInt16BE(0) >> 8, init.readUInt16BE(0) & 255, init.readUInt16BE(2) >> 8, init.readUInt16BE(2) & 255]))
  return {
    banner,
    width: init.readUInt16BE(0),
    height: init.readUInt16BE(2),
    pointer: (x: number, y: number, buttons: number) => ws.send(Buffer.from([5, buttons, x >> 8, x & 255, y >> 8, y & 255])),
    close: () => ws.close(),
  }
}

/** Click the page's Log in button with real pointer input: the page sits below the browser's own toolbar, so rows are tried until its click arrives. */
async function clickLogin(session: RemoteSession) {
  const screen = await rfb(session.url)
  try {
    for (let y = 94; y < 200 && !events.some((e) => e.type === 'click' && e.id === 'login'); y += 4) {
      screen.pointer(30, y, 1)
      // Press and release apart, as a hand does: x11vnc folds two events that arrive together into the last.
      await new Promise((r) => setTimeout(r, 80))
      screen.pointer(30, y, 0)
      await new Promise((r) => setTimeout(r, 150))
    }
  } finally {
    screen.close()
  }
  await until('the click to arrive', () => events.some((e) => e.type === 'click' && e.id === 'login'))
}

test('without a VNC server on PATH --remote fails at once, naming x11vnc and x0vncserver, and starts nothing', { timeout: 30_000 }, async () => {
  const was = process.env.PATH
  process.env.PATH = mkdtempSync(join(root, 'empty-path-'))
  try {
    await assert.rejects(startRemoteLogin(realSubprocess(), web('scenario=remote'), MAP), /x11vnc.*x0vncserver|x0vncserver.*x11vnc/)
  } finally {
    process.env.PATH = was
  }
})

test('the session serves noVNC behind a random token, and says how to reach it', { skip: skipVnc, timeout: 60_000 }, async () => {
  await withSession(web('scenario=remote'), async (session) => {
    const url = new URL(session.url)
    assert.equal(url.hostname, '127.0.0.1')
    assert.match(url.pathname, /^\/[A-Za-z0-9_-]{43}\/$/)
    assert.equal(session.ssh, `ssh -L ${url.port}:127.0.0.1:${url.port} ${session.sshTarget}`)
    const page = await get(session.url)
    assert.equal(page.status, 200)
    const html = await page.text()
    assert.match(html, /Save/)
    assert.match(html, /Cancel/)
    assert.match(html, /scaleViewport = true/, 'the screen is scaled to the window')
    assert.equal((await get(`${session.url}novnc/core/rfb.js`)).status, 200)
    assert.equal((await get(`${session.url}novnc/core/../package.json`)).status, 404)
    assert.equal((await get(`${session.url}novnc/%2e%2e/package.json`)).status, 404)
    for (const path of ['/', '/status', '/save', `/${'0'.repeat(43)}/`, `/${'0'.repeat(43)}/novnc/core/rfb.js`]) {
      assert.equal((await get(`${url.origin}${path}`)).status, 404, path)
    }
    assert.equal((await post(`${url.origin}/${'0'.repeat(43)}/save`, {})).status, 404)
    assert.equal(await statusWithHost(session.url, 'evil.example'), 404, 'only a loopback Host header')
  })
})

test('the WebSocket reaches the VNC socket of the whole screen, and only behind the token', { skip: skipVnc, timeout: 60_000 }, async () => {
  await withSession(web('scenario=remote'), async (session) => {
    const screen = await rfb(session.url)
    assert.match(screen.banner, /^RFB 003\.00\d\n$/)
    assert.equal(screen.width, 1440, 'the whole Xvfb screen, not one tab')
    assert.equal(screen.height, 1000)
    assert.ok(session.vncPids().length > 0, 'a VNC server serves the connection')
    assert.deepEqual(listening(session.vncPids()), [], 'no TCP port is open for it')
    screen.close()
    await assert.rejects(rfb(`${new URL(session.url).origin}/${'0'.repeat(43)}/`), /refused/)
    assert.equal(statSync(session.socketDir).mode & 0o777, 0o700, 'the socket directory is owner-only')
  })
})

test('Save refuses a POST from another origin, then closes the browser, keeps the session and reports the signed-in state', {
  skip: skipVnc,
  timeout: 90_000,
}, async () => {
  events.length = 0
  const config = web('scenario=remote')
  const session = await startRemoteLogin(realSubprocess(), config, MAP)
  let chrome = 0
  try {
    await until('the page to load', () => events.some((e) => e.type === 'load'))
    chrome = profileLockPid(config.profileDir)!
    assert.ok(chrome)
    // Real pointer input through VNC, as the operator's: the Log in button sets the session cookie.
    await clickLogin(session)
    assert.equal((await fetch(`${session.url}save`, { method: 'POST', headers: { origin: 'http://evil.example' } })).status, 403)
    const saved = await fetch(`${session.url}save`, { method: 'POST', headers: { origin: new URL(session.url).origin } })
    assert.equal(saved.status, 200)
    assert.deepEqual(await saved.json(), { state: 'complete', message: 'signed in' })
    assert.deepEqual(await session.done, { signedIn: true, detail: 'signed in' })
    gone(session, chrome)
    await assert.rejects(get(session.url), 'the server is closed')
    assert.equal(existsSync(join(config.profileDir, 'SingletonLock')), false, 'the profile is released')
    assert.equal(readdirSync('/tmp/.X11-unix').includes(`X${session.display.slice(1)}`), false, 'the X socket is removed')
  } finally {
    await session.cancel()
    await session.done
  }
})

test('the session expires after its time, and Xvfb, the VNC server, the browser and the server are gone', { skip: skipVnc, timeout: 60_000 }, async () => {
  events.length = 0
  const config = web('scenario=remote')
  const session = await startRemoteLogin(realSubprocess(), config, MAP, { ttlMs: 2500 })
  try {
    await until('the page to load', () => events.some((e) => e.type === 'load'))
    const chrome = profileLockPid(config.profileDir)!
    assert.ok(session.expiresAt > Date.now())
    const report = await session.done
    assert.equal(report.signedIn, false)
    assert.match(report.detail, /expired/)
    gone(session, chrome)
    await assert.rejects(get(session.url))
  } finally {
    await session.cancel()
    await session.done
  }
})

test('Xvfbs that start together from the same display number each get their own display', {
  skip: findXvfb() ? false : 'Xvfb is not installed',
  timeout: 60_000,
}, async () => {
  const random = Math.random
  Math.random = () => 0.5
  const displays = await Promise.allSettled(Array.from({ length: 4 }, () => startXvfb(realSubprocess())))
  Math.random = random
  try {
    const up = displays.map((d) => {
      assert.equal(d.status, 'fulfilled')
      return (d as PromiseFulfilledResult<Awaited<ReturnType<typeof startXvfb>>>).value
    })
    assert.equal(new Set(up.map((d) => d.display)).size, up.length, 'one display each')
    for (const d of up) {
      assert.equal(Number(readFileSync(`/tmp/.X${d.display.slice(1)}-lock`, 'utf8')), d.pid, `${d.display} belongs to the Xvfb that was started for it`)
    }
  } finally {
    for (const d of displays) if (d.status === 'fulfilled') await d.value.stop()
  }
})

/** Mount the `runtime-web` row on a bare context with one account: whether it is available, and the reason if not. */
async function accountsOf(account: Record<string, unknown>, path?: string) {
  let registered = 0
  const listings: { status(): { available: boolean; reason: string } }[] = []
  const services: Record<string, unknown> = {
    capabilities: {
      registerWorker: () => {
        registered += 1
        return () => {}
      },
      registerListing: (listing: { status(): { available: boolean; reason: string } }) => {
        listings.push(listing)
        return () => {}
      },
    },
    artifacts: {},
    subprocess: { resolveExecutable: async (command: string) => command },
  }
  const ctx = { get: (key: string) => services[key], effect() {}, provide() {}, logger: () => ({ info() {}, warn() {}, error() {}, debug() {} }) }
  const was = process.env.PATH
  if (path !== undefined) process.env.PATH = path
  try {
    apply(ctx as never, { accounts: [{ ref: 'web/chatgpt/1', site: 'chatgpt', capabilities: ['research'], chromePath: CHROME, ...account }] })
  } finally {
    process.env.PATH = was
  }
  return { accounts: listings.map((listing) => listing.status()), registered }
}

test('without Xvfb the account is unavailable and the reason names it', { timeout: 30_000 }, async () => {
  const { accounts, registered } = await accountsOf({}, mkdtempSync(join(root, 'empty-path-')))
  assert.equal(accounts[0]!.available, false)
  assert.match(accounts[0]!.reason, /Xvfb is not installed/)
  assert.equal(registered, 0)
})

test('a cleanup step that throws never leaves the sign-in unsettled: done resolves naming it, the rest still ran and the server is closed', {
  timeout: 30_000,
}, async () => {
  const unhandled: unknown[] = []
  const onUnhandled = (reason: unknown) => unhandled.push(reason)
  process.on('unhandledRejection', onUnhandled)
  try {
    const stopped: string[] = []
    const stand = async () => {
      const server = createServer()
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
      const socketDir = mkdtempSync(join(root, 'sock-'))
      const context = { close: async () => {}, on: () => {}, pages: () => [] }
      const display = {
        display: ':stand-in',
        pid: 0,
        env: {},
        stop: async () => {
          stopped.push('display')
          throw new Error('Xvfb would not stop')
        },
      }
      const vnc = {
        stop: async () => {
          stopped.push('vnc')
          throw new Error('x11vnc would not stop')
        },
      }
      const session = serve(
        web('scenario=remote', { timeouts: { load: 10, answer: 20, stable: 0.5, close: 0.1 } }),
        MAP,
        {
          display,
          context: context as never,
          pid: undefined,
          start: undefined,
          vnc: vnc as never,
          socketDir,
          server,
          wss: new WebSocketServer({ noServer: true }),
        },
        {},
      )
      return { session, server, socketDir }
    }
    const first = await stand()
    await first.session.cancel()
    const report = await first.session.done
    assert.equal(report.signedIn, false)
    assert.match(report.detail, /cancelled/)
    assert.match(report.detail, /VNC server.*x11vnc would not stop/)
    assert.match(report.detail, /Xvfb.*Xvfb would not stop/)
    assert.deepEqual(stopped, ['vnc', 'display'], 'the display was stopped although the VNC server failed to')
    assert.equal(first.server.listening, false, 'the server is closed')
    assert.equal(existsSync(first.socketDir), false, 'the socket directory is removed')
    // The Account is free for the next sign-in: a second session settles the same way.
    const second = await stand()
    await second.session.cancel()
    assert.match((await second.session.done).detail, /cancelled/)
    await new Promise((r) => setTimeout(r, 50))
    assert.deepEqual(unhandled, [], 'no unhandled rejection')
  } finally {
    process.off('unhandledRejection', onUnhandled)
  }
})

test('a second remote sign-in of one Account goes through the entry a sign-in uses, and runs after the first ends', {
  skip: skipVnc,
  timeout: 90_000,
}, async () => {
  let worker: { signIn(step: unknown): Promise<any> } | undefined
  const services: Record<string, unknown> = {
    capabilities: {
      registerWorker: (w: typeof worker) => {
        worker = w
        return () => {}
      },
      registerListing: () => () => {},
    },
    artifacts: {},
    subprocess: realSubprocess(),
  }
  const disposers: (() => unknown)[] = []
  const ctx = {
    get: (key: string) => services[key],
    effect(setup: () => () => unknown) {
      disposers.push(setup())
    },
    provide() {},
    logger: () => ({ info() {}, warn() {}, error() {}, debug() {} }),
  }
  apply(ctx as never, {
    accounts: [
      {
        ref: 'web/chatgpt/1',
        site: 'chatgpt',
        capabilities: ['research'],
        chromePath: CHROME,
        profileDir: join(root, `profile-${count++}`),
        url: `${base}?scenario=remote`,
      },
    ],
  })
  try {
    for (const round of ['first', 'second']) {
      const started = await worker!.signIn({ step: 'remote' })
      assert.match(started.url, /^http:\/\/127\.0\.0\.1:\d+\//, `the ${round} sign-in starts`)
      const report = await worker!.signIn({ step: 'wait', cancel: true })
      assert.equal(report.signedIn, false)
      assert.match(report.detail, /cancelled/)
      // The release runs once `done` settles; the Account is free for the next round.
      await new Promise((r) => setTimeout(r, 50))
    }
  } finally {
    for (const dispose of disposers) await dispose()
  }
})
