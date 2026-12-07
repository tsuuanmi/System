/**
 * A Chrome that hangs while it closes never hangs a sign-in: the close is bounded by the Account's `close` clock, and
 * the Chrome this process started is killed (launch.ts `closeBrowser`, shared with the session). Stand-in browsers;
 * the real ones are in remote-login.test.ts and attempt-happy.test.ts.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { createServer } from 'node:http'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { WebSocketServer } from 'ws'
import { processAlive, startOf } from '@system/attempt'
import { TIMEOUT_DEFAULTS, type WebConfig } from '../src/config.ts'
import type { Display } from '../src/display.ts'
import { closeBrowser, defaultProc, launchBounded, startTimeOf, type ProcReader } from '../src/launch.ts'
import { webLogin } from '../src/login.ts'
import { serve } from '../src/remote-login.ts'
import { realSubprocess } from '../../testing/support/process.ts'
import { MAP } from './chatgpt-site.ts'

const root = mkdtempSync(join(tmpdir(), 'system-signin-close-'))
after(() => rmSync(root, { recursive: true, force: true }))

/** A Chrome whose `close()` never returns. */
function hanging(extra: Record<string, unknown> = {}) {
  const state = { closes: 0 }
  const context = {
    close: () => {
      state.closes += 1
      return new Promise<void>(() => {})
    },
    on: () => {},
    pages: () => [],
    addCookies: async () => {},
    newPage: async () => ({ goto: async () => Promise.reject(new Error('the page did not load')) }),
    ...extra,
  }
  return { context, state }
}
const config = (name: string): WebConfig => ({
  profileDir: join(root, name),
  temporaryChat: false,
  url: 'http://127.0.0.1:9/',
  timeouts: { ...TIMEOUT_DEFAULTS, close: 0.1 },
  maxOutsideChars: 200,
})
/** A process that stands for Chrome: its own process group, which ignores nothing but never exits by itself. */
function chromeStandIn(): number {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' })
  child.unref()
  return child.pid!
}

test('closeBrowser: a Chrome that never closes is killed after the close clock, and the report says so', async () => {
  const pid = chromeStandIn()
  const { context } = hanging()
  const unverified = await closeBrowser(context as never, pid, 100, startTimeOf(pid))
  assert.match(unverified ?? '', new RegExp(`${pid} did not exit when it was closed; it was killed`))
  assert.equal(processAlive(pid), false, 'the Chrome is gone')
})

test('closeBrowser: a live child under the pid with another start time is not the Chrome: nothing is signalled, the exit counts as verified', async () => {
  const pid = chromeStandIn()
  try {
    const { context } = hanging()
    const unverified = await closeBrowser(context as never, pid, 100, `${startOf(pid)}0`)
    assert.equal(unverified, undefined)
    assert.equal(processAlive(pid), true, 'the other process was not killed')
  } finally {
    process.kill(-pid, 'SIGKILL')
  }
})

test('closeBrowser: a process whose parent is not this process is never killed, and the report says so', async () => {
  // Spawn a child that spawns a grandchild so the grandchild's parent is the child, not this process.
  const child = spawn(
    process.execPath,
    [
      '-e',
      `const { spawn } = require('node:child_process');
       const g = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
       g.unref();
       process.stdout.write(String(g.pid) + '\\n');
       setInterval(() => {}, 1000);`,
    ],
    { stdio: ['ignore', 'pipe', 'ignore'] },
  )
  const grandchildPid = await new Promise<number>((resolve, reject) => {
    let buf = ''
    child.stdout.on('data', (chunk: Buffer) => {
      buf += chunk.toString()
      const line = buf.split('\n')[0]?.trim()
      if (line && /^\d+$/.test(line)) resolve(Number(line))
    })
    child.on('error', reject)
    child.on('exit', (code) => reject(new Error(`helper exited early (${code})`)))
  })
  try {
    const { context } = hanging()
    const unverified = await closeBrowser(context as never, grandchildPid, 100, startTimeOf(grandchildPid))
    assert.equal(processAlive(grandchildPid), true, 'a process this process did not start is still alive')
    assert.match(unverified ?? '', /not killed/)
  } finally {
    try {
      process.kill(-grandchildPid, 'SIGKILL')
    } catch {}
    try {
      child.kill('SIGKILL')
    } catch {}
  }
})

test('a manual or cookie sign-in whose Chrome never closes ends within the close clock', async () => {
  const { context, state } = hanging()
  const cookie = JSON.stringify([{ name: 'a', value: 'b', domain: '127.0.0.1' }])
  await assert.rejects(
    webLogin(realSubprocess(), config('login'), MAP, {
      cookies: cookie,
      display: ':stand-in',
      cookieDomains: ['127.0.0.1'],
      launcher: async () => context as never,
    }),
    /the page did not load/,
  )
  assert.equal(state.closes, 1, 'the close was asked for, and the sign-in did not wait for it')
})

test('a remote sign-in whose Chrome never closes ends within the close clock, killing the Chrome it started', async () => {
  const pid = chromeStandIn()
  const { context } = hanging()
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const display: Display = { display: ':stand-in', pid: 0, env: {}, stop: async () => {} }
  const vnc = { stop: async () => {} }
  const session = serve(
    config('remote'),
    MAP,
    {
      display,
      context: context as never,
      pid,
      start: startTimeOf(pid),
      vnc: vnc as never,
      socketDir: mkdtempSync(join(root, 'sock-')),
      server,
      wss: new WebSocketServer({ noServer: true }),
    },
    {},
  )
  await session.cancel()
  const report = await session.done
  assert.match(report.detail, /cancelled/)
  assert.match(report.detail, new RegExp(`${pid} did not exit when it was closed; it was killed`))
  assert.equal(processAlive(pid), false)
})

