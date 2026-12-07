/**
 * The per-Account circuit breaker (WW6d): what an attempt's outcome means for the Account, the transitions, one notice per state change, the
 * state surviving a restart, several attempts at once, and routing that skips an Account in quarantine. No browser: the page-driven tests
 * (an attempt on the fake site, the recheck) are in attempt-health.test.ts.
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { Capabilities, type WorkerPort } from '@system/work'
import type { ProviderErrorKind } from '../src/driver/index.ts'
import { AccountHealth, classify, unavailableWorker, type Failure, type HealthSettings } from '../src/health.ts'

const root = mkdtempSync(join(tmpdir(), 'system-health-'))
/** Every AccountHealth a test made: a failure() writes state.json in the background, so the directory is removed only once all of them have settled. */
const made: AccountHealth[] = []
after(async () => {
  await Promise.all(made.map((h) => h.settled()))
  rmSync(root, { recursive: true, force: true })
})

let count = 0
/** The clock's time as the Host prints it: local, hours and minutes. */
const hhmm = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
const START = Date.parse('2026-11-08T05:10:00')
const SETTINGS: HealthSettings = { cooldownSeconds: [120, 300], driftFailures: 3 }
function health(dir = join(root, `account-${count++}`), settings: HealthSettings = SETTINGS) {
  const clock = { now: START }
  const notices: string[] = []
  const make = () => {
    const h = new AccountHealth(dir, 'web/chatgpt/second', { now: () => clock.now, log: (line) => notices.push(line), settings })
    made.push(h)
    return h
  }
  return { health: make(), make, clock, notices, dir }
}
const failed = (kind?: ProviderErrorKind, failedStage = 'wait'): Failure => ({ failedStage, ...(kind ? { kind } : {}), reachedSite: true })

test('classify: what a failure says about the Account, by the error kind and never by its words', () => {
  const table: Array<[string, Failure, ReturnType<typeof classify>]> = [
    ['a sign-in wall', failed('reauth_required', 'auth'), 'needs-sign-in'],
    ['a sign-in wall during the mode', failed('reauth_required', 'mode'), 'needs-sign-in'],
    ['a challenge', failed('challenge', 'auth'), 'challenged'],
    ['a site error', failed('overloaded'), 'cooling'],
    ['a suspected rate limit', failed('quota_exhausted', 'send'), 'cooling'],
    ['a timeout', failed('timeout'), undefined],
    ['a page that drifted', failed('ui_drift'), 'cooling'],
    ['no kind', failed(), undefined],
    ['a sign-in wall before the Site was reached', { failedStage: 'launch', kind: 'reauth_required', reachedSite: false }, undefined],
    ['a failed launch', { failedStage: 'launch', kind: 'challenge', reachedSite: true }, undefined],
    ['a goto timeout', { failedStage: 'open', kind: 'timeout', reachedSite: true }, undefined],
  ]
  for (const [what, failure, state] of table) assert.equal(classify(failure), state, what)
})

test('a sign-in wall quarantines at once, a challenge too; nothing but a recheck leads out', () => {
  const { health: h, clock, notices } = health()
  h.failure(failed('reauth_required', 'auth'))
  assert.equal(h.record.state, 'needs-sign-in')
  assert.equal(
    h.unavailable(),
    `needs sign-in since ${hhmm(START)}: run \`system workers login web/chatgpt/second --remote\`, then \`system workers recheck web/chatgpt/second\``,
  )
  clock.now += 24 * 3600_000
  assert.ok(h.unavailable())
  h.success()
  assert.equal(h.record.state, 'needs-sign-in', 'a success of another attempt does not clear a quarantine')
  assert.equal(notices.length, 1)
  h.failure(failed('challenge', 'auth'))
  assert.equal(h.record.state, 'challenged')
  assert.match(h.unavailable()!, /^challenged since .*system workers login web\/chatgpt\/second --remote.*system workers recheck/)
  h.recheckPassed()
  assert.equal(h.record.state, 'ready')
  assert.equal(h.unavailable(), undefined)
})

test('a site error cools down 2 minutes, then 5 after a consecutive one, and a success clears it; the cooldown ends by itself', () => {
  const { health: h, clock } = health()
  h.failure(failed('overloaded'))
  assert.equal(h.record.state, 'cooling')
  assert.equal(h.record.cooldownUntil, new Date(clock.now + 120_000).toISOString())
  clock.now += 119_000
  assert.ok(h.unavailable())
  clock.now += 1_000
  assert.equal(h.unavailable(), undefined, 'ready again at cooldownUntil')
  h.failure(failed('overloaded'))
  assert.equal(h.record.cooldownUntil, new Date(clock.now + 300_000).toISOString())
  clock.now += 300_000
  h.failure(failed('overloaded'))
  assert.equal(h.record.cooldownUntil, new Date(clock.now + 300_000).toISOString(), 'the last cooldown repeats')
  h.success()
  assert.equal(h.record.state, 'ready')
  assert.equal(h.record.consecutive, 0)
  h.failure(failed('overloaded'))
  assert.equal(h.record.cooldownUntil, new Date(clock.now + 120_000).toISOString(), 'after a success it starts at 2 minutes again')
})

