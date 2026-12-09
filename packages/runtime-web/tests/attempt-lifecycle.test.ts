/**
 * How an attempt's browser starts and ends (ADR-0026): a launch that hangs, a send the page never shows, cancel and the time
 * limit, and a profile that another Chrome holds. The session's own logic is in session.unit.test.ts; the Chrome it runs on in
 * session.test.ts.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { realSubprocess } from '../../testing/support/process.ts'
import { AccountHealth } from '../src/health.ts'
import { launch, profileLockPid } from '../src/launch.ts'
import { BrowserSession } from '../src/session.ts'
import { webWorker } from '../src/worker.ts'
import { hostname } from 'node:os'
import { account, alive, evidenceOf, eventually, memory, request, root, run, site, skip, standInChrome, standInSession, task, web } from './attempt-support.ts'
import { holderCommand } from './stand-in-chrome.ts'

const kill = (pid: number) => {
  try {
    process.kill(pid, 'SIGKILL')
  } catch {
    /* gone */
  }
}

test('a launch that never returns fails at the launch clock, kills the Chrome it started, and is the Host’s: the Account keeps its state', {
  timeout: 30_000,
}, async () => {
  const fake = await site()
  const config = web(fake, { timeouts: { load: 10, answer: 20, stable: 0.5, launch: 0.2, launchGrace: 0.2 } })
  let chrome = 0
  const { session, state } = standInSession(config, async () => {
    chrome = await standInChrome(config.profileDir)
    return new Promise(() => {})
  })
  const notices: string[] = []
  const health = new AccountHealth(join(root, 'health-launch'), 'web/chatgpt/1', { log: (line) => notices.push(line) })
  const { artifacts } = memory()
  try {
    const result = await webWorker(account(config, { session, health }), artifacts, join(root, 'attempts')).run(
      request({ task: await task(artifacts, 'x') }, ['report']),
    )
    assert.equal(result.status, 'failed')
    assert.deepEqual(result.failure, { kind: 'adapter', cause: 'browser_failed' })
    const evidence = await evidenceOf(artifacts, result)
    assert.equal(evidence.failedStage, 'launch')
    assert.equal(evidence.stages.find((stage: { stage: string }) => stage.stage === 'launch').status, 'failed')
    assert.equal(evidence.promptSendAttempted, false)
    assert.equal(health.record.state, 'ready')
    assert.deepEqual(notices, [])
    await eventually(() => !alive(chrome), 'the Chrome of the abandoned launch is still running')
    assert.equal(state.stopped, 1, 'its display was ended')
  } finally {
    kill(chrome)
  }
})

// The Procedures never send a prompt that may have been sent again.
test('a send the page never shows is unknown: the attempt fails and nothing is resent', { skip, timeout: 60_000 }, async () => {
  const { artifacts, result, fake } = await run({ dropSend: true }, ['report'], { config: { timeouts: { load: 10, answer: 20, stable: 0.5, sendAck: 3 } } })
  assert.equal(result.status, 'failed')
  assert.equal(fake.sent.length, 1)
  const evidence = await evidenceOf(artifacts, result)
  assert.equal(evidence.failedStage, 'send')
  assert.deepEqual([evidence.promptSendAttempted, evidence.promptSubmitted], [true, false])
  assert.equal(evidence.send?.composerChars, 0)
  assert.equal(typeof evidence.send?.urlBefore, 'string')
  assert.equal(typeof evidence.send?.urlAfter, 'string')
  assert.equal(evidence.send?.requiredMode, true)
})

test('a cancel and the attempt time limit each end Chrome with its tab closed, and keep the evidence as partial output', {
  skip,
  timeout: 60_000,
}, async () => {
  // Cancel once the page has the prompt, not after a fixed time: under load a fixed delay can come before the send.
  const stop = new AbortController()
  const cancelled = await run({ thinkMs: 10_000 }, ['report'], {
    signal: stop.signal,
    started: (fake) => void eventually(() => fake.sent.length > 0, 'the prompt never reached the page').then(() => stop.abort()),
  })
  assert.equal(cancelled.result.status, 'cancelled')
  assert.equal(cancelled.fake.sent.length, 1)
  const timedOut = await run({ thinkMs: 10_000 }, ['report'], { extra: { attemptTimeoutMinutes: 0.05 } })
  assert.equal(timedOut.result.status, 'failed')
  assert.match(timedOut.result.reason!, /time limit/)
  for (const { artifacts, result, config } of [cancelled, timedOut]) {
    const close = (await evidenceOf(artifacts, result)).stages.find((stage: { stage: string }) => stage.stage === 'close')
    assert.equal(close.status, 'ok')
    assert.equal(profileLockPid(config.profileDir), undefined, 'Chrome ended')
  }
})

