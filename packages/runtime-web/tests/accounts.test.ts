/**
 * ADR-0018 decision 3: the `runtime-web` row owns its Accounts in its own `config.accounts` and registers its own Workers; it reads no other
 * Runtime's config. A refused Account is listed with its reason and the others go on. The row's config rules are asserted through `apply`.
 * No browser: nothing here starts one.
 */
import assert from 'node:assert/strict'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { WorkerPort } from '@system/work/contract'
import { apply, type AccountConfig, type Config } from '../src/index.ts'
import { offeredTiers } from '../src/worker.ts'
import { MAP } from './chatgpt-site.ts'

const root = mkdtempSync(join(tmpdir(), 'system-accounts-'))
after(() => rmSync(root, { recursive: true, force: true }))

interface Listing {
  ref: string
  status(): { runtime: string; available: boolean; reason: string; capabilities: string[]; label?: string }
}

/** Any executable: the row only needs the configured Chrome path to exist, nothing is launched. */
const CHROME = process.execPath

/** Mount the row on a bare context; what it listed, the Workers it registered, and the services it read. */
function mount(accounts: Partial<AccountConfig>[], row: Omit<Config, 'accounts'> = {}) {
  const listings: Listing[] = []
  const workers: WorkerPort[] = []
  const read: string[] = []
  const effects: Array<() => void> = []
  const services: Record<string, unknown> = {
    capabilities: {
      registerListing: (listing: Listing) => {
        listings.push(listing)
        return () => {}
      },
      registerWorker: (worker: WorkerPort) => {
        workers.push(worker)
        return () => {}
      },
    },
    artifacts: {},
    subprocess: {},
    dshHomePath: (...segments: string[]) => join(root, ...segments),
  }
  const ctx = {
    get: (key: string) => {
      read.push(key)
      return services[key]
    },
    registry: { values: () => [] },
    effect: (setup: () => () => void) => {
      effects.push(setup())
    },
    logger: () => ({ info() {}, error() {} }),
    provide: () => {},
  }
  apply(ctx as never, {
    ...row,
    accounts: accounts.map((own, i) => ({ ref: `web/chatgpt/a${i}`, site: 'chatgpt', capabilities: ['research'], chromePath: CHROME, ...own })),
  })
  return { listings, workers, read, unload: () => effects.forEach((dispose) => dispose()) }
}
const reasons = (listings: Listing[]) => listings.map((l) => l.status().reason)

test('every Account of the row is listed from its own config, its capabilities the web abilities with what the profile grants', () => {
  const { listings } = mount([
    { ref: 'web/chatgpt/1', label: 'main' },
    { ref: 'web/chatgpt/second', capabilities: ['research.lane-b'] },
  ])
  assert.deepEqual(
    listings.map((l) => l.ref),
    ['web/chatgpt/1', 'web/chatgpt/second'],
  )
  const [first, second] = listings.map((l) => l.status())
  // `site.<id>` is how a Workflow step names the provider it wants.
  assert.deepEqual([first!.runtime, first!.label, first!.capabilities.slice(0, 3)], ['web', 'main', ['site.chatgpt', 'web.search', 'research']])
  assert.deepEqual(second!.capabilities.slice(0, 3), ['site.chatgpt', 'web.search', 'research.lane-b'])
  // The tiers the installed map offers come after the abilities and the grant.
  for (const status of [first!, second!])
    assert.ok(
      status.capabilities.slice(4).every((c) => c.startsWith('tier.')),
      status.capabilities.join(', '),
    )
})

test("the row reads only the services it injects, never another Runtime's", () => {
  const { read } = mount([{}])
  assert.deepEqual([...new Set(read)].sort(), ['artifacts', 'capabilities', 'dshHomePath', 'subprocess'].sort())
})

test('an Account the row refuses is listed unavailable with its reason, registers no Worker, and the others are still tried', () => {
  const { listings, workers } = mount([
    { ref: 'web/no-such-site/default', site: 'no-such-site' },
    { ref: 'web/default' },
    { site: undefined },
    { ref: 'web/chatgpt/fine' },
  ])
  const [unknown, badRef, noSite, fine] = listings.map((l) => l.status())
  assert.match(unknown!.reason, /no-such-site/)
  assert.match(unknown!.reason, /chatgpt/, 'it names the registered sites')
  assert.match(badRef!.reason, /web\/default/)
  assert.match(noSite!.reason, /site/)
  assert.deepEqual(
    [unknown, badRef, noSite].map((s) => s!.available),
    [false, false, false],
  )
  assert.deepEqual(
    workers.map((w) => w.ref),
    ['web/chatgpt/fine'],
  )
  assert.equal(fine!.available, true)
})