test('site errors of attempts that ran at the same time are one incident, and a success of one that started before it ends nothing', () => {
  const { health: h, clock } = health()
  h.failure(failed('overloaded'), START - 60_000)
  const until = h.record.cooldownUntil
  clock.now += 1_000
  h.failure(failed('overloaded'), START - 60_000)
  assert.equal(h.record.consecutive, 1)
  assert.equal(h.record.cooldownUntil, until)
  h.success(START - 30_000)
  assert.equal(h.record.state, 'cooling')
  // An attempt that started after the first error is a new incident when it fails, and clears the cooldown when it succeeds.
  clock.now += 200_000
  h.failure(failed('overloaded'), clock.now - 10_000)
  assert.equal(h.record.consecutive, 2)
  assert.equal(h.record.cooldownUntil, new Date(clock.now + 300_000).toISOString())
  clock.now += 5_000
  h.success(clock.now - 1_000)
  assert.equal(h.record.state, 'ready')
  assert.equal(h.record.consecutive, 0)
})

test('a failure that says nothing leaves the state alone, a quarantine included', () => {
  const { health: h, notices } = health()
  h.failure(failed('timeout'))
  h.failure({ failedStage: 'launch', reachedSite: false })
  assert.equal(h.record.state, 'ready')
  assert.deepEqual(notices, [])
  h.failure(failed('reauth_required', 'auth'))
  const before = { ...h.record }
  h.failure({ failedStage: 'launch', reachedSite: false })
  assert.deepEqual(h.record, before)
})

test('one notice per state change: a log line and lastNotice; the same state seen again, or one more site error, gives none', () => {
  const { health: h, notices, clock } = health()
  for (let i = 0; i < 3; i++) h.failure(failed('reauth_required', 'auth'))
  assert.equal(notices.length, 1)
  assert.equal(h.record.lastNotice?.state, 'needs-sign-in')
  assert.equal(h.record.lastNotice?.text, notices[0]!.replace(/^web\/chatgpt\/second: /, ''))
  h.failure(failed('challenge', 'auth'))
  assert.equal(notices.length, 2)
  h.recheckPassed()
  assert.equal(notices.length, 3)
  assert.match(notices[2]!, /ready again/)
  h.recheckPassed()
  assert.equal(notices.length, 3)
  // A second consecutive site error is the same state: no new notice; the expiry is noticed once.
  h.failure(failed('overloaded'))
  h.failure(failed('overloaded'))
  assert.equal(notices.length, 4)
  clock.now += 300_000
  assert.equal(h.unavailable(), undefined)
  assert.equal(h.unavailable(), undefined)
  assert.equal(notices.length, 5)
})

test('the state is a durable, owner-only file in the Account directory; a quarantine and a cooldown survive a restart, a corrupt or foreign file is a ready Account', async () => {
  const { health: h, make, dir, clock } = health()
  assert.throws(() => statSync(join(dir, 'state.json')), { code: 'ENOENT' }, 'no file until something happens')
  h.failure(failed('reauth_required', 'auth'))
  await h.settled()
  const file = join(dir, 'state.json')
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.equal(statSync(dir).mode & 0o777, 0o700)
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).state, 'needs-sign-in')
  const again = make()
  assert.equal(again.record.state, 'needs-sign-in')
  assert.equal(again.record.lastNotice?.state, 'needs-sign-in')
  again.recheckPassed()
  again.failure(failed('overloaded'))
  await again.settled()
  assert.ok(make().unavailable(), 'the cooldown survives')
  clock.now += 120_000
  assert.equal(make().unavailable(), undefined)
  writeFileSync(file, '{not json')
  assert.equal(make().record.state, 'ready')
  writeFileSync(file, JSON.stringify({ schema: 'other', state: 'challenged' }))
  assert.equal(make().record.state, 'ready')
})

