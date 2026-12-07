/**
 * Which Chrome the `web` Runtime runs (chrome.ts): the configured path,
 * `CHROME_PATH`, a system Chrome as new as the engine's Chromium, else the pinned
 * managed build, Google's own package. No browser is started and nothing leaves the machine: the package is a stand-in
 * built here and served from this process.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { after, test } from 'node:test'
import { startsBrowser } from '../../testing/support/browser-test.ts'
import { CHROME_LOCK, discoverChrome, engineChromiumMajor, installManagedChrome, managedChromePath } from '../src/chrome.ts'

assert.ok(startsBrowser) // discoverChrome runs the stand-in `--version`: a browser start, so this file is in test:web
const root = mkdtempSync(join(tmpdir(), 'system-chrome-'))
after(() => rmSync(root, { recursive: true, force: true }))

/** A "Chrome" that reports `version`. */
function fakeChrome(name: string, version: string): string {
  const path = join(root, name)
  writeFileSync(path, `#!/bin/sh\necho "Google Chrome ${version}"\n`)
  chmodSync(path, 0o755)
  return path
}

test('the engine is Chromium 140 or newer, and the pin is not older than it', () => {
  assert.ok(engineChromiumMajor() >= 140)
  assert.ok(Number(CHROME_LOCK.version.split('.')[0]) >= engineChromiumMajor())
})

test('the choice is the configured path, CHROME_PATH, a recent system Chrome, then the managed build', () => {
  const old = fakeChrome('old', '95.0.4638.54')
  const recent = fakeChrome('recent', `${engineChromiumMajor()}.0.1.2`)
  const managedDir = join(root, 'browsers')
  const was = process.env.CHROME_PATH
  try {
    delete process.env.CHROME_PATH
    assert.deepEqual(discoverChrome(old, { managedDir }), { path: old, source: 'configured' })
    assert.throws(() => discoverChrome(join(root, 'missing'), { managedDir }), /does not exist/)
    assert.deepEqual(discoverChrome(undefined, { standard: [old, recent], managedDir }), { path: recent, source: 'system' })
    assert.deepEqual(
      discoverChrome(undefined, { standard: [old], managedDir }),
      { path: managedChromePath(managedDir), source: 'managed' },
      'a Chrome 95 is too old for the engine',
    )
    process.env.CHROME_PATH = old
    assert.deepEqual(discoverChrome(undefined, { standard: [recent], managedDir }), { path: old, source: 'env' })
  } finally {
    if (was === undefined) delete process.env.CHROME_PATH
    else process.env.CHROME_PATH = was
  }
})

test('the managed Chrome is installed once, on first use, with one install for concurrent callers', async () => {
  const dir = join(root, 'managed')
  let installs = 0
  const install = async (_: unknown, into: string) => {
    installs++
    await new Promise((resolve) => setTimeout(resolve, 50))
    mkdirSync(into)
  }
  const paths = await Promise.all([installManagedChrome({ dir, install }), installManagedChrome({ dir, install })])
  assert.equal(installs, 1)
  assert.deepEqual(paths, [managedChromePath(dir), managedChromePath(dir)])
  await assert.rejects(
    installManagedChrome({
      dir: join(root, 'fails'),
      install: async () => {
        throw new Error('offline\nmore')
      },
    }),
    /could not install Google Chrome .*: offline$/,
  )
})

test('a place left without its executable is not a Chrome: the install replaces it', async () => {
  const dir = join(root, 'leftover')
  const path = managedChromePath(dir)
  const place = join(dir, 'google-chrome', CHROME_LOCK.version)
  mkdirSync(place, { recursive: true })
  writeFileSync(join(place, 'stray'), 'left by an interrupted delete')
  const install = async (_: unknown, into: string) => {
    const executable = join(into, relative(place, path))
    mkdirSync(dirname(executable), { recursive: true })
    writeFileSync(executable, '#!/bin/sh\n')
  }
  assert.equal(await installManagedChrome({ dir, install }), path)
  assert.ok(existsSync(path))
  assert.equal(existsSync(join(place, 'stray')), false)
})