test('an Account of each shipped Site offers exactly `web.search` among the `web.` capabilities', () => {
  const { workers } = mount([{}, { ref: 'web/gemini/a1', site: 'gemini' }])
  for (const worker of workers) assert.deepEqual(worker.capabilities.filter((c) => c.startsWith('web.')).sort(), ['web.search'], worker.ref)
  assert.equal(workers.length, 2)
})

test('maxConcurrentAttempts is 1 by default, the row sets it for every Account and an Account overrides it', () => {
  const { workers } = mount([{}, { maxConcurrentAttempts: 3 }])
  assert.deepEqual(
    workers.map((w) => w.maxConcurrentAttempts),
    [1, 3],
  )
  const viaRow = mount([{}, { maxConcurrentAttempts: 4 }], { maxConcurrentAttempts: 2 })
  assert.deepEqual(
    viaRow.workers.map((w) => w.maxConcurrentAttempts),
    [2, 4],
  )
})

test('a maxConcurrentAttempts that is not a whole number of 1 or more is refused with a reason', () => {
  const { listings, workers } = mount([{ maxConcurrentAttempts: 0 }, { maxConcurrentAttempts: 1.5 }])
  assert.deepEqual(workers, [])
  for (const status of listings.map((l) => l.status())) {
    assert.equal(status.available, false)
    assert.match(status.reason, /maxConcurrentAttempts/)
  }
})

test('`sites` adds a Site: its Account registers, and a listed file that does not load refuses only its own Site’s Accounts', () => {
  const dir = mkdtempSync(join(root, 'sites-'))
  copyFileSync(new URL('./fake-other.ui.yaml', import.meta.url), join(dir, 'fake-other.ui.yaml'))
  writeFileSync(join(dir, 'broken.ui.yaml'), 'schema: [not a map\n')
  const { listings, workers } = mount(
    [{ ref: 'web/fake-other/one', site: 'fake-other' }, { ref: 'web/broken/one', site: 'broken' }, { ref: 'web/chatgpt/one' }],
    { sites: [join(dir, 'fake-other.ui.yaml'), join(dir, 'broken.ui.yaml')] },
  )
  assert.deepEqual(
    workers.map((w) => w.ref),
    ['web/fake-other/one', 'web/chatgpt/one'],
  )
  assert.match(reasons(listings)[1]!, /did not load/)
})

test('on a Site with no Power control the model is the level: an Account offers the tiers its `models` names, and none without them', () => {
  const dir = mkdtempSync(join(root, 'sites-'))
  copyFileSync(new URL('./fake-other.ui.yaml', import.meta.url), join(dir, 'fake-other.ui.yaml'))
  const { workers } = mount(
    [
      { ref: 'web/fake-other/named', site: 'fake-other', models: { frontier: 'Deep', standard: 'Fast' } },
      { ref: 'web/fake-other/plain', site: 'fake-other' },
    ],
    { sites: [join(dir, 'fake-other.ui.yaml')] },
  )
  assert.deepEqual(
    workers.map((worker) => worker.capabilities.filter((c) => c.startsWith('tier.'))),
    [['tier.standard', 'tier.frontier'], []],
  )
})

test('a `models` key that is not a tier is refused', () => {
  const { listings, workers } = mount([{ models: { fast: 'x' } as never }, { models: { frontier: 'Pro' } }])
  assert.deepEqual(
    workers.map((w) => w.ref),
    ['web/chatgpt/a1'],
  )
  assert.match(reasons(listings)[0]!, /fast/)
})

test('a `timeouts` key that is not a clock is refused: a misspelt clock would silently keep its default', () => {
  const { listings, workers } = mount([{ timeouts: { anwser: 60 } as never }, { timeouts: { answer: 60, sendAck: 5 } }])
  assert.match(reasons(listings)[0]!, /timeouts\.anwser is not a clock; the clocks are .*\banswer\b.*\bsendAck\b/)
  assert.deepEqual(
    workers.map((w) => w.ref),
    ['web/chatgpt/a1'],
  )
})