test('a stored cooling record with a missing or unreadable cooldownUntil is dropped and the Account starts ready', () => {
  for (const cooldownUntil of [undefined, 'x']) {
    const { dir, make, notices } = health()
    mkdirSync(dir, { recursive: true })
    const record: Record<string, unknown> = {
      schema: 'web-account@1',
      state: 'cooling',
      reason: 'a site error',
      since: new Date(START).toISOString(),
      consecutive: 1,
    }
    if (cooldownUntil !== undefined) record.cooldownUntil = cooldownUntil
    writeFileSync(join(dir, 'state.json'), JSON.stringify(record))
    const loaded = make()
    assert.equal(loaded.record.state, 'ready')
    assert.equal(loaded.unavailable(), undefined)
    assert.match(notices[0] ?? '', /dropped/)
  }
})

test('the state file of the previous release (chatgpt-web-account@1) is read, and rewritten as web-account@1', () => {
  const dir = join(root, `account-${count++}`)
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'state.json'),
    JSON.stringify({ schema: 'chatgpt-web-account@1', state: 'needs-sign-in', since: new Date(START).toISOString(), consecutive: 0 }),
  )
  const { health: h } = health(dir)
  assert.equal(h.record.state, 'needs-sign-in')
  h.recheckPassed()
  assert.equal(h.record.schema, 'web-account@1')
})

test('routing skips an Account in quarantine and uses the other; it is back when the Account is ready', () => {
  const a = health()
  const b = health()
  const port = (ref: string, h: AccountHealth): WorkerPort =>
    unavailableWorker(
      {
        ref,
        capabilities: ['research'],
        run: async () => {
          throw new Error('not run')
        },
      },
      () => h.unavailable(),
    )
  const capabilities = new Capabilities()
  capabilities.registerWorker(port('web/chatgpt/1', a.health))
  capabilities.registerWorker(port('web/chatgpt/second', b.health))
  assert.equal(capabilities.routeWorker(['research']).selected?.ref, 'web/chatgpt/1')
  a.health.failure(failed('reauth_required', 'auth'))
  assert.equal(capabilities.routeWorker(['research']).selected?.ref, 'web/chatgpt/second')
  b.health.failure(failed('challenge', 'auth'))
  assert.equal(capabilities.routeWorker(['research']).selected, undefined)
  assert.equal(capabilities.available().workers.has('research'), false)
  // Still registered: a pinned Work names it.
  assert.deepEqual(capabilities.workerRefs(), ['web/chatgpt/1', 'web/chatgpt/second'])
  a.health.recheckPassed()
  assert.equal(capabilities.routeWorker(['research']).selected?.ref, 'web/chatgpt/1')
})

test('three consecutive ui_drift failures cool the Account with the reason that the page no longer fits the map; two do not, a success restarts the count, and three timeouts change nothing', () => {
  const { health: h, clock, notices } = health()
  h.failure(failed('ui_drift'))
  h.failure(failed('ui_drift'))
  assert.equal(h.record.state, 'ready')
  assert.equal(h.unavailable(), undefined)
  assert.deepEqual(notices, [])

  // A success between them starts the count again.
  h.success()
  h.failure(failed('ui_drift'))
  h.failure(failed('ui_drift'))
  assert.equal(h.record.state, 'ready')
  assert.equal(h.unavailable(), undefined)

  // The third consecutive ui_drift cools the Account for the first of cooldownSeconds and becomes ready by itself.
  h.failure(failed('ui_drift'))
  assert.equal(h.record.state, 'cooling')
  assert.equal(h.record.reason, 'the page no longer fits the map')
  assert.match(h.unavailable()!, /cooling down since .* after the page no longer fits the map/)
  assert.equal(h.record.cooldownUntil, new Date(clock.now + 120_000).toISOString())
  clock.now += 120_000
  assert.equal(h.unavailable(), undefined)

  // Three timeouts change nothing on a ready Account.
  const { health: t, notices: tNotices } = health()
  for (let i = 0; i < 3; i++) t.failure(failed('timeout'))
  assert.equal(t.record.state, 'ready')
  assert.equal(t.unavailable(), undefined)
  assert.deepEqual(tNotices, [])

  // Custom driftFailures (2) cools after 2, and a further ui_drift after cooldown ends uses the next of cooldownSeconds.
  const { health: custom, clock: customClock } = health(undefined, { cooldownSeconds: [120, 300], driftFailures: 2 })
  custom.failure(failed('ui_drift'))
  assert.equal(custom.record.state, 'ready')
  custom.failure(failed('ui_drift'))
  assert.equal(custom.record.state, 'cooling')
  assert.equal(custom.record.cooldownUntil, new Date(customClock.now + 120_000).toISOString())
  customClock.now += 120_000
  assert.equal(custom.unavailable(), undefined)
  custom.failure(failed('ui_drift'))
  assert.equal(custom.record.state, 'cooling')
  assert.equal(custom.record.cooldownUntil, new Date(customClock.now + 300_000).toISOString())
})

