/**
 * What login, recheck and every attempt rely on, through the generic Procedures on ChatGPT's map and its fake page (fake-chatgpt.ts): a mode
 * switch that renders late, a session that ends or a challenge that appears while the mode is verified, the logged-out shell of an app that
 * is still loading its session, the Site's error page, the bounded and redacted page diagnostics, and a code block's text without its label.
 * The whole contract on any Site is conformance.test.ts. One tab of the file's shared Chrome per case. Headed Chrome on a private Xvfb; `test:web`.
 */
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, test } from 'node:test'
import type { Page } from 'patchright-core'
import type { UiMap } from '../src/driver/ui-ops/map.ts'
import { skipHeaded } from '../../testing/support/headed.ts'
import { page, release } from '../../testing/support/shared-chrome.ts'
import { webDefaults } from '../src/config.ts'
import { pageDiagnostics, ProviderError } from '../src/driver/index.ts'
import { shippedSite } from '../src/sites.ts'
import { enterChat, proceduresOf, requireSignedIn } from '../src/turn.ts'
import { MAP } from './chatgpt-site.ts'
import { FakeChatGpt, type FakeOptions } from './fake-chatgpt.ts'

const skip = skipHeaded
const opened: Array<() => Promise<unknown>> = []
after(async () => {
  for (const close of opened) await close()
})

/** A fake site with `options`, a tab of the shared Chrome, and the Procedures of the map on it, on short clocks (seconds). */
async function start(options: FakeOptions = {}, timeouts: Record<string, number> = {}, map: UiMap = MAP) {
  const fake = new FakeChatGpt({ thinkMs: 100, ...options })
  await fake.start()
  const tab = await page()
  const web = webDefaults('/unused', MAP)
  const configured = { ...web, url: `${fake.origin}/`, timeouts: { ...web.timeouts, load: 8, mode: 1.5, stable: 0.4, answer: 20, ...timeouts } }
  const procedures = proceduresOf(tab, configured, map)
  opened.push(
    async () => procedures.dispose(),
    () => release(tab),
    () => fake.stop(),
  )
  return { fake, page: tab, procedures }
}
const failure = (kind: string, message: RegExp) => (error: unknown) => error instanceof ProviderError && error.kind === kind && message.test(error.message)
/** The mode the page shows as pressed. */
const pressed = (tab: Page) => tab.locator('#mode-chat').getAttribute('aria-pressed')

test('a mode switch that renders late is waited for; the page is left in Chat and nothing is sent', { skip, timeout: 60_000 }, async () => {
  const { fake, page: tab, procedures } = await start({ modeSwitchDelayMs: 1000 }, { mode: 8 })
  await requireSignedIn(procedures, tab, MAP)
  await enterChat(procedures, MAP, false)
  assert.equal(await pressed(tab), 'true', 'the page started on Work: it was switched to Chat')
  assert.equal(fake.sent.length, 0)
})

test('a session that ends, or a challenge that appears, while the mode is verified is named as such', { skip, timeout: 60_000 }, async () => {
  const out = await start({ modeSwitch: false, signOutAfterMs: 300 })
  await assert.rejects(enterChat(out.procedures, MAP, false), failure('reauth_required', /while the mode was verified/))
  const challenged = await start({ modeSwitch: false, challengeAfterMs: 300 })
  await assert.rejects(enterChat(challenged.procedures, MAP, false), failure('challenge', /while the mode is verified/))
})

test('the logged-out shell that flashes before the session loads is held and reads signed in; a logged-out home with no composer reads signed out', {
  skip,
  timeout: 60_000,
}, async () => {
  const flash = await start({ logoutFlashMs: 1500 })
  await requireSignedIn(flash.procedures, flash.page, MAP)
  const home = await start({ loggedOutHome: true })
  const started = Date.now()
  await assert.rejects(requireSignedIn(home.procedures, home.page, MAP), failure('reauth_required', /signed out/))
  assert.ok(Date.now() - started >= MAP.settings.signedOutHoldMs - 200, 'decided before the hold')
})

test("the Site's own error page is loaded once more before anything is typed", { skip, timeout: 60_000 }, async () => {
  const { fake, page: tab, procedures } = await start({ errorPages: 1 })
  await requireSignedIn(procedures, tab, MAP)
  assert.equal(fake.errorPagesShown, 1)
  assert.equal(fake.sent.length, 0)
})

