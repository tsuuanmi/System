/**
 * weblock-2: a profile lock is stale only when it names this host and no process has its pid, or that process's command line
 * can be read and names no `--user-data-dir` that is the profile. Everything else is held, and nothing is deleted.
 */
import assert from 'node:assert/strict'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { launch } from '../src/launch.ts'
import { webDefaults } from '../src/config.ts'
import { BrowserSession } from '../src/session.ts'
import { realSubprocess } from '../../testing/support/process.ts'
import { MAP } from './chatgpt-site.ts'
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
async function attempt(name: string, dir: string): Promise<{ error: Error; ran: boolean }> {
  const { ran, web } = reached(name, dir)
  const saved = process.env.SYSTEM_NO_BROWSER
  delete process.env.SYSTEM_NO_BROWSER
  try {
    const error = await launch(web, display).then(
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