test('a sign-in whose launch never returns ends once the launch clock and its grace have passed', async () => {
  const web: WebConfig = { ...config('launch-hang'), timeouts: { ...TIMEOUT_DEFAULTS, launch: 0.1, launchGrace: 0.1, close: 0.1 } }
  const started = Date.now()
  await assert.rejects(
    webLogin(realSubprocess(), web, MAP, { display: ':stand-in', launcher: () => new Promise(() => {}) }),
    /launchPersistentContext did not return/,
  )
  assert.ok(Date.now() - started < 5000, 'the sign-in did not wait for the launch without end')
})

test('launchBounded: a failed launch whose lock names a live child not naming the profile signals nothing', async () => {
  const web = config('launch-other-child')
  mkdirSync(web.profileDir, { recursive: true })
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' })
  child.unref()
  const pid = child.pid!
  const display: Display = { display: ':stand-in', pid: 0, env: {}, stop: async () => {} }
  try {
    await assert.rejects(
      launchBounded(
        async () => {
          symlinkSync(`${hostname()}-${pid}`, join(web.profileDir, 'SingletonLock'))
          throw new Error('launch failed')
        },
        web,
        display,
      ),
      /launch failed/,
    )
    await Promise.race([new Promise((r) => child.once('exit', r)), new Promise((r) => setTimeout(r, 100))])
    assert.equal(child.signalCode, null, 'a child whose command line does not name the profile was not signalled')
    assert.equal(processAlive(pid), true, 'a child whose command line does not name the profile was not killed')
  } finally {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {}
  }
})

test('closeBrowser: a live child with no start time is never signalled, and its exit is reported unverified', async () => {
  const pid = chromeStandIn()
  try {
    const { context } = hanging()
    const unverified = await closeBrowser(context as never, pid, 100, undefined)
    assert.equal(processAlive(pid), true, 'the process was not killed without a start time')
    assert.match(unverified ?? '', /start time/)
    assert.match(unverified ?? '', /unverified/)
  } finally {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {}
  }
})

test('launchBounded: a failed launch whose lock names a live child naming this profile kills it', async () => {
  const web = config('launch-same-profile-child')
  mkdirSync(web.profileDir, { recursive: true })
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', '--', `--user-data-dir=${web.profileDir}`], {
    detached: true,
    stdio: 'ignore',
  })
  child.unref()
  const pid = child.pid!
  const display: Display = { display: ':stand-in', pid: 0, env: {}, stop: async () => {} }
  try {
    await assert.rejects(
      launchBounded(
        async () => {
          symlinkSync(`${hostname()}-${pid}`, join(web.profileDir, 'SingletonLock'))
          throw new Error('launch failed')
        },
        web,
        display,
      ),
      /launch failed/,
    )
    await Promise.race([new Promise((r) => child.once('exit', r)), new Promise((r) => setTimeout(r, 1000))])
    assert.equal(child.signalCode, 'SIGKILL', 'a child whose command line names the profile was killed')
    assert.equal(processAlive(pid), false)
  } finally {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {}
  }
})

test('launchBounded: returns the context with the lock pid and its start time read at once', async () => {
  const web = config('launch-returns-pid-start')
  mkdirSync(web.profileDir, { recursive: true })
  const pid = chromeStandIn()
  const display: Display = { display: ':stand-in', pid: 0, env: {}, stop: async () => {} }
  try {
    const { context } = hanging()
    const launched = await launchBounded(
      async () => {
        symlinkSync(`${hostname()}-${pid}`, join(web.profileDir, 'SingletonLock'))
        return context as never
      },
      web,
      display,
    )
    assert.equal(launched.context, context)
    assert.equal(launched.pid, pid)
    assert.equal(launched.start, startTimeOf(pid))
  } finally {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {}
  }
})

/** A failed launch whose lock names a child of this process, with `/proc` read through `proc`: the child is left alone. */
async function leftAlone(name: string, proc: (profileDir: string) => ProcReader) {
  const web = config(name)
  mkdirSync(web.profileDir, { recursive: true })
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', '--', `--user-data-dir=${web.profileDir}`], { detached: true, stdio: 'ignore' })
  child.unref()
  const pid = child.pid!
  const display: Display = { display: ':stand-in', pid: 0, env: {}, stop: async () => {} }
  try {
    await assert.rejects(
      launchBounded(
        async () => {
          symlinkSync(`${hostname()}-${pid}`, join(web.profileDir, 'SingletonLock'))
          throw new Error('launch failed')
        },
        web,
        display,
        proc(web.profileDir),
      ),
      /launch failed/,
    )
    await Promise.race([new Promise((r) => child.once('exit', r)), new Promise((r) => setTimeout(r, 100))])
    assert.equal(child.signalCode, null, 'the child was not signalled')
    assert.equal(processAlive(pid), true, 'the child was not killed')
  } finally {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {}
  }
}

test('launchBounded: a failed launch whose lock names a child whose command line cannot be read leaves it alone', async () => {
  await leftAlone('launch-cmdline-unreadable', () => ({ ...defaultProc, cmdline: () => undefined }))
})

test('launchBounded: a failed launch whose child has a relative --user-data-dir and an unreadable working directory leaves it alone', async () => {
  await leftAlone('launch-cwd-unreadable', () => ({
    ...defaultProc,
    cmdline: () => ['chrome', '--user-data-dir=profile'],
    cwd: () => undefined,
  }))
})