test('the diagnostics of a page are bounded and keep structure only: no value, query, text or attribute value of the page is in them', {
  skip,
  timeout: 60_000,
}, async () => {
  const { fake, page: tab } = await start({ modeSwitch: false })
  await tab.goto(`${fake.origin}/`)
  await tab.evaluate(() => {
    const search = document.querySelector('input[type=search]') as HTMLInputElement
    search.setAttribute('value', 'SECRET-VALUE')
    search.value = 'SECRET-VALUE'
    document.querySelector('#input')!.textContent = 'SECRET-DRAFT'
    document.body.insertAdjacentHTML(
      'beforeend',
      '<a href="/x?token=SECRET-TOKEN#frag">l</a><script>var SECRET_SCRIPT = 1</script>' +
        '<section data-testid="turn" data-secret-name="SECRET-DATA" title="SECRET-TITLE" id="SECRET-ID" role="log" aria-label="Chat log"><p>SECRET-TEXT me@example.com</p></section>' +
        '<button data-test-id="send" class="send-button primary" aria-pressed="false" _ngcontent-ng-c1="">s</button>' +
        '<a aria-label="Google Account: SECRET-NAME (secret.person@example.com)" role="button">a</a>' +
        '<p>pad</p>'.repeat(5000),
    )
  })
  const found = await pageDiagnostics(tab, MAP)
  assert.match(found.url, /^http:\/\/127\.0\.0\.1:\d+\/$/)
  assert.deepEqual(found.uiMap, { revision: MAP.uiRevision, hash: MAP.hash })
  assert.ok(found.dom.length <= 20_000 && found.truncated)
  assert.doesNotMatch(JSON.stringify(found), /SECRET|example\.com/)
  assert.match(found.dom, /data-testid="turn"/)
  assert.match(found.dom, /aria-label="Chat log"/)
  assert.match(found.dom, /data-secret-name="\[text:11\]"/, 'a data-* name stays, its value is a length')
  // A test id under either spelling and a control's state are structure; a framework's scoping attribute and the head are noise.
  assert.match(found.dom, /<button data-test-id="send" class="\[text:19\]" aria-pressed="false">/)
  assert.doesNotMatch(found.dom, /_ngcontent|<head>/)
  // A label that holds an address is the account's own: what is before its colon stays, the rest is a length.
  assert.match(found.dom, /<a aria-label="Google Account: \[text:\d+\]" role="button">/)
  // The Site checker's snapshot is for repairing a map: class names kept, and room for the whole page.
  const whole = await pageDiagnostics(tab, MAP, { chars: 1_000_000, classes: true })
  assert.equal(whole.truncated, false)
  assert.match(whole.dom, /<button data-test-id="send" class="send-button primary" aria-pressed="false">/)
  assert.doesNotMatch(JSON.stringify(whole), /SECRET|example\.com/)
})

test("a new chat is opened on the Site's home with the map's `homeQuery`", { skip, timeout: 60_000 }, async () => {
  const queried: UiMap = { ...MAP, site: { ...MAP.site!, homeQuery: 'hl=en' } }
  const { fake, page: tab, procedures } = await start({ modeSwitch: false }, {}, queried)
  await tab.goto('about:blank')
  assert.equal((await procedures.openChat()).status, 'ok')
  assert.equal(tab.url(), `${fake.origin}/?hl=en`)
})

test('a Site whose editor rewrites a paste has its prompt inserted as text: the map says `insertText` for the header and for the body after it', {
  skip,
  timeout: 60_000,
}, async () => {
  const { insert, attach } = MAP.composer
  const typed: UiMap = {
    ...MAP,
    actions: { ...MAP.actions, [insert]: { ...MAP.actions[insert]!, do: 'insertText' }, [attach]: { ...MAP.actions[attach]!, do: 'insertText' } },
  }
  const { fake, page: tab, procedures } = await start({ listPaste: true, modeSwitch: false }, {}, typed)
  await requireSignedIn(procedures, tab, typed)
  const header = 'Do this.\n- out: a line'
  assert.equal((await procedures.insertInstructions(header)).status, 'ok')
  const taken = await procedures.attachText('\n1. first step\n2. second step\n- a bullet\n', header)
  assert.deepEqual([taken.status, taken.value], ['ok', { outcome: 'text' }], taken.reason)
  assert.equal(await tab.locator('#input li').count(), 0, 'nothing was pasted, so the editor made no list')
  assert.equal(fake.sent.length, 0)
})