test('`keepChromeSeconds` is a number of seconds, 0 or more, on the Account or the row; anything else is refused', () => {
  const { listings, workers } = mount([{ keepChromeSeconds: -1 }, { keepChromeSeconds: 0 }, { keepChromeSeconds: 600 }, {}], { keepChromeSeconds: 300 })
  assert.match(reasons(listings)[0]!, /keepChromeSeconds is -1; it must be a number of seconds, 0 or more/)
  assert.deepEqual(
    workers.map((w) => w.ref),
    ['web/chatgpt/a1', 'web/chatgpt/a2', 'web/chatgpt/a3'],
  )
  assert.match(reasons(mount([{}], { keepChromeSeconds: Number.NaN }).listings)[0]!, /keepChromeSeconds is NaN/)
})

test('`attemptTimeoutMinutes` is a number of minutes above 0, on the Account or the row; anything else is refused', () => {
  const { listings, workers } = mount([{ attemptTimeoutMinutes: 0 }, { attemptTimeoutMinutes: -5 }, { attemptTimeoutMinutes: 90 }, {}])
  assert.match(reasons(listings)[0]!, /attemptTimeoutMinutes is 0; it must be a number of minutes above 0/)
  assert.match(reasons(listings)[1]!, /attemptTimeoutMinutes is -5/)
  assert.deepEqual(
    workers.map((w) => w.ref),
    ['web/chatgpt/a2', 'web/chatgpt/a3'],
  )
  assert.match(reasons(mount([{}], { attemptTimeoutMinutes: Number.NaN }).listings)[0]!, /attemptTimeoutMinutes is NaN/)
})

test('one ref on two Accounts: neither registers, which of the two is meant being unknown', () => {
  const { listings, workers } = mount([
    { ref: 'web/chatgpt/same', profileDir: 'web/one' },
    { ref: 'web/chatgpt/same', profileDir: 'web/two' },
    { profileDir: 'web/three' },
  ])
  assert.deepEqual(reasons(listings).slice(0, 2), Array(2).fill('the ref web/chatgpt/same is given to 2 Accounts of this row; each Account has its own'))
  assert.deepEqual(
    workers.map((w) => w.ref),
    ['web/chatgpt/a2'],
  )
})

test('two Accounts on one profile directory: the second is refused, a profile being one Chrome and one health record', () => {
  const { listings, workers } = mount([{ profileDir: 'web/shared' }, { profileDir: 'web/shared/' }, { profileDir: 'web/own' }])
  assert.match(reasons(listings)[1]!, /profileDir .*web\/shared is the profile of web\/chatgpt\/a0/)
  assert.deepEqual(
    workers.map((w) => w.ref),
    ['web/chatgpt/a0', 'web/chatgpt/a2'],
  )
})

test('a url is https unless the host is this machine', () => {
  const { listings, workers } = mount([{ url: 'http://example.com/' }, { url: 'http://127.0.0.1:9/' }, { url: 'https://example.com/' }])
  assert.deepEqual(
    workers.map((w) => w.ref),
    ['web/chatgpt/a1', 'web/chatgpt/a2'],
  )
  assert.match(reasons(listings)[0]!, /https/)
})

// WW8b: an Account offers the tiers when its Site map binds a Power control and the generic Procedures run it.
test('a web account offers the three tiers when the map binds Power', () => {
  assert.deepEqual(offeredTiers(MAP), ['tier.economy', 'tier.standard', 'tier.frontier'])
  const { 'model.power': _, ...elements } = MAP.elements
  assert.deepEqual(offeredTiers({ ...MAP, elements }), [])
})

test('a registered web Worker reports the one list it is matched against, its Runtime abilities included (2026-12-01: `system workers` showed no web.search)', async () => {
  const { workers } = mount([{ capabilities: ['research.lane-b'] }])
  const port = workers[0]!
  const status = await port.status!()
  assert.deepEqual(status.capabilities, port.capabilities)
  assert.ok(port.capabilities.includes('web.search') && port.capabilities.includes('research.lane-b'))
})

test("a web Worker's Provider is its Site's, as the UI map names it: OpenAI for ChatGPT, Google for Gemini", () => {
  const { workers } = mount([{ ref: 'web/chatgpt/1' }, { ref: 'web/gemini/1', site: 'gemini' }])
  assert.deepEqual(
    workers.map((w) => w.provider),
    ['openai', 'google'],
  )
})