test('a Chrome another process put at the place meanwhile is the answer and is not removed', async () => {
  const dir = join(root, 'raced')
  const path = managedChromePath(dir)
  const place = join(dir, 'google-chrome', CHROME_LOCK.version)
  const install = async (_: unknown, into: string) => {
    mkdirSync(into, { recursive: true })
    writeFileSync(join(into, 'mine'), 'x')
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, '#!/bin/sh\n')
    writeFileSync(join(place, 'marker'), 'the first process')
  }
  assert.equal(await installManagedChrome({ dir, install }), path)
  assert.ok(existsSync(join(place, 'marker')))
  assert.ok(existsSync(path))
})

test('a place whose executable exists is returned and nothing is installed', async () => {
  const dir = join(root, 'present')
  const path = managedChromePath(dir)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, '#!/bin/sh\n')
  let installs = 0
  const install = async () => {
    installs++
  }
  assert.equal(await installManagedChrome({ dir, install }), path)
  assert.equal(installs, 0)
})

// Operator, 2026-12-06: the managed Chrome is Google's own, not Chrome for Testing (gemini.google.com loads whole far more often in it).
test("the managed Chrome is Google's own package: fetched, held to the lock's sha256 and unpacked, never installed; one that differs leaves nothing", async () => {
  // A package shaped like Google's, whose Chrome is a script.
  const tree = join(root, 'package')
  mkdirSync(join(tree, 'DEBIAN'), { recursive: true })
  mkdirSync(join(tree, 'opt', 'google', 'chrome'), { recursive: true })
  writeFileSync(
    join(tree, 'DEBIAN', 'control'),
    'Package: google-chrome-stable\nVersion: 999.0.1.2-1\nArchitecture: all\nMaintainer: test\nDescription: a stand-in\n',
  )
  writeFileSync(join(tree, 'opt', 'google', 'chrome', 'chrome'), '#!/bin/sh\necho "Google Chrome 999.0.1.2"\n')
  chmodSync(join(tree, 'opt', 'google', 'chrome', 'chrome'), 0o755)
  const deb = join(root, 'stand-in.deb')
  execFileSync('dpkg-deb', ['--build', '--root-owner-group', tree, deb], { stdio: 'ignore' })
  const bytes = readFileSync(deb)
  let fetched = 0
  const server = createServer((_, response) => {
    fetched++
    response.setHeader('content-type', 'application/vnd.debian.binary-package').end(bytes)
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  after(() => void server.close())
  const here = `${process.platform}-${process.arch}`
  const lock = (sha256: string) => ({
    version: '999.0.1.2',
    packages: { [here]: { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/chrome.deb`, sha256, executable: 'opt/google/chrome/chrome' } },
  })
  const good = lock(createHash('sha256').update(bytes).digest('hex'))

  const dir = join(root, 'own')
  const path = await installManagedChrome({ dir, lock: good })
  assert.equal(path, managedChromePath(dir, good))
  assert.match(execFileSync(path, ['--version'], { encoding: 'utf8' }), /^Google Chrome 999\.0\.1\.2/)
  assert.deepEqual(readdirSync(join(dir, 'google-chrome')), ['999.0.1.2'], 'the package and what it was unpacked into are gone')
  await installManagedChrome({ dir, lock: good })
  assert.equal(fetched, 1, 'a Chrome that is there is not fetched again')

  const other = join(root, 'differs')
  await assert.rejects(installManagedChrome({ dir: other, lock: lock('0'.repeat(64)) }), /could not install Google Chrome 999\.0\.1\.2 .*sha256/)
  assert.deepEqual(readdirSync(join(other, 'google-chrome')), [])

  await assert.rejects(installManagedChrome({ dir: join(root, 'elsewhere'), lock: { version: '999.0.1.2', packages: {} } }), /no package for .*chromePath/)
})