test("a code block's text never starts with the header label the page also shows (web-1)", { skip, timeout: 60_000 }, async () => {
  const { procedures } = await start({ codeWidget: true, labelInCode: true, answer: () => 'Here.\n```JSON\n{"sources": []}\n```\n```report\nplain\n```' })
  const ok = <T>(result: { status: string; value?: T; reason?: string }): T => {
    assert.equal(result.status, 'ok', `${result.status} ${result.reason ?? ''}`)
    return result.value as T
  }
  ok(await procedures.checkAuth())
  ok(await procedures.ensureMode())
  ok(await procedures.openChat())
  ok(await procedures.insertInstructions('Give blocks'))
  const baseline = ok(await procedures.send())
  ok(await procedures.waitForAnswer(baseline))
  const read = ok(await procedures.readAnswer(baseline))
  assert.deepEqual(read.blocks, [
    { label: 'JSON', code: '{"sources": []}' },
    { label: 'report', code: 'plain' },
  ])
})

/** A prompt sent on a fake whose answer comes only once `release` is called; the baseline of the wait. */
async function sentAndHeld(timeouts: Record<string, number> = {}) {
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  opened.push(async () => release())
  const made = await start({ held: () => gate }, timeouts)
  const { procedures } = made
  for (const step of [
    () => procedures.checkAuth(),
    () => procedures.ensureMode(),
    () => procedures.openChat(),
    () => procedures.insertInstructions('Anything'),
  ]) {
    const result = await step()
    assert.equal(result.status, 'ok', result.reason)
  }
  const sent = await procedures.send()
  assert.equal(sent.status, 'ok', sent.reason)
  return { ...made, baseline: sent.value!, release }
}

test('while an answer is awaited, a session that ended or the Site’s own error page ends the wait at once, each as its own kind', {
  skip,
  timeout: 60_000,
}, async () => {
  const out = await sentAndHeld()
  await out.page.evaluate(() => {
    document.getElementById('composer')!.remove()
    document.body.insertAdjacentHTML(
      'beforeend',
      '<form data-logged-out><input aria-label="Ask anything"></form><button data-login-button>Get started</button>',
    )
  })
  const signedOut = await out.procedures.waitForAnswer(out.baseline)
  assert.deepEqual([signedOut.status, signedOut.evidence.kind, signedOut.evidence.error], ['failed', 'signed-out', 'reauth_required'], signedOut.reason)

  const broken = await sentAndHeld()
  await broken.page.evaluate(() => {
    document.body.innerHTML = '<main><h1>Something went wrong</h1><p role="alert">An error occurred. Please try again later.</p></main>'
  })
  const errored = await broken.procedures.waitForAnswer(broken.baseline)
  assert.deepEqual([errored.status, errored.evidence.kind, errored.evidence.error], ['failed', 'error-page', 'overloaded'], errored.reason)
})

test('an answer that is running with no text yet is progress: the wait goes on past the idle clock', { skip, timeout: 60_000 }, async () => {
  const { procedures, baseline, release } = await sentAndHeld({ answer: 1.5 })
  setTimeout(release, 4000)
  const waited = await procedures.waitForAnswer(baseline)
  assert.equal(waited.status, 'ok', waited.reason)
})

test('a send that fails before its click or key reached the page is rejected at once: nothing was sent', { skip, timeout: 60_000 }, async () => {
  const { fake, page: tab, procedures } = await start({}, { sendAck: 20 })
  for (const step of [
    () => procedures.checkAuth(),
    () => procedures.ensureMode(),
    () => procedures.openChat(),
    () => procedures.insertInstructions('Anything'),
  ]) {
    const result = await step()
    assert.equal(result.status, 'ok', result.reason)
  }
  // The Send control is on the page and never becomes usable.
  await tab.evaluate(() => ((document.getElementById('send') as HTMLButtonElement).disabled = true))
  const sent = await procedures.send()
  assert.deepEqual([sent.status, sent.evidence.outcome, sent.evidence.error], ['failed', 'rejected', 'ui_drift'], sent.reason)
  assert.equal(fake.sent.length, 0)
})

test('an answer that stands with nothing running and no done marker ends the wait as a drift of the map, not as a slow Site', {
  skip,
  timeout: 60_000,
}, async () => {
  // A done marker that no longer matches anything on the page.
  const drifted: UiMap = {
    ...MAP,
    elements: { ...MAP.elements, 'answer.gone': { candidates: [{ css: '#no-such-marker' }] } },
    states: { ...MAP.states, 'answer.never': { visible: 'answer.gone' } },
    answer: { ...MAP.answer, done: 'answer.never' },
  }
  const { procedures } = await start({}, { answer: 2 }, drifted)
  for (const step of [
    () => procedures.checkAuth(),
    () => procedures.ensureMode(),
    () => procedures.openChat(),
    () => procedures.insertInstructions('Anything'),
  ]) {
    const result = await step()
    assert.equal(result.status, 'ok', result.reason)
  }
  const sent = await procedures.send()
  assert.equal(sent.status, 'ok', sent.reason)
  const waited = await procedures.waitForAnswer(sent.value!)
  assert.deepEqual([waited.status, waited.evidence.phase, waited.evidence.error], ['unknown', 'not marked done', 'ui_drift'], waited.reason)
  assert.match(waited.reason!, /answer\.done/)
})

