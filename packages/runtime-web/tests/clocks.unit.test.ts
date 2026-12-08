/**
 * The web Runtime's clocks, Chrome lookup and temporary directory (operator rule, intent 207bc2d27ebf): generous defaults read
 * from config, Chrome found on `PATH`, `TMPDIR` honoured. No browser starts, nothing waits for real time.
 */
import assert from 'node:assert/strict'
import { chmodSync, existsSync, readFileSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { after, mock, test } from 'node:test'
import { syncBuiltinESMExports } from 'node:module'
import { TIMEOUT_DEFAULTS, clockMs, launchTimeoutMs, navigationMs, procedureMap, webDefaults } from '../src/config.ts'
import { chromeTmpdir } from '../src/launch.ts'
import { systemChromes } from '../src/chrome.ts'
import { MAP } from './chatgpt-site.ts'
import { loadUiMap } from '../src/driver/ui-ops/map.ts'
import { shippedSite } from '../src/sites.ts'

const root = mkdtempSync(join(tmpdir(), 'system-clocks-'))
after(() => rmSync(root, { recursive: true, force: true }))

/** Run `body` with `values` set in the environment, restored after. */
function withEnv(values: Record<string, string | undefined>, body: () => void): void {
  const saved = Object.fromEntries(Object.keys(values).map((k) => [k, process.env[k]]))
  const set = (from: Record<string, string | undefined>): void => {
    for (const [k, v] of Object.entries(from))
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
  }
  set(values)
  try {
    body()
  } finally {
    set(saved)
  }
}

test('the defaults are generous and come from one place', () => {
  const web = webDefaults(join(root, 'p'), MAP)
  assert.deepEqual(web.timeouts, TIMEOUT_DEFAULTS)
  assert.ok(TIMEOUT_DEFAULTS.close > 0, 'a tab closing has a clock of its own')
  assert.ok(TIMEOUT_DEFAULTS.load >= 120 && TIMEOUT_DEFAULTS.answer >= 1800 && TIMEOUT_DEFAULTS.launch >= 120 && TIMEOUT_DEFAULTS.backstop >= 6 * 3600)
  assert.ok(TIMEOUT_DEFAULTS.screenshot >= 30 && TIMEOUT_DEFAULTS.diagnostics >= 30 && TIMEOUT_DEFAULTS.launchGrace >= 10)
  // An account's own number wins, in seconds; one that sets none gets the default.
  assert.equal(clockMs({ ...web, timeouts: { load: 5, answer: 5, stable: 1 } }, 'load'), 5000)
  assert.equal(clockMs({ ...web, timeouts: { load: 5, answer: 5, stable: 1 } }, 'backstop'), TIMEOUT_DEFAULTS.backstop * 1000)
  assert.equal(launchTimeoutMs({ ...web, timeouts: { load: 5, answer: 5, stable: 1, launch: 7 } }), 7000)
})

test('a navigation is bounded by the loading backstop, not by the idle page clock', () => {
  const web = webDefaults(join(root, 'p'), MAP)
  assert.equal(navigationMs({ ...web, timeouts: { ...web.timeouts, load: 1.5 } }), TIMEOUT_DEFAULTS.loadBackstop * 1000)
  assert.equal(navigationMs({ ...web, timeouts: { ...web.timeouts, loadBackstop: 90 } }), 90_000)
})

test("the Procedures get the account's idle limit and backstops as the map's settings", () => {
  const web = webDefaults(join(root, 'p'), MAP)
  const { settings } = procedureMap({ ...web, timeouts: { ...web.timeouts, answer: 600, backstop: 7200, loadBackstop: 900 } }, MAP)
  assert.equal(settings.answerTimeoutMs, 600_000)
  assert.equal(settings.answerBackstopMs, 7_200_000)
  assert.equal(settings.loadBackstopMs, 900_000)
})

test('a system Chrome is found on PATH by its names, in order, wherever PATH puts it', () => {
  const bin = join(root, 'bin')
  const other = join(root, 'other')
  const make = (dir: string, name: string): string => {
    mkdirSync(dir, { recursive: true })
    const path = join(dir, name)
    writeFileSync(path, '#!/bin/sh\n')
    chmodSync(path, 0o755)
    return path
  }
  const chromium = make(bin, 'chromium')
  const google = make(other, 'google-chrome')
  withEnv({ PATH: `${bin}:${other}` }, () =>
    assert.deepEqual(systemChromes(), [google, chromium], 'google-chrome comes before chromium, from the directory that has it'),
  )
  withEnv({ PATH: bin }, () => assert.deepEqual(systemChromes(), [chromium]))
  withEnv({ PATH: join(root, 'nowhere') }, () => assert.deepEqual(systemChromes(), []))
})

test("Chrome's TMPDIR is the usual one, or a short owner-only directory under XDG_RUNTIME_DIR, else the platform's own", () => {
  const deep = join(root, 'x'.repeat(60))
  mkdirSync(deep, { recursive: true })
  const runtime = join(root, 'run')
  mkdirSync(runtime, { recursive: true })
  withEnv({ TMPDIR: deep, XDG_RUNTIME_DIR: runtime }, () => {
    // The root is short enough only when the test's own temp directory is: otherwise the runtime directory is not a candidate either.
    const short = chromeTmpdir()
    assert.ok(short.length <= 55, short)
    assert.equal(statSync(short).mode & 0o777, 0o700)
    if (runtime.length + 30 <= 55) assert.ok(short.startsWith(runtime), `${short} is under ${runtime}`)
  })
  withEnv({ TMPDIR: deep, XDG_RUNTIME_DIR: undefined }, () => {
    const short = chromeTmpdir()
    assert.ok(short.length <= 55, short)
    assert.ok(!short.startsWith(deep), 'never the deep directory')
  })
  withEnv({ TMPDIR: join(root, 'short') }, () => {
    mkdirSync(join(root, 'short'), { recursive: true })
    if (join(root, 'short').length <= 55) assert.equal(chromeTmpdir(), join(root, 'short'))
  })
})

test('chromeTmpdir throws when no short directory can be had, and when the short directory is not a directory of this user', (t) => {
  const deep = join(root, 'y'.repeat(60))
  mkdirSync(deep, { recursive: true })
  // The platform's own directory is made deep too: `launch.ts` reads `tmpdir` from the module, so the module's export is replaced for the call.
  const deepPlatform = mock.method(os, 'tmpdir', () => deep)
  syncBuiltinESMExports()
  try {
    withEnv({ TMPDIR: deep, XDG_RUNTIME_DIR: undefined }, () =>
      assert.throws(() => chromeTmpdir(), /too deep for Chrome's profile socket.*set TMPDIR to a shorter directory/),
    )
    withEnv({ TMPDIR: deep, XDG_RUNTIME_DIR: deep }, () => assert.throws(() => chromeTmpdir(), /too deep for Chrome's profile socket/))
  } finally {
    deepPlatform.mock.restore()
    syncBuiltinESMExports()
  }
  // A symlink where the short directory should be is not a directory of this user, whatever it points at. The runtime directory must be short
  // enough to be a candidate, which this test's own temp directory may not be: `/tmp` is the one short place, and a machine without it skips this half.
  if (!existsSync('/tmp')) return t.skip('no short directory to hold the runtime directory')
  const runtime = mkdtempSync('/tmp/sc-')
  after(() => rmSync(runtime, { recursive: true, force: true }))
  mkdirSync(join(runtime, 'elsewhere'))
  symlinkSync(join(runtime, 'elsewhere'), join(runtime, `system-chrome-${userInfo().uid}`))
  withEnv({ TMPDIR: deep, XDG_RUNTIME_DIR: runtime }, () => assert.throws(() => chromeTmpdir(), /is not a directory of this user/))
})

test("a map's answer clocks take effect: the Account's own, then the map's settings, then the default", () => {
  const map = mapWith(['answerTimeoutMs: 600000'])
  const web = webDefaults(join(root, 'p'), map)
  assert.equal(procedureMap(web, map).settings.answerTimeoutMs, 600_000)
  assert.equal(clockMs(web, 'answer'), 600_000)
  const base = webDefaults(join(root, 'p'), MAP)
  assert.equal(procedureMap(base, MAP).settings.answerTimeoutMs, 1_800_000)
  const own = { ...web, timeouts: { ...web.timeouts, answer: 300 } }
  assert.equal(procedureMap(own, map).settings.answerTimeoutMs, 300_000)
  assert.equal(clockMs(own, 'answer'), 300_000)
})

/** The shipped chatgpt map as text with `settings` lines replaced by `lines`. */
function mapWith(lines: string[]) {
  const text = readFileSync(new URL('../ui/chatgpt.ui.yaml', import.meta.url), 'utf8')
  const settings = /^settings:\n(?:[ #].*\n|\n)*/m.exec(text)![0]
  return loadUiMap(text.replace(settings, `settings:\n${lines.map((l) => `  ${l}`).join('\n')}\n`))
}

test("a map's hash tells which clocks its file set: `answerStableMs` set or left unset gives different hashes", () => {
  const set = mapWith(['answerTimeoutMs: 600000', 'answerStableMs: 1500'])
  const unset = mapWith(['answerTimeoutMs: 600000'])
  assert.notEqual(set.hash, unset.hash)
})

test("a map's hash does not change with the order of its settings keys", () => {
  const a = mapWith(['answerTimeoutMs: 600000', 'answerStableMs: 1500'])
  const b = mapWith(['answerStableMs: 1500', 'answerTimeoutMs: 600000'])
  assert.equal(a.hash, b.hash)
})

test('the shipped maps set three of the clocks (answer, backstop, loadBackstop), not stable: an Account on one gets those numbers and the default stable', () => {
  for (const name of ['chatgpt', 'gemini']) {
    const web = webDefaults(join(root, 'p'), shippedSite(name).map)
    assert.deepEqual(web.timeouts, { ...TIMEOUT_DEFAULTS, answer: 1800, stable: 3, backstop: 21600, loadBackstop: 1800 }, name)
    assert.equal(web.timeouts.answer, 1800, name)
    assert.equal(web.timeouts.stable, 3, name)
    assert.equal(web.timeouts.backstop, 21600, name)
    assert.equal(web.timeouts.loadBackstop, 1800, name)
  }
})

test('a copy of a loaded map gives the same clocks: which settings the file set is part of the map', () => {
  const map = mapWith(['answerStableMs: 1500'])
  assert.equal(webDefaults(join(root, 'p'), map).timeouts.stable, 1.5)
  assert.deepEqual(webDefaults(join(root, 'p'), { ...map }).timeouts, webDefaults(join(root, 'p'), map).timeouts)
})

test('each of the four settings a map file sets is the clock of its name, in seconds', () => {
  const table: Array<[string, 'stable' | 'answer' | 'backstop' | 'loadBackstop', number]> = [
    ['answerStableMs', 'stable', 2],
    ['answerTimeoutMs', 'answer', 60],
    ['answerBackstopMs', 'backstop', 7200],
    ['loadBackstopMs', 'loadBackstop', 90],
  ]
  for (const [setting, clock, seconds] of table) {
    const web = webDefaults(join(root, 'p'), mapWith([`${setting}: ${seconds * 1000}`]))
    assert.deepEqual(web.timeouts, { ...TIMEOUT_DEFAULTS, [clock]: seconds }, setting)
  }
})

test('a map that sets a clock to 0 gives the default: an Account may not set 0', () => {
  assert.equal(webDefaults(join(root, 'p'), mapWith(['answerStableMs: 0'])).timeouts.stable, 3)
})
