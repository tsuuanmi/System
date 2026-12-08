/**
 * The Account's circuit breaker around attempts on the fake site (health.ts); each transition on its own is in health.test.ts.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { realSubprocess } from '../../testing/support/process.ts'
import { AccountHealth } from '../src/health.ts'
import { recheck } from '../src/recheck.ts'
import { launch } from '../src/launch.ts'
import { BrowserSession } from '../src/session.ts'
import { webWorker } from '../src/worker.ts'
import { MAP } from './chatgpt-site.ts'
import { account, blocks, evidenceOf, eventually, memory, request, root, site, skip, standInChrome, standInSession, task, web } from './attempt-support.ts'

let count = 0
/** An Account on `fake` with its health, its directory being its profile as in the Host. */
function healthy(config: ReturnType<typeof web>, extra: Parameters<typeof account>[1] = {}) {
  const dir = join(root, `account-${count++}`)
  const notices: string[] = []
  const health = new AccountHealth(dir, 'web/chatgpt/1', { log: (line) => notices.push(line) })
  return { health, notices, dir, acc: account({ ...config, profileDir: join(dir, 'profile') }, { health, maxConcurrentAttempts: 2, ...extra }) }
}
const saved = async (dir: string, health: AccountHealth) => {
  await health.settled()
  return JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8'))
}

test('a sign-in wall quarantines the Account: needs-sign-in on disk, one notice, and the Worker offers no capability', { skip, timeout: 60_000 }, async () => {
  const { acc, health, notices, dir } = healthy(web(await site({ signedIn: false })))
  const { artifacts } = memory()
  const worker = webWorker(acc, artifacts, join(root, 'attempts'))
  assert.deepEqual(worker.capabilities, ['research'])
  const result = await worker.run(request({ task: await task(artifacts, 'x') }, ['report']))
  assert.deepEqual(result.failure, { kind: 'signed-out', cause: 'reauth_required' })
  assert.equal((await saved(dir, health)).state, 'needs-sign-in')
  assert.equal(notices.length, 1)
  assert.deepEqual(worker.capabilities, [])
})

test('a sign-in wall met by two attempts at once quarantines the Account once: one notice', { skip, timeout: 60_000 }, async () => {
  const { acc, health, notices } = healthy(web(await site({ signedIn: false })))
  const { artifacts } = memory()
  const worker = webWorker(acc, artifacts, join(root, 'attempts'))
  const results = await Promise.all([1, 2].map(async () => worker.run(request({ task: await task(artifacts, 'x') }, ['report']))))
  for (const result of results) assert.deepEqual(result.failure, { kind: 'signed-out', cause: 'reauth_required' })
  assert.equal(health.record.state, 'needs-sign-in')
  assert.equal(notices.length, 1)
})

test('recheck on a signed-in site sends nothing and returns a quarantined Account to ready', { skip, timeout: 60_000 }, async () => {
  const fake = await site()
  const { acc, health, dir } = healthy(web(fake))
  health.failure({ failedStage: 'auth', kind: 'reauth_required', reachedSite: true })
  const session = new BrowserSession({ web: acc.web, subprocess: realSubprocess() })
  const report = await recheck(session, acc.web, MAP, health)
  assert.deepEqual({ ready: report.ready, state: report.state }, { ready: true, state: 'ready' })
  assert.equal(fake.sent.length, 0)
  assert.equal((await saved(dir, health)).state, 'ready')
})

test('recheck of a profile a running Chrome holds is refused and leaves the state alone', { timeout: 30_000 }, async () => {
  const { acc, health } = healthy(web(await site()))
  health.failure({ failedStage: 'auth', kind: 'reauth_required', reachedSite: true })
  const before = { ...health.record }
  const holder = await standInChrome(acc.web.profileDir)
  const { session } = standInSession(acc.web, launch)
  try {
    const report = await recheck(session, acc.web, MAP, health)
    assert.equal(report.ready, false)
    assert.deepEqual(health.record, before)
  } finally {
    process.kill(holder, 'SIGKILL')
  }
})

