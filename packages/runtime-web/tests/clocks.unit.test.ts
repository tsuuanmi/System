/**
 * The web Runtime's clocks, Chrome lookup and temporary directory (operator rule, intent 207bc2d27ebf): generous defaults read
 * from config, Chrome found on `PATH`, `TMPDIR` honoured. No browser starts, nothing waits for real time.
 */
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { shippedMap } from '../src/driver/index.ts'
import { SITES, TIMEOUT_DEFAULTS, chromeTmpdir, clockMs, launchTimeoutMs, navigationMs, procedureMap, webDefaults } from '../src/chatgpt.ts'
import { systemChromes } from '../src/chrome.ts'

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
  const web = webDefaults(join(root, 'p'))
  assert.deepEqual(web.timeouts, { ...TIMEOUT_DEFAULTS })
  assert.ok(TIMEOUT_DEFAULTS.load >= 120 && TIMEOUT_DEFAULTS.answer >= 1800 && TIMEOUT_DEFAULTS.launch >= 120 && TIMEOUT_DEFAULTS.backstop >= 6 * 3600)
  assert.ok(TIMEOUT_DEFAULTS.screenshot >= 30 && TIMEOUT_DEFAULTS.diagnostics >= 30 && TIMEOUT_DEFAULTS.launchGrace >= 10)
  // An account's own number wins, in seconds; one that sets none gets the default.
  assert.equal(clockMs({ ...web, timeouts: { load: 5, answer: 5, stable: 1 } }, 'load'), 5000)
  assert.equal(clockMs({ ...web, timeouts: { load: 5, answer: 5, stable: 1 } }, 'backstop'), TIMEOUT_DEFAULTS.backstop * 1000)
  assert.equal(launchTimeoutMs({ ...web, timeouts: { load: 5, answer: 5, stable: 1, launch: 7 } }), 7000)
})

test('a navigation is bounded by the loading backstop, not by the idle page clock', () => {
  const web = webDefaults(join(root, 'p'))
  assert.equal(navigationMs({ ...web, timeouts: { ...web.timeouts, load: 1.5 } }), TIMEOUT_DEFAULTS.loadBackstop * 1000)
  assert.equal(navigationMs({ ...web, timeouts: { ...web.timeouts, loadBackstop: 90 } }), 90_000)
})

test("the Procedures get the account's idle limit and backstops as the map's settings", () => {
  const web = webDefaults(join(root, 'p'))
  const { settings } = procedureMap({ ...web, timeouts: { ...web.timeouts, answer: 600, backstop: 7200, loadBackstop: 900 } }, shippedMap())
  assert.equal(settings.answerTimeoutMs, 600_000)
  assert.equal(settings.answerBackstopMs, 7_200_000)
  assert.equal(settings.loadBackstopMs, 900_000)
})

test("the site's home is the UI map's origin, not a literal of this package", () => {
  assert.equal(SITES.chatgpt!.url, `${shippedMap().site!.origin}/`)
  assert.equal(webDefaults(join(root, 'p')).url, SITES.chatgpt!.url)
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