test('an answer that still grows without its done marker is progress on a map with no running marker: the wait goes on until the marker shows', {
  skip,
  timeout: 60_000,
}, async () => {
  // No running marker, and a done marker the test draws itself once the text has grown for longer than the idle clock.
  const { running: _running, ...answer } = MAP.answer
  const unmarked: UiMap = {
    ...MAP,
    elements: { ...MAP.elements, 'answer.mark': { candidates: [{ css: '#marked-done' }] } },
    states: { ...MAP.states, 'answer.marked': { visible: 'answer.mark' } },
    answer: { ...answer, done: 'answer.marked' },
  }
  const { page: tab, procedures } = await start({}, { answer: 2 }, unmarked)
  for (const step of [
    () => procedures.checkAuth(),
    () => procedures.ensureMode(),
    () => procedures.openChat(),
    () => procedures.insertInstructions('Anything'),
  ]) {
    const result = await step()
    assert.equal(result.status, 'ok', result.reason)
  }
  const sent = await procedures.send()
  assert.equal(sent.status, 'ok', sent.reason)
  await tab.evaluate(() => {
    let words = 0
    const timer = setInterval(() => {
      const said = [...document.querySelectorAll('h4')].filter((heading) => heading.textContent?.startsWith('ChatGPT said')).at(-1)
      if (!said?.nextElementSibling) return
      words += 1
      said.nextElementSibling.append(` word${words}`)
      if (words < 16) return
      clearInterval(timer)
      document.body.insertAdjacentHTML('beforeend', '<i id="marked-done">done</i>')
    }, 300)
  })
  const waited = await procedures.waitForAnswer(sent.value!)
  assert.equal(waited.status, 'ok', waited.reason)
  assert.match(waited.value!.text, /word16$/)
})

// Live on gemini.google.com (2026-12-06): seven answers in a row on one Account were a finished turn that held only one of these sentences.
test("the shipped Gemini map reads Gemini's own error sentence in place of an answer as the Site's error", { skip, timeout: 60_000 }, async () => {
  const { map } = shippedSite('gemini')
  const tab = await page()
  const procedures = proceduresOf(tab, webDefaults('/unused', map), map)
  opened.push(
    async () => procedures.dispose(),
    () => release(tab),
  )
  const read = async (answer: string) => {
    await tab.setContent(
      `<user-query>Anything</user-query><model-response><h2>Gemini said</h2><message-content><p>${answer}</p></message-content><message-actions><button aria-label="Copy"></button></message-actions></model-response>`,
    )
    return procedures.readAnswer({ turns: 0, userTurns: 0 })
  }
  for (const sentence of [
    "I'm having a hard time fulfilling your request. Can I help you with something else instead?",
    'I encountered an error doing what you asked. Could you try again?',
    'Sorry, something went wrong. Please try your request again.',
  ]) {
    const failed = await read(sentence)
    assert.deepEqual([failed.status, failed.evidence.kind, failed.evidence.retryable], ['failed', 'site-error', true], sentence)
  }
  assert.equal((await read('Paris is the capital of France.')).value?.text, 'Paris is the capital of France.')
})

test('an answer that left the page between the count and the read is a failed read, not an error of the code', { skip, timeout: 60_000 }, async () => {
  const { map } = shippedSite('gemini')
  const tab = await page()
  const procedures = proceduresOf(tab, webDefaults('/unused', map), map)
  opened.push(
    async () => procedures.dispose(),
    () => release(tab),
  )
  await tab.setContent('<user-query>Anything</user-query><model-response><message-content><p>An answer.</p></message-content></model-response>')
  // The turn is counted, then the page changes under the read: the answer no longer resolves.
  procedures.engine.resolve = async () => {
    throw new ProviderError('ui_drift', 'the element is gone')
  }
  const read = await procedures.readAnswer({ turns: 0, userTurns: 0 })
  assert.deepEqual([read.status, read.evidence.turns], ['failed', 1], read.reason)
})

test("a tier asked of a Site with no Power control is the request's fault, not a drift of the map", { skip, timeout: 60_000 }, async () => {
  const { map } = shippedSite('gemini')
  const tab = await page()
  const procedures = proceduresOf(tab, webDefaults('/unused', map), map)
  opened.push(
    async () => procedures.dispose(),
    () => release(tab),
  )
  const asked = await procedures.selectPower('frontier')
  assert.deepEqual([asked.status, asked.evidence.error], ['failed', 'invalid_input'], asked.reason)
  assert.equal((await procedures.selectPower()).status, 'ok', 'no tier asked: nothing to select')
})

