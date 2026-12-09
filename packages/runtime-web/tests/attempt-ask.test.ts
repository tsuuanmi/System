/**
 * `ask()` on its own (ask.ts), in the shape of the Responses API, and the Worker while a sign-in holds the browser.
 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { realSubprocess } from '../../testing/support/process.ts'
import { ask } from '../src/ask.ts'
import { Failure } from '../src/failure.ts'
import { profileLockPid } from '../src/launch.ts'
import { BrowserSession } from '../src/session.ts'
import { webWorker } from '../src/worker.ts'
import { CHATGPT, MAP } from './chatgpt-site.ts'
import { account, blocks, idleConfig, memory, root, site, skip, standInSession, web } from './attempt-support.ts'

test('a request is answered as a response: status, site, output_text, the links as annotations, no error, and no Chrome is left', {
  skip,
  timeout: 60_000,
}, async () => {
  const fake = await site({ answer: `${blocks('report')}\nSee [source A](https://example.org/a).` })
  const config = web(fake)
  const session = new BrowserSession({ web: config, subprocess: realSubprocess() })
  const response = await ask({ site: CHATGPT, web: config, session }, { site: 'chatgpt', input: 'Explain the fake topic.' })
  assert.equal(response.object, 'response')
  assert.equal(response.status, 'completed')
  assert.equal(response.site, 'chatgpt')
  assert.equal(response.error, null)
  assert.match(response.output_text, /content of report/)
  assert.deepEqual(response.output[0]!.content[0]!.annotations, [{ type: 'url_citation', url: 'https://example.org/a' }])
  assert.deepEqual(response.blocks, [{ label: 'report', code: 'content of report\nsecond line' }])
  assert.equal(fake.sent.length, 1)
  assert.equal(profileLockPid(config.profileDir), undefined)
})

// Live on gemini.google.com (2026-12-06): the first load after Chrome starts sometimes never draws the mode picker; the next load has it.
// Signed in, such a page is also without the temporary chat's button.
test('a page that comes up without its model menu or its temporary chat is opened once more before anything is typed; one that stays so fails as drift, nothing sent', {
  skip,
  timeout: 120_000,
}, async () => {
  // The waits for the menu's control and the temporary chat's button, short: each case waits them out before the page is opened again.
  const quicker = (id: string) => ({ [id]: { ...MAP.actions[id]!, timeouts: { ...MAP.actions[id]!.timeouts, resolveMs: 1000 } } })
  const quick = { ...CHATGPT, map: { ...MAP, actions: { ...MAP.actions, ...quicker(MAP.model.open), ...quicker(MAP.site!.temporaryChat!.action) } } }
  const once = await site({ pickerMissingLoads: 1 })
  const config = web(once)
  const healed = await ask(
    { site: quick, web: config, session: new BrowserSession({ web: config, subprocess: realSubprocess() }) },
    { input: 'Explain the fake topic.', model: 'GPT-6' },
  )
  assert.equal(healed.status, 'completed', JSON.stringify(healed.error))
  assert.equal(healed.model, 'GPT-6')
  assert.deepEqual([once.pickerMissingShown, once.sent.length], [1, 1])

  const always = await site({ pickerMissingLoads: 99 })
  const stuck = web(always)
  const failed = await ask(
    { site: quick, web: stuck, session: new BrowserSession({ web: stuck, subprocess: realSubprocess() }) },
    { input: 'Explain the fake topic.', model: 'GPT-6' },
  )
  assert.deepEqual([failed.status, failed.error?.code, failed.error?.stage], ['failed', 'ui_drift', 'model'])
  assert.deepEqual([always.pickerMissingShown, always.sent.length], [2, 0], 'one more load, never a third')

  const half = await site({ pickerMissingLoads: 1, halfDrawn: true })
  const halfConfig = web(half)
  const entered = await ask(
    { site: quick, web: halfConfig, session: new BrowserSession({ web: halfConfig, subprocess: realSubprocess() }) },
    { input: 'Explain the fake topic.', model: 'GPT-6' },
  )
  assert.equal(entered.status, 'completed', JSON.stringify(entered.error))
  assert.deepEqual([half.pickerMissingShown, half.sent.length, half.sent[0]?.temporary], [1, 1, true])

  const never = await site({ pickerMissingLoads: 99, halfDrawn: true })
  const neverConfig = web(never)
  const refused = await ask(
    { site: quick, web: neverConfig, session: new BrowserSession({ web: neverConfig, subprocess: realSubprocess() }) },
    { input: 'Explain the fake topic.', model: 'GPT-6' },
  )
  assert.deepEqual([refused.status, refused.error?.code, refused.error?.stage], ['failed', 'ui_drift', 'mode'])
  assert.deepEqual([never.pickerMissingShown, never.sent.length], [2, 0], 'one more load, never a third')
})

test('a request the Account cannot serve fails as invalid_request without starting a browser: another Site, a prompt over the Site’s size', async () => {
  const config = idleConfig('profile-ask')
  const { session, state } = standInSession(config)
  const deps = { site: CHATGPT, web: config, session }
  const other = await ask(deps, { site: 'gemini', input: 'hello' })
  const large = await ask(deps, { input: 'x'.repeat(MAP.settings.maxPromptBytes + 1) })
  for (const response of [other, large]) {
    assert.equal(response.status, 'failed')
    assert.equal(response.error?.code, 'invalid_request')
    assert.equal(response.output_text, '')
  }
  assert.equal(state.launches, 0)
})

test('while a sign-in holds the browser the Worker is unavailable with that reason and offers no capability, and both return after it', async () => {
  const config = idleConfig('profile-reserve')
  const { session } = standInSession(config)
  const worker = webWorker(account(config, { session }), memory().artifacts, join(root, 'attempts'))
  const status = async () => worker.status!()
  assert.equal((await status()).available, true)
  assert.deepEqual(worker.capabilities, ['research'])
  const release = await session.reserve('a sign-in is running on the Account')
  const held = await status()
  assert.equal(held.available, false)
  assert.match(held.reason!, /a sign-in is running/)
  assert.deepEqual(worker.capabilities, [])
  release()
  assert.equal((await status()).available, true)
  assert.deepEqual(worker.capabilities, ['research'])
})

test('ask() treats any error on a closed page as session_broken while the browser lives, keeping cancel, browser_failed, and navigated pages', async () => {
  const config = idleConfig('profile-ask-closed')
  const makeSession = (opts: { closed: boolean; browserEnded?: boolean; throwError: Error }) => {
    const page = {
      setDefaultNavigationTimeout: () => {},
      goto: async () => undefined,
      evaluate: async () => {
        throw opts.throwError
      },
      isClosed: () => opts.closed,
      url: () => 'https://chatgpt.com/',
      locator: () => {
        throw opts.throwError
      },
      frames: () => [],
      on: () => {},
      off: () => {},
      removeListener: () => {},
    }
    return {
      tab: async () => ({
        page,
        shared: false,
        facts: () => ({ initial: 0, closedInherited: 0, closedLate: 0, closeFailed: 0 }),
        check: () => {
          if (opts.browserEnded) throw new Failure("the Account's browser ended while the tab was open", 'browser_failed')
        },
        compose: async (_s: AbortSignal | undefined, run: () => Promise<unknown>) => run(),
        release: async () => undefined,
      }),
    }
  }

  // Pending page call throws TargetClosedError while browser lives and page.isClosed() is true -> session_broken.
  const targetClosed = Object.assign(new Error('Target page, context or browser has been closed'), { name: 'TargetClosedError' })
  const broken = await ask({ site: CHATGPT, web: config, session: makeSession({ closed: true, throwError: targetClosed }) as never }, { input: 'hello' })
  assert.equal(broken.status, 'failed')
  assert.equal(broken.error?.kind, 'session_broken')

  // Browser ended while page is closed -> browser_failed wins over session_broken.
  const ended = await ask(
    { site: CHATGPT, web: config, session: makeSession({ closed: true, browserEnded: true, throwError: targetClosed }) as never },
    { input: 'hello' },
  )
  assert.equal(ended.status, 'failed')
  assert.equal(ended.error?.code, 'browser_failed')
  assert.equal(ended.error?.kind, undefined)

  // Cancel while page is closed -> stays cancelled.
  const ac = new AbortController()
  let cancelClosed = false
  const cancelSession = makeSession({ closed: false, throwError: targetClosed })
  const origTab = cancelSession.tab
  cancelSession.tab = async () => {
    const tab = await origTab()
    tab.page.isClosed = () => cancelClosed
    tab.page.locator = () => {
      cancelClosed = true
      ac.abort()
      throw targetClosed
    }
    return tab
  }
  const cancelled = await ask({ site: CHATGPT, web: config, session: cancelSession as never }, { input: 'hello' }, { signal: ac.signal })
  assert.equal(cancelled.status, 'cancelled')

  // Navigated/reloaded page (isClosed() === false) -> not session_broken.
  const navError = new Error('Execution context was destroyed, most likely because of a navigation')
  const navigated = await ask({ site: CHATGPT, web: config, session: makeSession({ closed: false, throwError: navError }) as never }, { input: 'hello' })
  assert.equal(navigated.status, 'failed')
  assert.equal(navigated.error?.code, 'failed')
  assert.equal(navigated.error?.kind, undefined)
})
