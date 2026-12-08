/**
 * weblock-2: a profile lock is stale only when it names this host and no process has its pid, or that process's command line
 * can be read and names no `--user-data-dir` that is the profile. Everything else is held, and nothing is deleted.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { defaultProc, holderText, launch, type ProcReader } from '../src/launch.ts'
import { webDefaults } from '../src/config.ts'
import { BrowserSession } from '../src/session.ts'
import { webWorker } from '../src/worker.ts'
import { memoryArtifacts } from '../../testing/support/memory.ts'
import { realSubprocess } from '../../testing/support/process.ts'
import { CHATGPT, MAP } from './chatgpt-site.ts'
import { standInChrome } from './stand-in-chrome.ts'

const root = mkdtempSync(join(tmpdir(), 'system-profile-lock-'))
after(() => rmSync(root, { recursive: true, force: true }))
const display = { display: ':1', pid: 0, env: { DISPLAY: ':1' }, stop: async () => {} }
const lockOf = (dir: string) => join(dir, 'SingletonLock')
const locked = (dir: string) => {
  try {
    return lstatSync(lockOf(dir)).isSymbolicLink()
  } catch {
    return false
  }
}

/**
 * Spawn a holder and return its pid once `/proc/<pid>/cmdline` holds the arguments it was spawned with: until the child has
 * exec'ed it reads as the test runner's, which `profileHolder` rightly calls stale. Polls; the test's own timeout bounds it.
 */
async function spawnHeld(command: string, args: string[], options: Parameters<typeof spawn>[2]): Promise<number> {
  const child = spawn(command, args, options)
  child.unref()
  const pid = child.pid!
  while (defaultProc.cmdline(pid)?.join('\0') !== [command, ...args].join('\0')) {
    if (child.exitCode !== null) assert.fail(`the holder exited (${child.exitCode}) before it ran its command line`)
    await delay(5)
  }
  return pid
}

const sessionOf = (dir: string) => new BrowserSession({ web: webDefaults(dir, MAP), subprocess: realSubprocess() })

/** A configured Chrome that only records that the launch reached it, then fails. */
function reached(name: string, dir: string) {
  const ran = join(root, `${name}-ran`)
  const chrome = join(root, `${name}-chrome`)
  writeFileSync(chrome, `#!/bin/sh\ntouch ${ran}\nexit 1\n`)
  chmodSync(chrome, 0o755)
  return { ran, web: { ...webDefaults(dir, MAP), executablePath: chrome } }
}

/** `launch` with the browser guard off: it must refuse, or it reaches the Chrome of `reached`. */
async function attempt(name: string, dir: string, options: { executablePath?: string; proc?: ProcReader } = {}): Promise<{ error: Error; ran: boolean }> {
  const { ran, web } = reached(name, dir)
  if (options.executablePath !== undefined) web.executablePath = options.executablePath
  const saved = process.env.SYSTEM_NO_BROWSER
  delete process.env.SYSTEM_NO_BROWSER
  try {
    const error = await launch(web, display, options.proc).then(
      () => assert.fail('the launch must not succeed'),
      (e: Error) => e,
    )
    return { error, ran: existsSync(ran) }
  } finally {
    if (saved !== undefined) process.env.SYSTEM_NO_BROWSER = saved
  }
}

test('a live process of any name whose command line names the profile holds it: the launch refuses, the lock stays', { timeout: 30_000 }, async () => {
  const dir = join(root, 'wrapper')
  const holder = standInChrome(dir, 'my-wrapper')
  try {
    const { error, ran } = await attempt('wrapper', dir)
    assert.match(error.message, /held/)
    assert.match(error.message, new RegExp(`${holder}`))
    assert.equal(ran, false, 'the launch stopped before Chrome')
    assert.ok(locked(dir), 'the lock stays')
    assert.ok(sessionOf(dir).foreignHolder() !== undefined, 'the session sees the foreign holder')
  } finally {
    process.kill(holder)
  }
})

test('a profile named through a link is the same profile', { timeout: 30_000 }, async () => {
  const dir = join(root, 'real')
  const holder = standInChrome(dir, 'my-wrapper')
  symlinkSync(dir, join(root, 'alias'))
  try {
    const { error, ran } = await attempt('alias', join(root, 'alias'))
    assert.match(error.message, /held/)
    assert.equal(ran, false)
  } finally {
    process.kill(holder)
  }
})

test('a lock that names another host is held: the launch refuses naming the host and the lock file, and nothing is deleted', { timeout: 30_000 }, async () => {
  const dir = join(root, 'other-host')
  mkdirSync(dir, { recursive: true })
  symlinkSync(`${hostname()}-elsewhere-${process.pid}`, lockOf(dir))
  writeFileSync(join(dir, 'SingletonCookie'), 'x')
  const { error, ran } = await attempt('other-host', dir)
  assert.ok(error.message.includes(`${hostname()}-elsewhere`), error.message)
  assert.ok(error.message.includes(lockOf(dir)), error.message)
  assert.equal(ran, false)
  assert.ok(locked(dir) && existsSync(join(dir, 'SingletonCookie')))
  assert.ok(sessionOf(dir).foreignHolder() !== undefined)
})

test('a lock whose pid is a live process that does not name the profile is stale: it is removed and the launch is reached', { timeout: 30_000 }, async () => {
  const dir = join(root, 'live-other')
  mkdirSync(dir, { recursive: true })
  symlinkSync(`${hostname()}-${process.pid}`, lockOf(dir))
  const { error, ran } = await attempt('live-other', dir)
  assert.equal(ran, true, `the launch reached Chrome (${error.message})`)
  assert.ok(!locked(dir))
  assert.equal(sessionOf(dir).foreignHolder(), undefined)
})