test('`driftFailures` is a whole number above 0 on the Account; anything else is refused', () => {
  const { listings, workers } = mount([{ driftFailures: 0 }, { driftFailures: -1 }, { driftFailures: 1.5 }, { driftFailures: 2 }, {}])
  assert.match(reasons(listings)[0]!, /driftFailures is 0; it must be a whole number above 0/)
  assert.match(reasons(listings)[1]!, /driftFailures is -1/)
  assert.match(reasons(listings)[2]!, /driftFailures is 1\.5/)
  assert.deepEqual(
    workers.map((w) => w.ref),
    ['web/chatgpt/a3', 'web/chatgpt/a4'],
  )
  assert.match(reasons(mount([{ driftFailures: Number.NaN }]).listings)[0]!, /driftFailures is NaN/)
})

test('unloading the row ends the browser session of each Account; mounting it again gives a session that works', async () => {
  const profile = join(root, 'web', 'unload')
  const first = mount([{ profileDir: profile }])
  assert.equal((await first.workers[0]!.status!()).available, true)
  first.unload()
  assert.equal((await first.workers[0]!.status!()).available, false, 'the unloaded row’s session takes no tab')
  const again = mount([{ profileDir: profile }])
  assert.equal((await again.workers[0]!.status!()).available, true, 'the next apply of the same process gets a working session')
})

test('a clock of 0, a `maxOutsideChars` that is not a whole number of 0 or more, and an empty `cooldownSeconds` are refused with their reason', () => {
  const { listings, workers } = mount([
    { timeouts: { answer: 0 } },
    { maxOutsideChars: -1 },
    { maxOutsideChars: 1.5 },
    { maxOutsideChars: 0 },
    { cooldownSeconds: [] },
    { cooldownSeconds: [30, 0] },
  ])
  const [clock, negative, fraction, zero, empty, zeroStep] = listings.map((l) => l.status())
  assert.match(clock!.reason, /timeouts\.answer is 0; it must be a number of seconds above 0/)
  assert.match(negative!.reason, /maxOutsideChars is -1; it must be a whole number of characters, 0 or more/)
  assert.match(fraction!.reason, /maxOutsideChars is 1\.5/)
  assert.match(empty!.reason, /cooldownSeconds is \[\]; it must be a list of seconds above 0/)
  assert.match(zeroStep!.reason, /cooldownSeconds is \[30,0\]/)
  assert.deepEqual(
    [clock, negative, fraction, empty, zeroStep].map((s) => s!.available),
    [false, false, false, false, false],
  )
  assert.equal(zero!.available, true, '0 characters outside the blocks is a rule, not an error')
  assert.deepEqual(
    workers.map((w) => w.ref),
    ['web/chatgpt/a3'],
  )
})

test('an Account on a Site whose map sets `answerStableMs: 0` is accepted: the map’s 0 is not the Account’s clock', () => {
  const dir = mkdtempSync(join(root, 'zero-'))
  const text = readFileSync(new URL('./fake-other.ui.yaml', import.meta.url), 'utf8')
  assert.match(text, /^ {2}answerStableMs: 400$/m, 'the fixture sets the clock to replace')
  writeFileSync(join(dir, 'fake-other.ui.yaml'), text.replace(/^ {2}answerStableMs: 400$/m, '  answerStableMs: 0'))
  const { listings, workers } = mount([{ ref: 'web/fake-other/zero', site: 'fake-other' }], { sites: [join(dir, 'fake-other.ui.yaml')] })
  assert.equal(listings[0]!.status().available, true, listings[0]!.status().reason)
  assert.deepEqual(
    workers.map((w) => w.ref),
    ['web/fake-other/zero'],
  )
})

test('an Account’s own `timeouts.answer` beats the `answerTimeoutMs` of its map', () => {
  const dir = mkdtempSync(join(root, 'own-'))
  const text = readFileSync(new URL('./fake-other.ui.yaml', import.meta.url), 'utf8')
  assert.match(text, /^ {2}answerTimeoutMs: 20000$/m, 'the fixture sets the clock the Account overrides')
  writeFileSync(join(dir, 'fake-other.ui.yaml'), text)
  const { listings, workers } = mount([{ ref: 'web/fake-other/own', site: 'fake-other', timeouts: { answer: 5 } }], {
    sites: [join(dir, 'fake-other.ui.yaml')],
  })
  assert.equal(listings[0]!.status().available, true, listings[0]!.status().reason)
  assert.deepEqual(
    workers.map((w) => w.ref),
    ['web/fake-other/own'],
  )
})