// The map format has said so since `ui-map@1.4`; nothing read the rule.
test("an error rule of the map `on: answer` fails the read of an answer that shows it, as the rule's kind; an earlier answer does not count", {
  skip,
  timeout: 60_000,
}, async () => {
  const shipped = shippedSite('gemini').map
  const map: UiMap = {
    ...shipped,
    elements: { ...shipped.elements, 'answer.limit': { cardinality: 'many', candidates: [{ text: { en: '^You have reached your limit' } }] } },
    errors: [...shipped.errors, { when: { visible: 'answer.limit' }, kind: 'quota_exhausted', on: 'answer' }],
  }
  const tab = await page()
  const procedures = proceduresOf(tab, webDefaults('/unused', map), map)
  opened.push(
    async () => procedures.dispose(),
    () => release(tab),
  )
  const turn = (text: string) => `<user-query>Anything</user-query><model-response><message-content><p>${text}</p></message-content></model-response>`
  await tab.setContent(turn('You have reached your limit for today.') + turn('Paris is the capital of France.'))
  assert.equal((await procedures.readAnswer({ turns: 1, userTurns: 1 })).value?.text, 'Paris is the capital of France.')
  await tab.setContent(turn('Paris is the capital of France.') + turn('You have reached your limit for today.'))
  const limited = await procedures.readAnswer({ turns: 1, userTurns: 1 })
  assert.deepEqual([limited.status, limited.evidence.error], ['failed', 'quota_exhausted'], limited.reason)
})

// Live on gemini.google.com (2026-12-06, signed in): the toggle is the button of `temp-chat-button`; on, it is named "Turn off temporary chat"
// and the chat window has `is-temporary-chat`. The address stays the home's.
test("the shipped Gemini map enters Gemini's temporary chat, and an Account of the Site asks in one unless it says otherwise", {
  skip,
  timeout: 60_000,
}, async () => {
  const { map } = shippedSite('gemini')
  const home = `<chat-window><temp-chat-button><gem-icon-button><button aria-label="Turn on temporary chat">x</button></gem-icon-button></temp-chat-button>
    <rich-textarea><div class="ql-editor" contenteditable="true"></div></rich-textarea></chat-window>
    <script>const b = document.querySelector('button'); b.onclick = () => { const on = document.querySelector('chat-window').classList.toggle('is-temporary-chat'); b.setAttribute('aria-label', on ? 'Turn off temporary chat' : 'Turn on temporary chat') }</script>`
  const server = createServer((_, response) => response.setHeader('content-type', 'text/html').end(home)).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const tab = await page()
  const web = webDefaults('/unused', map)
  const procedures = proceduresOf(tab, { ...web, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/app?hl=en` }, map)
  opened.push(
    async () => procedures.dispose(),
    () => release(tab),
    async () => void server.close(),
  )
  assert.equal(web.temporaryChat, true)
  const entered = await procedures.openChat({ temporary: 'required' })
  assert.deepEqual([entered.status, entered.evidence.temporary, entered.reason], ['ok', true, undefined])
  assert.equal(await tab.locator('chat-window.is-temporary-chat').count(), 1)
  // Asked again on the same page, the toggle is not clicked a second time: that would leave the temporary chat.
  await procedures.openChat({ temporary: 'required' })
  assert.equal(await tab.locator('chat-window.is-temporary-chat').count(), 1)
})

test('an unknown send reads the page URLs, composer characters and mode once more without resending', { skip, timeout: 60_000 }, async () => {
  const { fake, page: tab, procedures } = await start({ dropSend: true }, { sendAck: 0.3 })
  await requireSignedIn(procedures, tab, MAP)
  await enterChat(procedures, MAP, false)
  const inserted = await procedures.insertInstructions('Anything')
  assert.equal(inserted.status, 'ok', inserted.reason)
  await tab.evaluate(() => {
    document.querySelector('#send')!.addEventListener('click', () => {
      ;(document.querySelector('#mode-work') as HTMLElement).click()
    })
  })
  const urlBefore = tab.url()
  const sent = await procedures.send()
  assert.equal(sent.status, 'unknown', sent.reason)
  assert.equal(sent.evidence.composerChars, 0)
  assert.equal(sent.evidence.urlBefore, urlBefore)
  assert.equal(sent.evidence.urlAfter, tab.url())
  assert.equal(sent.evidence.requiredMode, false)
  assert.equal(fake.sent.length, 1, 'never resent')
})