test('a lock whose pid no process has is stale', { timeout: 30_000 }, async () => {
  const dir = join(root, 'no-process')
  mkdirSync(dir, { recursive: true })
  symlinkSync(`${hostname()}-2147483646`, lockOf(dir))
  const { ran } = await attempt('no-process', dir)
  assert.equal(ran, true)
  assert.ok(!locked(dir))
})

test('(1) a live process with a relative --user-data-dir= whose /proc/<pid>/cwd cannot be read holds', { timeout: 30_000 }, async () => {
  const dir = join(root, 'unreadable-cwd')
  const elsewhere = join(root, 'elsewhere')
  mkdirSync(dir, { recursive: true })
  mkdirSync(elsewhere, { recursive: true })
  const pid = await spawnHeld(process.execPath, ['-e', 'setTimeout(() => {}, 300000)', '--', '--user-data-dir=sub'], {
    cwd: elsewhere,
    detached: true,
    stdio: 'ignore',
  })
  symlinkSync(`${hostname()}-${pid}`, lockOf(dir))
  try {
    const { error, ran } = await attempt('unreadable-cwd', dir, {
      proc: {
        cmdline: () => ['node', '-e', '...', '--', '--user-data-dir=sub'],
        cwd: () => undefined,
        exe: () => process.execPath,
        kill: () => {},
      },
    })
    assert.match(error.message, /held/)
    assert.equal(ran, false, 'the launch stopped before Chrome')
    assert.ok(locked(dir), 'the lock stays')
  } finally {
    process.kill(pid)
  }
})

test('(2) a live process whose --user-data-dir= cannot be stat-ed holds', { timeout: 30_000 }, async () => {
  const dir = join(root, 'unreadable-stat')
  mkdirSync(dir, { recursive: true })
  const pid = await spawnHeld(process.execPath, ['-e', 'setTimeout(() => {}, 300000)', '--', `--user-data-dir=${join(root, 'missing-data-dir')}`], {
    detached: true,
    stdio: 'ignore',
  })
  symlinkSync(`${hostname()}-${pid}`, lockOf(dir))
  try {
    const { error, ran } = await attempt('unreadable-stat', dir)
    assert.match(error.message, /held/)
    assert.equal(ran, false, 'the launch stopped before Chrome')
    assert.ok(locked(dir), 'the lock stays')
  } finally {
    process.kill(pid)
  }
})

test('(3) a live process with no --user-data-dir= holds when its executable is the Chrome this Account would run', { timeout: 30_000 }, async () => {
  const dir = join(root, 'default-dir-chrome')
  mkdirSync(dir, { recursive: true })
  const fakeChrome = join(root, 'account-chrome')
  symlinkSync(realpathSync(process.execPath), fakeChrome)
  const pid = await spawnHeld(fakeChrome, ['-e', 'setTimeout(() => {}, 300000)'], {
    detached: true,
    stdio: 'ignore',
  })
  symlinkSync(`${hostname()}-${pid}`, lockOf(dir))
  try {
    const { error } = await attempt('default-dir-chrome', dir, { executablePath: fakeChrome })
    assert.match(error.message, /held/)
    assert.ok(locked(dir), 'the lock stays')
  } finally {
    process.kill(pid)
  }
})

test('(4) a live process whose command line cannot be read holds through launch and foreignHolder, keeping all three Singleton files', {
  timeout: 30_000,
}, async () => {
  const dir = join(root, 'unreadable-cmdline')
  mkdirSync(dir, { recursive: true })
  symlinkSync(`${hostname()}-${process.pid}`, lockOf(dir))
  writeFileSync(join(dir, 'SingletonCookie'), 'cookie')
  writeFileSync(join(dir, 'SingletonSocket'), 'socket')
  const proc: ProcReader = { ...defaultProc, cmdline: () => undefined }
  const { error, ran } = await attempt('unreadable-cmdline', dir, { proc })
  assert.match(error.message, /held/)
  assert.equal(ran, false, 'the launch refused before Chrome ran')
  assert.ok(locked(dir), 'SingletonLock stays')
  assert.ok(existsSync(join(dir, 'SingletonCookie')), 'SingletonCookie stays')
  assert.ok(existsSync(join(dir, 'SingletonSocket')), 'SingletonSocket stays')
  assert.deepEqual(sessionOf(dir).foreignHolder(proc), { host: hostname(), pid: process.pid })
})

test('(5) holderText names the next step on the same host, and worker status explains a lock of another host when gone stays false', async () => {
  const dir = join(root, 'worker-other-host')
  mkdirSync(dir, { recursive: true })
  const otherHost = `${hostname()}-elsewhere`
  const sameHost = holderText(dir, { host: hostname(), pid: 4242 })
  assert.match(sameHost, /4242/)
  assert.match(sameHost, /free once that process ends/)

  symlinkSync(`${otherHost}-${process.pid}`, lockOf(dir))
  const worker = webWorker(
    {
      ref: 'web/chatgpt/lock-test',
      capabilities: ['chat'],
      command: '/bin/true',
      version: async () => '1.0',
      site: { ...CHATGPT, map: MAP },
      web: webDefaults(dir, MAP),
      subprocess: realSubprocess(),
    },
    memoryArtifacts().artifacts,
    join(root, 'attempts'),
  )
  assert.equal(await worker.gone!('attempt-1'), false)
  assert.deepEqual(worker.capabilities, [])
  const status = await worker.status!()
  assert.equal(status.available, false)
  assert.ok(status.reason.includes(holderText(dir, { host: otherHost, pid: process.pid })), status.reason)
})