test('the ui_drift streak outlives its cooldown: one more ui_drift cools at once with the next step; a success in between needs three again', () => {
  const { health: h, clock } = health()
  for (let i = 0; i < 3; i++) h.failure(failed('ui_drift'))
  assert.equal(h.record.cooldownUntil, new Date(clock.now + 120_000).toISOString())
  clock.now += 120_000
  assert.equal(h.unavailable(), undefined)
  assert.equal(h.record.state, 'ready')

  h.failure(failed('ui_drift'))
  assert.equal(h.record.state, 'cooling')
  assert.equal(h.record.cooldownUntil, new Date(clock.now + 300_000).toISOString())
  clock.now += 300_000
  assert.equal(h.unavailable(), undefined)

  // A success resets the streak and the count: three are needed again, and the cooldown starts over.
  h.success()
  h.failure(failed('ui_drift'))
  h.failure(failed('ui_drift'))
  assert.equal(h.record.state, 'ready')
  h.failure(failed('ui_drift'))
  assert.equal(h.record.state, 'cooling')
  assert.equal(h.record.cooldownUntil, new Date(clock.now + 120_000).toISOString())
})

test('default cooldownSeconds cools down 120, 300, 900 and 3600 seconds on consecutive quota failures, repeating 3600', () => {
  const dir = join(root, `account-${count++}`)
  const clock = { now: START }
  const h = new AccountHealth(dir, 'web/chatgpt/second', { now: () => clock.now })
  made.push(h)
  for (const expectedSeconds of [120, 300, 900, 3600, 3600]) {
    h.failure(failed('quota_exhausted', 'send'))
    assert.equal(h.record.state, 'cooling')
    assert.equal(h.record.cooldownUntil, new Date(clock.now + expectedSeconds * 1000).toISOString())
    clock.now += expectedSeconds * 1000
  }
})

test('a non-drift failure that reached the Site resets the drift streak; one that never reached the Site leaves it', () => {
  const { health: h, notices } = health()
  h.failure(failed('ui_drift'))
  h.failure(failed('ui_drift'))
  h.failure(failed('timeout'))
  h.failure(failed('ui_drift'))
  assert.equal(h.record.state, 'ready')
  assert.equal(h.record.driftConsecutive, 1)
  assert.deepEqual(notices, [])

  // A failure that never reached the Site says nothing about the page and leaves the streak.
  h.failure({ failedStage: 'launch', reachedSite: false })
  h.failure({ failedStage: 'launch', kind: 'timeout', reachedSite: true })
  assert.equal(h.record.driftConsecutive, 1)

  // Two more drifts reach the limit and cool the Account.
  h.failure(failed('ui_drift'))
  h.failure(failed('ui_drift'))
  assert.equal(h.record.state, 'cooling')
})

test('a drift below the limit changes driftConsecutive alone, so a site error of an attempt that started before it still cools', () => {
  const { health: h, clock } = health()
  const startedAt = clock.now - 30_000
  h.failure(failed('ui_drift'))
  assert.equal(h.record.state, 'ready')
  assert.equal(h.record.driftConsecutive, 1)
  assert.equal(h.record.lastSiteError, undefined)
  assert.equal(h.record.consecutive, 0)

  clock.now += 1_000
  h.failure(failed('overloaded'), startedAt)
  assert.equal(h.record.state, 'cooling')
  assert.equal(h.record.consecutive, 1)
  assert.equal(h.record.driftConsecutive, 0)
  assert.equal(h.record.cooldownUntil, new Date(clock.now + 120_000).toISOString())
})

test('a state file that cannot be written does not end the attempt: failure() and success() return, the state stays in memory, the cause is logged', async () => {
  const parent = join(root, `unwritable-${count++}`)
  writeFileSync(parent, 'a file where the Account directory would be')
  const { health: h, notices } = health(join(parent, 'account'))
  assert.doesNotThrow(() => h.failure(failed('reauth_required', 'auth')))
  assert.equal(h.record.state, 'needs-sign-in')
  assert.doesNotThrow(() => h.success())
  await h.settled()
  assert.ok(
    notices.some((line) => line.includes('cannot write')),
    notices.join('\n'),
  )
  // A directory that exists but takes no file: the write itself fails, later, and is logged the same way.
  const dir = join(root, `unwritable-${count++}`)
  mkdirSync(join(dir, 'state.json'), { recursive: true })
  const second = health(dir)
  assert.doesNotThrow(() => second.health.failure(failed('challenge', 'auth')))
  await second.health.settled()
  assert.ok(second.notices.some((line) => line.includes('cannot write')))
})