test('recheck that fails with a first ui_drift leaves the Account ready and reports the unchanged state', { skip, timeout: 60_000 }, async () => {
  const fake = await site({ chatToggleBroken: true })
  const { acc, health } = healthy(web(fake))
  const session = new BrowserSession({ web: acc.web, subprocess: realSubprocess() })
  const report = await recheck(session, acc.web, MAP, health)
  assert.equal(report.ready, false)
  assert.equal(report.state, 'ready')
  assert.equal(health.record.driftConsecutive, 1)
  assert.match(report.detail, /\(the state is unchanged\)$/)
})

test('recheck that fails on a cooling Account and renews its cooldown does not say the state is unchanged', { skip, timeout: 60_000 }, async () => {
  const fake = await site({ chatToggleBroken: true })
  const { acc, health } = healthy(web(fake))
  for (let i = 0; i < 3; i++) health.failure({ failedStage: 'wait', kind: 'ui_drift', reachedSite: true })
  assert.equal(health.record.state, 'cooling')
  const before = { ...health.record }
  const session = new BrowserSession({ web: acc.web, subprocess: realSubprocess() })
  const report = await recheck(session, acc.web, MAP, health)
  assert.equal(report.ready, false)
  assert.equal(report.state, 'cooling')
  assert.equal(health.record.consecutive, before.consecutive + 1)
  assert.notEqual(health.record.cooldownUntil, before.cooldownUntil)
  assert.doesNotMatch(report.detail, /the state is unchanged/)
})

test('a success on a cooling Account makes it ready and clears its streak', { skip, timeout: 60_000 }, async () => {
  const { acc, health, dir } = healthy(web(await site({ answer: blocks('report') })))
  health.failure({ failedStage: 'wait', kind: 'quota_exhausted', reachedSite: true })
  assert.equal(health.record.state, 'cooling')
  assert.equal(health.record.consecutive, 1)
  const { artifacts } = memory()
  const result = await webWorker(acc, artifacts, join(root, 'attempts')).run(request({ task: await task(artifacts, 'x') }, ['report']))
  assert.equal(result.status, 'succeeded')
  const record = await saved(dir, health)
  assert.equal(record.state, 'ready')
  assert.equal(record.consecutive, 0)
  assert.equal(record.driftConsecutive, 0)
})

test('a cancelled attempt leaves the health record as it was', { skip, timeout: 60_000 }, async () => {
  const { acc, health } = healthy(web(await site()))
  for (let i = 0; i < 2; i++) health.failure({ failedStage: 'wait', kind: 'ui_drift', reachedSite: true })
  const before = { ...health.record }
  assert.equal(before.driftConsecutive, 2)
  const stop = new AbortController()
  const fake = await site({ thinkMs: 10_000 })
  const { artifacts } = memory()
  const worker = webWorker(account({ ...web(fake), profileDir: acc.web.profileDir }, { health }), artifacts, join(root, 'attempts'))
  void eventually(() => fake.sent.length > 0, 'the prompt never reached the page').then(() => stop.abort())
  const result = await worker.run(request({ task: await task(artifacts, 'x') }, ['report'], stop.signal))
  assert.equal(result.status, 'cancelled')
  assert.deepEqual(health.record, before)
})

test('an attempt ended by attemptTimeoutMinutes leaves the health record as it was', { skip, timeout: 60_000 }, async () => {
  const { acc, health } = healthy(web(await site({ thinkMs: 10_000 })), { attemptTimeoutMinutes: 0.05 })
  health.failure({ failedStage: 'wait', kind: 'quota_exhausted', reachedSite: true })
  const before = { ...health.record }
  const { artifacts } = memory()
  const result = await webWorker(acc, artifacts, join(root, 'attempts')).run(request({ task: await task(artifacts, 'x') }, ['report']))
  assert.equal(result.status, 'failed')
  assert.match(result.reason!, /time limit/)
  assert.deepEqual(health.record, before)
})

test('a challenge at the sign-in check ends the attempt as `challenge` and leaves the Account challenged', { skip, timeout: 60_000 }, async () => {
  const { acc, health, dir } = healthy(web(await site({ challengeShown: true })))
  const { artifacts } = memory()
  const result = await webWorker(acc, artifacts, join(root, 'attempts')).run(request({ task: await task(artifacts, 'x') }, ['report']))
  assert.equal(result.status, 'failed')
  assert.equal(result.failure?.kind, 'signed-out')
  assert.equal((await evidenceOf(artifacts, result)).failedKind, 'challenge')
  assert.equal((await saved(dir, health)).state, 'challenged')
})