test('a page closed during the answer records failure kind `adapter` with cause `session_broken`', {
  skip,
  timeout: 60_000,
}, async () => {
  const fake = await site({ thinkMs: 100, answer: 'word '.repeat(200) })
  const config = web(fake)
  const session = new BrowserSession({ web: config, subprocess: realSubprocess() })
  const origTab = session.tab.bind(session)
  session.tab = async (signal) => {
    const tab = await origTab(signal)
    // Close the page while a patchright call is pending during waitForAnswer (no timer race).
    const origLocator = tab.page.locator.bind(tab.page)
    let closed = false
    tab.page.locator = ((...args: Parameters<typeof tab.page.locator>) => {
      const loc = origLocator(...args)
      if (!closed && fake.sent.length > 0 && args[0] === 'form[data-logged-out]') {
        closed = true
        const origFilter = loc.filter.bind(loc)
        loc.filter = ((...fargs: Parameters<typeof loc.filter>) => {
          const filtered = origFilter(...fargs)
          const origCount = filtered.count.bind(filtered)
          filtered.count = () => {
            const pending = origCount()
            void tab.page.close()
            return pending
          }
          return filtered
        }) as typeof loc.filter
      }
      return loc
    }) as typeof tab.page.locator
    return tab
  }
  const { artifacts } = memory()
  const result = await webWorker(account(config, { session }), artifacts, join(root, 'attempts')).run(request({ task: await task(artifacts, 'x') }, ['report']))
  assert.equal(result.status, 'failed')
  assert.deepEqual(result.failure, { kind: 'adapter', cause: 'session_broken' })
})

test('a profile that another live Chrome holds is never launched, and that Chrome is left alone', { timeout: 30_000 }, async () => {
  const fake = await site()
  const config = web(fake)
  const { session, state } = standInSession(config, launch)
  const holder = await standInChrome(config.profileDir)
  const { artifacts } = memory()
  try {
    const result = await webWorker(account(config, { session }), artifacts, join(root, 'attempts')).run(
      request({ task: await task(artifacts, 'x') }, ['report']),
    )
    assert.equal(result.status, 'failed')
    assert.equal(state.launches, 1)
    assert.ok(alive(holder), 'the other Chrome was not touched')
    assert.equal(profileLockPid(config.profileDir), holder)
  } finally {
    kill(holder)
  }
})

test("a Chrome that took the profile during a failed launch is not the attempt's: it is never killed", { timeout: 30_000 }, async () => {
  const fake = await site()
  const config = web(fake)
  // Started by a shell that has exited, so it is nobody's child here; this test signals only the pid it recorded.
  const { program, args } = holderCommand(config.profileDir)
  const foreign = Number(spawnSync('sh', ['-c', 'setsid "$@" >/dev/null 2>&1 & echo $!', 'sh', program, ...args], { encoding: 'utf8' }).stdout)
  assert.ok(foreign > 0)
  const { session } = standInSession(config, async () => {
    mkdirSync(config.profileDir, { recursive: true })
    symlinkSync(`${hostname()}-${foreign}`, join(config.profileDir, 'SingletonLock'))
    throw new Error('refused')
  })
  const { artifacts } = memory()
  try {
    const result = await webWorker(account(config, { session }), artifacts, join(root, 'attempts')).run(
      request({ task: await task(artifacts, 'x') }, ['report']),
    )
    assert.equal(result.status, 'failed')
    assert.ok(alive(foreign), 'the other Chrome was not touched')
  } finally {
    kill(foreign)
  }
})
