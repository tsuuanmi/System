// Ported from System 1 (tsuuanmi/system @ f199a277): packages/plugins/provider-chatgpt-web/fixtures/fake-chatgpt.ts. Changes: packages/runtime-web/README.md.
/**
 * A local stand-in for chatgpt.com, built from the live accessibility tree recorded on
 * 2026-10-11 (a research note, now in Git history).
 * It reproduces what the driver depends on, including the traps seen live:
 * - the composer mode can start on **Work**, and Chat/Work live in `group "Composer mode"`;
 * - Temporary chat (`?temporary-chat=true`) hides the mode group;
 * - the action slot shows Send (disabled when empty), Stop while running, and voice on an empty home page;
 * - turns are marked only by headings "You said:" / "ChatGPT said:"; a finished answer gets "Copy" and "Regenerate response";
 * - the send is `POST /backend-api/f/conversation` answered with an event stream that **stays open**;
 * - the composer form carries `data-chatgpt-composer` again in the app shell seen live on 2026-10-17
 *   (it had lost it on 2026-10-11, and lost it again on 2026-10-18: `unmarkedComposer`); another
 *   visible form does too, without the textbox;
 * - the textbox's accessible name is no longer "Ask ChatGPT" (since 2026-10-11; the new text is a stand-in);
 * - the model menu (`menu "Select ChatGPT model"`) lists its radios at once since 2026-12-09 (live, Chat mode; `powerMenu` is the
 *   older menu below);
 * - until 2026-12-08 the model menu had two views, as checked live on 2026-10-12: view A shows
 *   the Power slider (arrow keys; `status` "Instant, 1 of 5."; levels Instant, Low, Medium, High, Max, or `powers`) and a view toggle
 *   (`[data-model-picker-view-toggle]`) labelled with the level; view B, after the toggle, shows only the model
 *   radios. Choosing a model returns to view A;
 * - the "+" popover lists tools as buttons ("Deep research Get a detailed report"); Deep research inserts a
 *   non-editable mention chip into the composer and is not offered in Temporary chat;
 * - Deep research (live runs, 2026-10-12) first answers with a short acknowledgement. Each run has an
 *   embedded app frame (a `web-sandbox` URL) after its prompt, nesting the report frame: "Researching...",
 *   "Stop research", then "Research completed in ..." (digit-reel counters), the title under Export and
 *   Expand, and the report in the title's container. A session can hold several runs. Deep research may
 *   instead ask a clarifying question (no frame).
 * No private data from the live account is included.
 */
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http'

/** Whether `token` is the RFC 6238 code (SHA-1, 6 digits, 30 s) of a base32 secret, within one step either way. System 1 used `otpauth` for this. */
function totpValid(secret: string, token: string): boolean {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  const bits = [...secret.replace(/=+$/, '').toUpperCase()].map((c) => alphabet.indexOf(c).toString(2).padStart(5, '0')).join('')
  const key = Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)))
  const step = Math.floor(Date.now() / 30_000)
  return [-1, 0, 1].some((drift) => {
    const counter = Buffer.alloc(8)
    counter.writeBigUInt64BE(BigInt(step + drift))
    const mac = createHmac('sha1', key).update(counter).digest()
    const offset = mac[19]! & 0xf
    return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0') === token
  })
}

export interface FakeOptions {
  /** Start on the Work tab (the trap the driver must avoid). Default true. */
  startOnWork?: boolean
  /**
   * Code blocks as the live site renders them (checked 2026-11-07): no `pre`; a
   * `[data-code-block]` with the language in its header bar and the text in
   * `[data-code-block-source] code`. Default: System 1's `pre > code` with a header before it.
   */
  codeWidget?: boolean
  /** Fences shown as plain paragraph text, never as code blocks (`default` account, live 2026-11-08: "~~~~report" lines as they were written). */
  literalFences?: boolean
  /** With `codeWidget`: a block fenced with no language is a widget with no header bar (a snippet the site does not label; nm-4). */
  bareSnippets?: boolean
  /** With `codeWidget`: the header's language also sits at the start of the block's own code text, after a blank line, with a blank line after it (live 2026-11-16, work:bbbf12bc: "\nJSON\n\n{...}"). */
  labelInCode?: boolean
  /** The Chat/Work switch is rendered at all (default true); false: it never appears (the driver must refuse to send). */
  modeSwitch?: boolean
  /** The switch appears this long after the page loads, the composer being there already (default 0). */
  modeSwitchDelayMs?: number
  /** This long after the switch appears the site flips the mode to Work (a late restore of the last mode; 0: never). */
  modeFlipToWorkMs?: number
  /** The composer takes a pasted text/plain as the live editor does (default true); false: the paste is ignored, only typed text goes in. */
  pasteTaken?: boolean
  /** The composer rewrites a paste: a list line becomes a list item, its marker no longer text, as gemini.google.com's editor does (live 2026-12-06). Typed text stays as typed. */
  listPaste?: boolean
  /** A pasted text over this many characters becomes an attachment chip, as on a Team workspace (live 2026-11-07), not composer text (0: never). */
  attachOver?: number
  /** The chip shows "Adding pasted text…" this long before it holds the text (default 0; a huge value: never done). */
  attachAddingMs?: number
  /** The chip's label is not the start of the pasted text. */
  attachWrongLabel?: boolean
  /** This long after load the app turns into the logged-out home (a session that ended; 0: never). */
  signOutAfterMs?: number
  /** This long after load a challenge heading appears (0: never). */
  challengeAfterMs?: number
  /** A challenge heading shows from the first paint, beside the signed-in app. */
  challengeShown?: boolean
  /** Clicking Chat does nothing (the driver must refuse to send). */
  chatToggleBroken?: boolean
  signedIn?: boolean
  /** A "Log in" control shows beside the signed-in app (an offer to switch accounts): still signed in. */
  loginOffer?: boolean
  /** Signed in only with the `session=valid` cookie (Save-flow tests). */
  requireCookie?: boolean
  /** A signed-in page load rotates the session cookie `session_seen` (write-back tests). */
  rotateOnLoad?: boolean
  /** The conversation menu offers Delete (default true): without it a deletion fails, and nothing is deleted. */
  deleteMenu?: boolean
  /** Every page is a challenge ("Verify you are human" with its challenge frame) instead of the app. */
  captcha?: boolean
  /** Every page is an interstitial dialog: neither signed in nor signed out can be told. */
  interstitial?: boolean
  /**
   * The session is bound to the browser profile that signed in (ADR-0030), as a copy of
   * chatgpt-main's state died live (2026-10-17). `/signin` sets a session cookie and keeps a device
   * key in the profile's Cache Storage, which a copy of the portable state (cookies, localStorage,
   * IndexedDB) does not carry. Without the cookie a page is the logged-out home; with it but
   * without the key, the app becomes the logged-out home once the key fails its check.
   */
  deviceBound?: boolean
  /**
   * The first this many app pages are the site's own error page (live 2026-10-17, the first page
   * of a freshly launched profile): the signed-in shell, and in `main` a heading, an alert, and two
   * buttons, with no composer.
   */
  errorPages?: number
  /** Every page is the logged-out home: the app shell with an anonymous composer and no account. */
  loggedOutHome?: boolean
  /** A signed-in page first paints the logged-out home for this long, then the app (0: no flash). */
  logoutFlashMs?: number
  /** The open conversation's pane has its own menu button (default true); the history rows always have theirs. */
  paneMenu?: boolean
  /** The delete dialog deletes this conversation instead of the one whose menu opened it (a wrong-chat test). */
  dialogTarget?: string
  /** Account id returned by `GET /backend-api/me`. */
  userId?: string
  /** Accessible name of the send button (drift tests). */
  sendLabel?: string
  /** A `data-testid` on the Send button, so a later map candidate can find it (drift without heal). */
  sendTestId?: string
  /** Answer text, or a function of the prompt; streamed word by word. */
  answer?: string | ((prompt: string, sent: Sent) => string)
  /**
   * What the answer's Copy puts on the clipboard, from the answer's Markdown. By default, like the
   * live site, the Markdown with each code block rebuilt from the page: its language and line
   * breaks lost.
   */
  copied?: (markdown: string) => string
  /** Delay before streaming starts, in ms. */
  thinkMs?: number
  /** An answer waits for what this returns for its prompt before it streams: a test orders the answer after a step of its own, not by a clock. */
  held?: (prompt: string) => Promise<unknown> | undefined
  /**
   * The answer's text is streamed (none for an empty `answer`), then the site gives up like the live one
   * (2026-11-07): the answer holds only "This response couldn’t load", with no Copy and nothing running.
   */
  loadFailure?: boolean
  /** The send reaches the site, but the page shows neither the user's turn nor an answer (the acknowledgement is lost). */
  dropSend?: boolean
  /** Model radios in the model menu. */
  models?: string[]
  /** Models shown but locked for this account. */
  lockedModels?: string[]
  /** Deep research: time from acknowledgement to the finished report, in ms. */
  researchMs?: number
  /** Deep research stays running, however long, until a test calls `finishResearch()`. */
  researchHeld?: boolean
  /**
   * The app shell seen live on 2026-10-18: a run shows no embedded frame, and its finished report
   * is an ordinary answer after the prompt, opening with "Research completed in ...", with its own Copy.
   */
  researchInline?: boolean
  /**
   * A floating "quick chat" after the page's main (live 2026-10-18) shows the same conversation
   * again, its turns copied without their source pills.
   */
  floatingChat?: boolean
  /**
   * With `researchInline`, a running run shows its progress only in a panel outside main, the
   * thread only the acknowledgement until the report comes (live 2026-10-19: a run the thread
   * scope never saw running).
   */
  researchPanel?: boolean
  /** A framed run's source pills stand in the thread after its frame, not in the frame (live 2026-10-18). */
  framePills?: boolean
  /** The composer form is not marked `data-chatgpt-composer` (live 2026-10-18). */
  unmarkedComposer?: boolean
  /**
   * The textbox names the tab it sends to: "Work with ChatGPT" on Work (live 2026-10-18), else
   * "Chat with ChatGPT". True: it reads Work whatever is pressed (a drift test).
   */
  workComposer?: boolean
  /** Inline, the completion line shows this long before the report's answer renders after it. */
  inlineReportDelayMs?: number
  /** A finished report frame shows no title, so its report cannot be read (a drift test). */
  untitledReport?: boolean
  /** Deep research report text. */
  report?: string
  /** Whether the account has a model picker (default true); without one the driver refuses to send. */
  modelPicker?: boolean
  /** The first this many app pages come up without the model picker, the next ones with it (live on gemini.google.com 2026-12-06: a first load that never drew its mode picker). */
  pickerMissingLoads?: number
  /** Such a page is also without the temporary chat's button (live on gemini.google.com 2026-12-06, signed in). */
  halfDrawn?: boolean
  /** Whether the page has the temporary chat's button (default true). */
  temporaryButton?: boolean
  /** The model menu is already open when the page loads (a previous attempt left it so). */
  menuOpen?: boolean
  /**
   * The model menu as it was until 2026-12-08 (the Power view and a view toggle, then the radios), for the tests of Power. Default
   * false: the Chat menu of 2026-12-09, whose radios show at once, with no Power slider and no status. Then the page also has the
   * invisible (opacity 0, but clickable) picker of Work mode (`[data-model-picker-view-toggle]`, "Select model"), which switches the page to Work when clicked and
   * is counted (`GET /_/work-toggles`).
   */
  powerMenu?: boolean
  /** The Power levels, lowest first (default five). */
  powers?: string[]
  /** The Power slider ignores the arrow keys: it stays at the first level. */
  powerStuck?: boolean
  /** Features this account's tools popover offers (default all). */
  features?: string[]
  /** Deep research asks a clarifying question instead of starting. */
  clarify?: boolean
  /** Sign-in flow after the password (requireCookie mode): none, totp, push-first (then "Try another method"), email-code, or challenge. */
  mfa?: 'none' | 'totp' | 'push-first' | 'email-code' | 'challenge'
  /** Credentials the fake auth accepts. */
  email?: string
  password?: string
  /** Base32 TOTP secret the fake auth verifies against. */
  totpSecret?: string
}

export interface Sent {
  prompt: string
  mode: string
  temporary: boolean
  conversationId: string | undefined
  model: string
  power: string
  /** The model menu was open when the prompt went in. */
  menuOpen: boolean
  deepResearch: boolean
  webSearch: boolean
}

interface Conversation {
  id: string
  /** A user turn that started Deep research names its run; the run's host frame follows that turn. */
  turns: Array<{ role: 'user' | 'assistant'; text: string; research?: number }>
  researches: Array<{ done: boolean; report: string }>
}

/** The source pills of an inline report (the app shell of 2026-10-18): one shown, one in its overflow. */
const INLINE_PILLS =
  '<div><a data-inline-mention-interactive data-search-result-target href="https://www.sqlite.org/wal.html">sqlite.org</a><a data-inline-mention-interactive data-search-result-target href="https://docs.example/notes" hidden>docs.example</a></div>'

/** A run in the app shell of 2026-10-18: no frame; while it runs, its progress; once done, its report as an answer. */
function inlineRun(research: { done: boolean; report: string }): string {
  return research.done
    ? // Its citations as source pills after the answer's own container, as the live shell (2026-10-18).
      `<div class="turn"><p>Research completed in 1m · 3 citations</p><div><h4 class="sr-only">ChatGPT said:</h4><p>${research.report}</p></div>${INLINE_PILLS}<div><button aria-label="Copy">c</button></div></div>`
    : '<div class="turn"><p>Researching...</p><button>Stop research</button></div>'
}

/** The embedded app frame of one Deep research run, as the live site places it after the run's prompt. */
function researchHost(conversationId: string, index: number): string {
  return `<iframe title="Deep research" src="/web-sandbox.oai/${conversationId}/${index}" style="display:block;width:960px;height:640px;border:0"></iframe>`
}

/**
 * The host's document: it nests the report frame, and reloads until the run is done. The
 * report layout is the live one of 2026-10-12: the summary line with digit-reel counters, the
 * title, Export and Expand, then the title as a level-1 heading whose container is the report.
 */
function researchDocument(research: { done: boolean; report: string }, untitled = false): string {
  const reel = '<span>' + Array.from({ length: 30 }, (_, i) => String(i % 10)).join('<br>') + '</span>'
  const inner = research.done
    ? `<main><p>Research completed in 1m · ${reel} citations · ${reel} searches</p><p>Research findings</p>` +
      `<button aria-label="Export">e</button><button aria-label="Expand">x</button>` +
      `<div role="button" tabindex="0">${untitled ? '' : '<h1>Research findings</h1>'}<div>${research.report}</div></div></main>`
    : '<main><h2>Plan</h2><ul><li>Search sources</li></ul><p>Researching...</p><button>Stop research</button></main>'
  const escape = (text: string): string => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
  return (
    `<!doctype html><html><head><meta charset="utf-8">${research.done ? '' : '<meta http-equiv="refresh" content="1">'}</head>` +
    `<body><iframe srcdoc="${escape(inner)}" style="width:940px;height:620px;border:0"></iframe></body></html>`
  )
}

/** The shape of the live logged-out home (2026-10-17): no "Log in" name, no contenteditable composer. */
const LOGGED_OUT_HOME = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>ChatGPT</title><style>[hidden]{display:none}</style></head><body>
<nav aria-label="Chat history"><button>Deep research</button><button aria-label="Settings">s</button></nav>
<main aria-label="ChatGPT" data-app-shell data-default-home>
  <header><button data-login-button data-mobile-auth-entry>Get started</button><button data-login-button>Sign up for free</button></header>
  <aside data-recurring-login-banner hidden><h2>Log in or sign up</h2></aside>
  <h1>What can I help with?</h1>
  <form data-logged-out><button type="button" aria-label="Add files and more">+</button><input aria-label="Ask anything" type="text"></form>
</main></body></html>`

/** The app stays hidden until the profile's device key checks out; without it the page becomes the logged-out home. */
const DEVICE_CHECK = `<style>html.binding body{visibility:hidden}</style><script>
document.documentElement.classList.add('binding')
caches.open('device').then((c) => c.match('/device-key')).then((r) => (r ? r.text() : '')).then((key) => fetch('/_/device', { method: 'POST', body: key })).then((r) => {
  if (!r.ok) document.body.innerHTML = ${JSON.stringify(LOGGED_OUT_HOME.slice(LOGGED_OUT_HOME.indexOf('<body>') + 6, LOGGED_OUT_HOME.indexOf('</body>')))}
  document.documentElement.classList.remove('binding')
})
</script>`

/** The shape of the live error page (2026-10-17): the signed-in shell, an error in `main`, no composer. */
const ERROR_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>ChatGPT</title></head><body>
<nav aria-label="App navigation"><button aria-label="Open profile menu">me</button><ol aria-label="Chat history"></ol></nav>
<main><h1>Something went wrong</h1><p role="alert">An error occurred. Please try again later.</p><button>Try again</button><button>Help</button></main>
</body></html>`

function html(options: Required<FakeOptions>, conversation: Conversation | undefined, missing?: string, history: string[] = []): string {
  const all = conversation?.turns ?? []
  const turns = all
    .map((t, i) =>
      t.role === 'user'
        ? `<div class="turn"><h4 class="sr-only">You said:</h4><div>${t.text}</div><button aria-label="Copy message">c</button><button aria-label="Edit message">e</button></div>` +
          (t.research !== undefined && !options.researchInline ? researchHost(conversation!.id, t.research) + (options.framePills ? INLINE_PILLS : '') : '')
        : `<div class="turn"><div><h4 class="sr-only">ChatGPT said:</h4><p>${t.text}</p></div><div><button aria-label="Copy">c</button><button aria-label="Regenerate response">r</button></div></div>` +
          // Inline (the app shell of 2026-10-18), a run follows its acknowledgement.
          (options.researchInline && all[i - 1]?.research !== undefined ? inlineRun(conversation!.researches[all[i - 1]!.research!]!) : ''),
    )
    .join('')
  const state = JSON.stringify({ options, conversationId: conversation?.id })
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>ChatGPT</title>
<style>.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}[hidden]{display:none}</style></head>
<body${options.logoutFlashMs ? ' class="ssr"' : ''}>
${
  options.logoutFlashMs
    ? `<style>body.ssr > :not(#ssr-shell){display:none !important}</style><div id="ssr-shell"><form data-logged-out><input aria-label="Ask anything"></form><button data-login-button>Get started</button></div>` +
      `<script>setTimeout(() => { document.getElementById('ssr-shell').remove(); document.body.classList.remove('ssr') }, ${options.logoutFlashMs})</script>`
    : ''
}
<nav aria-label="App navigation"><button aria-label="Open profile menu">me</button>${options.loginOffer ? '<button data-login-button>Log in</button>' : ''}
  <ol aria-label="Chat history">${history
    .filter((id) => id !== conversation?.id)
    .map(
      (id) =>
        `<li><a href="/c/${id}">chat</a><button class="row-options" data-id="${id}" aria-label="Open conversation options" aria-haspopup="menu">…</button></li>`,
    )
    .join('')}</ol>
</nav>
${missing ? `<div role="alert">Unable to load conversation ${missing}</div>` : ''}
<div role="menu" aria-label="Conversation options" id="conv-menu" hidden><div role="menuitem" tabindex="0">Share</div><div role="menuitem" id="conv-delete" tabindex="0"${options.deleteMenu ? '' : ' hidden'}>Delete</div></div>
<div role="dialog" aria-label="Delete chat?" id="conv-dialog" hidden><p>This will delete the chat.</p><button id="conv-cancel">Cancel</button><button id="conv-confirm">Delete</button></div>
<main>
  <header>${conversation && options.paneMenu ? '<button id="conv-options" aria-label="Open conversation options" aria-haspopup="menu">…</button>' : ''}</header>
  <button id="temp" aria-label="Temporary chat">t</button>
  <button id="temp-off" aria-label="Turn off temporary chat" hidden>x</button>
  <div role="group" aria-label="Composer mode" id="modes">
    <button id="mode-chat" aria-pressed="false">Chat</button><button id="mode-work" aria-pressed="false">Work</button>
  </div>
  <main>
    <h1 id="title">Where should we begin?</h1>
    <span id="log-name" hidden>Conversation</span><section role="region" aria-labelledby="log-name" id="log">${turns}</section>
    <form data-chatgpt-composer data-thread-find-composer><input aria-label="Find in chat" type="search"></form>
    <form${options.unmarkedComposer ? '' : ' data-chatgpt-composer'} data-composer-placement="home" id="composer">
      <button type="button" aria-label="Add files and more">+</button>
      <div contenteditable="true" role="textbox" aria-multiline="true" aria-label="Chat with ChatGPT" data-composer-markdown id="input"></div>
      <button type="button" aria-label="Select ChatGPT model" aria-haspopup="menu" aria-expanded="false" id="picker"${options.modelPicker === false ? ' hidden' : ''}>Instant</button>
      <button type="button" aria-label="Dictate">d</button>
      <span id="slot"></span>
      <div data-composer-attachments id="attachments"></div>
    </form>
  </main>
</main>
${options.floatingChat ? '<section role="dialog" aria-label="Quick chat" data-floating-chat-surface><div id="float-log"></div><form><div contenteditable="true" role="textbox" aria-label="Message quick chat"></div></form></section>' : ''}
${
  options.powerMenu
    ? `<div role="menu" aria-label="Select ChatGPT model" id="model-menu" hidden>
  <div role="menuitem" data-model-picker-view-toggle id="power-label">Instant</div>
  <div id="view-a">
    <div role="status" id="power-status">Instant, 1 of ${options.powers.length}.</div>
    <div role="menuitem" aria-label="Power" tabindex="0" id="power" data-reasoning-slider><span role="slider" aria-hidden="true">●──</span></div>
  </div>
  <div id="model-radios" hidden></div>
</div>`
    : `<div role="menu" aria-label="Select ChatGPT model" id="model-menu" hidden><div id="model-radios"></div></div>
<button type="button" aria-label="Select model" data-model-picker-view-toggle id="work-toggle" style="position:fixed;left:0;top:0;width:12px;height:12px;opacity:0">Work</button>`
}
<div id="tools" hidden>
  <button type="button">Add photos &amp; files Upload from computer</button>
  <button type="button" id="tool-web">Web search Find real-time news and info</button>
  <button type="button" id="tool-dr">Deep research Get a detailed report</button>
  <button type="button" id="tool-image">Create image Visualize anything</button>
</div>
<script>
const { options, conversationId } = ${state}
let mode = options.startOnWork ? 'work' : 'chat'
const POWERS = options.powers
let power = 0
let model = options.models[0]
let temporary = new URLSearchParams(location.search).get('temporary-chat') === 'true'
let running = false
let modesShown = false
let convId = conversationId
const $ = (id) => document.getElementById(id)
function render() {
  $('mode-chat').setAttribute('aria-pressed', String(mode === 'chat'))
  $('mode-work').setAttribute('aria-pressed', String(mode === 'work'))
  $('input').setAttribute('aria-label', options.workComposer || mode === 'work' ? 'Work with ChatGPT' : 'Chat with ChatGPT')
  $('modes').hidden = temporary || !modesShown
  $('temp').hidden = temporary || options.temporaryButton === false
  $('temp-off').hidden = !temporary
  $('title').textContent = temporary ? 'Temporary chat' : 'Where should we begin?'
  const empty = !$('input').textContent.trim()
  const home = !convId && !$('log').children.length
  $('slot').innerHTML = running
    ? '<button type="button" aria-label="Stop" id="stop">s</button>'
    : (empty && home && !temporary
      ? '<button type="button" aria-label="Start Voice">v</button>'
      : '<button type="button" aria-label="' + options.sendLabel + '" id="send"' + (options.sendTestId ? ' data-testid="' + options.sendTestId + '"' : '') + (empty ? ' disabled' : '') + '>↑</button>')
  if ($('send')) $('send').onclick = send
  if ($('stop')) $('stop').onclick = () => { running = false; render() }
}
function renderMenu() {
  if (options.powerMenu) {
    $('power-label').textContent = POWERS[power]
    $('power-status').textContent = POWERS[power] + ', ' + (power + 1) + ' of ' + POWERS.length + '.'
  }
  $('picker').textContent = options.powerMenu ? POWERS[power] : model
  $('model-radios').innerHTML = options.models.map((m) => '<div role="menuitemradio" aria-checked="' + (m === model) + '"'
    + (options.lockedModels.includes(m) ? ' aria-disabled="true"' : '') + ' data-model="' + m + '">' + m + '</div>').join('')
  for (const el of document.querySelectorAll('[data-model]')) el.onclick = () => {
    if (el.getAttribute('aria-disabled') !== 'true') { model = el.dataset.model; showView('a'); renderMenu() }
  }
}
function showView(view) { if (options.powerMenu) { $('view-a').hidden = view !== 'a'; $('model-radios').hidden = view !== 'b' } }
if (options.powerMenu) $('power-label').onclick = () => showView($('model-radios').hidden ? 'b' : 'a')
// The picker of Work mode: a click on it leaves the page in Work on every later load, as the live site did (2026-12-09).
$('work-toggle')?.addEventListener('click', () => { mode = 'work'; render(); fetch('/_/work-toggles', { method: 'POST' }) })
$('picker').onclick = () => { const open = $('model-menu').hidden; $('model-menu').hidden = !open; $('picker').setAttribute('aria-expanded', String(open)); showView('a'); renderMenu() }
$('power')?.addEventListener('keydown', (e) => {
  if (options.powerStuck) return
  if (e.key === 'ArrowRight') power = Math.min(POWERS.length - 1, power + 1)
  if (e.key === 'ArrowLeft') power = Math.max(0, power - 1)
  renderMenu()
})
if (options.menuOpen) { $('model-menu').hidden = false; $('picker').setAttribute('aria-expanded', 'true'); renderMenu() }
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { $('model-menu').hidden = true; $('tools').hidden = true; $('picker').setAttribute('aria-expanded', 'false') } })
document.querySelector('[aria-label="Add files and more"]').onclick = () => {
  const features = options.features ?? ['deep-research', 'web-search', 'image-generation']
  $('tool-dr').hidden = temporary || !features.includes('deep-research')
  $('tool-web').hidden = !features.includes('web-search')
  $('tool-image').hidden = !features.includes('image-generation')
  $('tools').hidden = !$('tools').hidden
}
$('tool-web').onclick = () => {
  // Like the live site: an inline "Web search" pill in the composer.
  $('input').innerHTML = '<p><span contenteditable="false" data-system-hint-type="search" data-prompt-link-href="chatgpt-system-hint://search"><span>Web search</span></span>&nbsp;</p>'
  $('tools').hidden = true
  render()
}
$('tool-dr').onclick = () => {
  const chip = '<span contenteditable="false" data-prompt-link-href="app://connector_openai_deep_research" app-mention-name="deep-research"><img alt="Deep research">Deep research</span>&nbsp;'
  $('input').innerHTML = '<p>' + chip + '</p>'
  $('tools').hidden = true
  render()
}
// The menu acts on the chat whose button opened it: the open one's, or a history row's.
let menuFor = convId
if ($('conv-options')) $('conv-options').onclick = () => { menuFor = convId; $('conv-menu').hidden = false }
for (const row of document.querySelectorAll('.row-options')) row.onclick = () => { menuFor = row.dataset.id; $('conv-menu').hidden = false }
$('conv-delete').onclick = () => { $('conv-menu').hidden = true; $('conv-dialog').hidden = false }
$('conv-cancel').onclick = () => { $('conv-dialog').hidden = true }
$('conv-confirm').onclick = async () => {
  // Like the live site: the chat is hidden from the history, then the app goes home.
  const res = await fetch('/backend-api/conversation/' + (options.dialogTarget || menuFor), { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ is_visible: false }) })
  $('conv-dialog').hidden = true
  if (res.ok) location.assign('/')
}
if (options.modeSwitch) setTimeout(() => {
  modesShown = true
  render()
  if (options.modeFlipToWorkMs) setTimeout(() => { mode = 'work'; render() }, options.modeFlipToWorkMs)
}, options.modeSwitchDelayMs)
if (options.signOutAfterMs) setTimeout(() => {
  $('composer').remove()
  document.body.insertAdjacentHTML('beforeend', '<form data-logged-out><input aria-label="Ask anything"></form><button data-login-button>Get started</button>')
}, options.signOutAfterMs)
if (options.challengeShown) document.body.insertAdjacentHTML('beforeend', '<h1>Verify you are human</h1>')
if (options.challengeAfterMs) setTimeout(() => document.body.insertAdjacentHTML('beforeend', '<h1>Verify you are human</h1>'), options.challengeAfterMs)
$('mode-chat').onclick = () => { if (!options.chatToggleBroken) mode = 'chat'; render() }
$('mode-work').onclick = () => { mode = 'work'; render() }
$('temp').onclick = () => { temporary = true; history.pushState({}, '', '/?temporary-chat=true'); render() }
$('temp-off').onclick = () => { temporary = false; history.pushState({}, '', '/'); render() }
$('input').addEventListener('input', render)
// Like the live editor: a paste is handled by the page (the default is prevented), as one insertion of its text/plain.
const attached = []
$('input').addEventListener('paste', (e) => {
  if (!options.pasteTaken) return
  e.preventDefault()
  const pasted = e.clipboardData.getData('text/plain')
  if (options.attachOver && pasted.length > options.attachOver) {
    // Like the live site: a long paste becomes a chip labelled with the start of the text and an ellipsis, after an adding state.
    const adding = document.createElement('span')
    adding.textContent = 'Adding pasted text…'
    $('attachments').append(adding)
    setTimeout(() => {
      adding.remove()
      const surface = document.createElement('span')
      surface.className = 'composer-attachment-surface'
      const button = document.createElement('button')
      button.type = 'button'
      button.setAttribute('aria-label', (options.attachWrongLabel ? 'Something else entirely' : pasted.replace(/\\s+/g, ' ').slice(0, 60)) + '…')
      surface.append(button)
      $('attachments').append(surface)
      attached.push(pasted)
    }, options.attachAddingMs)
    return
  }
  $('input').dataset.pasted = String(Number($('input').dataset.pasted || 0) + 1)
  if (options.listPaste) {
    for (const line of pasted.split('\\n')) {
      const item = /^(\\d+[.)]|[-*+]) (.*)$/.exec(line)
      const kind = item ? (/\\d/.test(item[1]) ? 'OL' : 'UL') : 'P'
      let list = $('input').lastElementChild
      if (item && list?.tagName !== kind) list = $('input').appendChild(document.createElement(kind))
      const block = item ? list.appendChild(document.createElement('li')) : $('input').appendChild(document.createElement('p'))
      block.textContent = item ? item[2] : line
    }
    return void render()
  }
  document.execCommand('insertText', false, e.clipboardData.getData('text/plain'))
})
$('input').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); if (!running && $('input').textContent.trim()) send() } })
async function send() {
  const deepResearch = !!$('input').querySelector('[data-prompt-link-href="app://connector_openai_deep_research"]')
  const webSearch = !!$('input').querySelector('[data-prompt-link-href="chatgpt-system-hint://search"]')
  // Like the live site: the typed text, paragraphs as lines, without mention chips.
  const chips = [...$('input').querySelectorAll('[contenteditable="false"]')].map((el) => el.innerText)
  let prompt = $('input').innerText
  for (const chip of chips) prompt = prompt.replace(chip, '')
  prompt = [prompt.replace(/\\u00a0/g, ' ').trim(), ...attached].join('\\n')
  attached.length = 0
  $('attachments').textContent = ''
  $('input').textContent = ''
  const user = document.createElement('div')
  user.className = 'turn'
  user.innerHTML = '<h4 class="sr-only">You said:</h4><div></div><button aria-label="Copy message">c</button><button aria-label="Edit message">e</button>'
  user.querySelector('div').textContent = prompt
  if (!options.dropSend) $('log').append(user)
  running = true
  render()
  const res = await fetch('/backend-api/f/conversation', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt, mode, temporary, conversationId: convId, model, power: POWERS[power], menuOpen: !$('model-menu').hidden, deepResearch, webSearch }) })
  const reader = res.body.getReader()
  const answer = document.createElement('div')
  answer.className = 'turn'
  answer.innerHTML = '<div><h4 class="sr-only">ChatGPT said:</h4><p></p></div>'
  let started = false
  let raw = ''
  const decoder = new TextDecoder()
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    for (const line of decoder.decode(value).split('\\n')) {
      if (!line.startsWith('data: ')) continue
      const event = JSON.parse(line.slice(6))
      if (event.conversationId && !convId) {
        convId = event.conversationId
        // Like the live site, the conversation URL appears as soon as the stream starts.
        if (!temporary) history.pushState({}, '', '/c/' + convId)
      }
      if (event.delta !== undefined) {
        if (!started) { if (!options.dropSend) $('log').append(answer); started = true }
        raw += event.delta
        answer.querySelector('p').textContent += event.delta
      }
      if (typeof event.research === 'number' && options.researchInline) {
        // No frame: the run shows its progress after the answer, then its report as an answer of its own.
        const run = document.createElement('div')
        run.className = 'turn'
        run.innerHTML = '<p>Researching...</p><button>Stop research</button>'
        const index = event.research
        if (options.researchPanel) {
          const panel = document.createElement('aside')
          panel.setAttribute('aria-label', 'Deep research')
          panel.innerHTML = '<p>Researching...</p><button>Stop research</button>'
          document.body.append(panel)
          run.innerHTML = ''
          setTimeout(() => answer.after(run), 0)
          run.dataset.panel = 'true'
          run.panel = panel
        } else setTimeout(() => answer.after(run), 0)
        const poll = setInterval(async () => {
          const state = await (await fetch('/_/research/' + convId + '/' + index)).json()
          if (!state.done) return
          clearInterval(poll)
          const copy = state.report
          if (run.panel) run.panel.remove()
          // As the live shell (2026-10-18): the completion line stands before the answer's own container,
          // which may render a moment later.
          run.innerHTML = '<p>Research completed in 1m · 3 citations</p>'
          setTimeout(() => {
            run.insertAdjacentHTML('beforeend', '<div><h4 class="sr-only">ChatGPT said:</h4><p>' + state.report + '</p></div>' + ${JSON.stringify(INLINE_PILLS)} + '<div><button aria-label="Copy">c</button></div>')
            run.querySelector('[aria-label="Copy"]').addEventListener('click', () => navigator.clipboard.writeText(copy))
          }, options.inlineReportDelayMs)
        }, 300)
      } else if (typeof event.research === 'number') {
        // The run's embedded app goes after its prompt; it updates itself until the report is done.
        const holder = document.createElement('div')
        answer.before(holder)
        holder.outerHTML = '<iframe title="Deep research" src="/web-sandbox.oai/' + convId + '/' + event.research + '" style="display:block;width:960px;height:640px;border:0"></iframe>' + (options.framePills ? ${JSON.stringify(INLINE_PILLS)} : '')
      }
      if (event.failed) {
        if (!started) { $('log').append(answer); started = true }
        answer.querySelector('p').textContent = 'This response couldn\u2019t load'
        running = false
        render()
      }
      if (event.done) {
        // Like the live site: the finished answer renders its Markdown; Copy copies the Markdown itself.
        const markdown = raw
        answer.querySelector('p').innerHTML = renderMarkdown(markdown)
        const actions = document.createElement('div')
        actions.innerHTML = '<button aria-label="Copy">c</button><button aria-label="Regenerate response">r</button>'
        const copy = event.copy
        actions.firstChild.addEventListener('click', () => navigator.clipboard.writeText(copy))
        answer.append(actions)
        running = false
        history.pushState({}, '', '/c/' + convId + (temporary ? '?temporary-chat=true' : ''))
        render()
      }
    }
  }
}
function renderMarkdown(text) {
  // Code blocks are set aside while the inline rules run, so their backticks stay as they are.
  const blocks = []
  const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(options.literalFences ? /$^/ : /(\x60{3,}|~{3,})([^\\n]*)\\n([\\s\\S]*?)\\n\\1[\x60~]*[ \\t]*(?=\\n|$)/g, (_, _fence, lang, code) => '\x00' + (blocks.push(options.codeWidget
      ? '<div data-client-defined-widget="code_block"><div data-code-block="true" data-markdown-copy="code-block">' + (options.bareSnippets && !lang ? '' : '<div data-markdown-copy="exclude" contenteditable="false"><div class="min-w-0 truncate flex-1">' + (lang || 'Code') + '</div><button type="button" aria-label="Copy code"></button></div>') + '<div data-code-block-source="true"><code><span><span>' + (options.labelInCode && lang ? '\\n' + lang + '\\n\\n' : '') + code + '</span></span></code></div></div></div>'
      : '<div>' + (lang || 'Code') + '</div><pre><code>' + code + '</code></pre>') - 1) + '\x00')
  return escaped.replace(/\\*\\*([^*]+)\\*\\*/g, '<strong>$1</strong>').replace(/\x60([^\x60]+)\x60/g, '<code>$1</code>')
    .replace(/\\[([^\\]]+)\\]\\(([^)]+)\\)/g, '<a href="$2">$1</a>')
    .replace(/\x00(\\d+)\x00/g, (_, i) => blocks[i])
}
// The floating quick chat mirrors the conversation, its turns copied without their source pills.
if (options.floatingChat) {
  const mirror = () => {
    const copy = $('log').cloneNode(true)
    copy.querySelectorAll('[data-inline-mention-interactive]').forEach((pill) => pill.remove())
    $('float-log').innerHTML = copy.innerHTML
  }
  new MutationObserver(mirror).observe($('log'), { childList: true, subtree: true, characterData: true })
  mirror()
}
render()
fetch('/backend-api/me')
</script></body></html>`
}

/** Serves the fake site; `sent` records every conversation POST the page made. */
/** Plain HTML forms shaped like the auth pages (the email page as seen live; later steps unverified). */
function authPage(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body><main><h1>${title}</h1>${body}</main></body></html>`
}
const field = (label: string, name: string, type = 'text'): string => `<label>${label}<input name="${name}" type="${type}" aria-label="${label}"></label>`

export class FakeChatGpt {
  /** Code submissions the fake auth received (for bounds tests). */
  readonly codeAttempts: string[] = []
  readonly sent: Sent[] = []
  readonly conversations = new Map<string, Conversation>()

  /** Finish every held Deep research run now (`researchHeld`). */
  finishResearch(): void {
    for (const c of this.conversations.values()) for (const run of c.researches) run.done = true
  }
  /** Conversations deleted from the history (PATCH is_visible false): they no longer open. */
  readonly deleted = new Set<string>()
  /** Every deletion request the page made, by conversation id (a repeated click shows twice). */
  readonly deleteRequests: string[] = []
  /** Error pages served so far (`errorPages`). */
  errorPagesShown = 0
  /** App pages served without the model picker so far (`pickerMissingLoads`). */
  pickerMissingShown = 0
  /** How many times the page's Work-mode picker was clicked: a Site check that clicked it left the Account in Work. */
  workToggles = 0
  /** Device checks of a `deviceBound` session, in order: whether each passed. */
  readonly deviceChecks: boolean[] = []
  /** Sessions signed in at `/signin` and the device key each was bound to. */
  private readonly devices = new Map<string, string>()
  private server: Server | undefined
  private readonly streams = new Set<ServerResponse>()
  options: Required<FakeOptions>
  origin = ''

  constructor(options: FakeOptions = {}) {
    this.options = {
      startOnWork: true,
      modeSwitch: true,
      pasteTaken: true,
      listPaste: false,
      attachOver: 0,
      attachAddingMs: 0,
      attachWrongLabel: false,
      modeSwitchDelayMs: 0,
      modeFlipToWorkMs: 0,
      signOutAfterMs: 0,
      challengeAfterMs: 0,
      challengeShown: false,
      codeWidget: false,
      literalFences: false,
      bareSnippets: false,
      labelInCode: false,
      chatToggleBroken: false,
      signedIn: true,
      loginOffer: false,
      requireCookie: false,
      rotateOnLoad: false,
      deleteMenu: true,
      captcha: false,
      interstitial: false,
      deviceBound: false,
      floatingChat: false,
      researchPanel: false,
      framePills: false,
      unmarkedComposer: false,
      workComposer: false,
      researchInline: false,
      inlineReportDelayMs: 0,
      untitledReport: false,
      errorPages: 0,
      loadFailure: false,
      dropSend: false,
      loggedOutHome: false,
      logoutFlashMs: 0,
      paneMenu: true,
      dialogTarget: '',
      userId: 'user-fake123',
      sendLabel: 'Send',
      sendTestId: '',
      answer: 'OK',
      thinkMs: 300,
      held: () => undefined,
      models: ['Latest', 'GPT-6', 'GPT-5.6 Sol', 'GPT-5.5'],
      lockedModels: [],
      researchMs: 1500,
      researchHeld: false,
      report: 'Deep research report body.',
      clarify: false,
      features: ['deep-research', 'web-search', 'image-generation'],
      modelPicker: true,
      pickerMissingLoads: 0,
      halfDrawn: false,
      temporaryButton: true,
      menuOpen: false,
      powerMenu: false,
      powers: ['Instant', 'Low', 'Medium', 'High', 'Max'],
      powerStuck: false,
      mfa: 'totp',
      email: 'operator@example.test',
      password: 'correct horse',
      totpSecret: 'JBSWY3DPEHPK3PXP',
      copied: (markdown) =>
        markdown.replace(/(```)[^\n]*\n([\s\S]*?)\n```/g, (_, fence: string, code: string) => `${fence}\n${code.split('\n').join('')}\n${fence}`),
      ...options,
    }
  }

  async start(): Promise<string> {
    this.server = createServer((req, res) => void this.handle(req, res))
    await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', resolve))
    this.origin = `http://127.0.0.1:${(this.server.address() as { port: number }).port}`
    return this.origin
  }

  async stop(): Promise<void> {
    for (const stream of this.streams) stream.destroy()
    // A Chrome that outlives the site (the file's shared one) may hold idle connections open: `close()` would wait for them.
    this.server?.closeAllConnections()
    await new Promise<void>((resolve) => this.server?.close(() => resolve()) ?? resolve())
  }

  /** A multi-step sign-in: email, password, then the configured second step. */
  private async auth(url: URL, req: IncomingMessage, res: ServerResponse): Promise<void> {
    let body = ''
    for await (const chunk of req) body += String(chunk)
    const form = new URLSearchParams(body)
    const page = (html: string): void => void res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(html)
    const signedIn = (): void => {
      res.writeHead(302, { location: '/', 'set-cookie': 'session=valid; Path=/; Max-Age=3600' })
      res.end()
    }
    const codePage = (title: string): void =>
      page(authPage(title, `<form method="post" action="/auth/code">${field('Code', 'code')}<button type="submit">Continue</button></form>`))
    switch (url.pathname) {
      case '/auth/login':
        return page(
          authPage(
            'Log in or sign up',
            `<button>Continue with Google</button><form method="post" action="/auth/email">${field('Email address', 'email', 'email')}<button type="submit">Continue</button></form>`,
          ),
        )
      case '/auth/email':
        if (form.get('email') !== this.options.email) return page(authPage('Log in or sign up', '<p>Unknown account</p>'))
        return page(
          authPage(
            'Enter your password',
            `<form method="post" action="/auth/password">${field('Password', 'password', 'password')}<button type="submit">Continue</button></form>`,
          ),
        )
      case '/auth/password': {
        if (form.get('password') !== this.options.password) return page(authPage('Enter your password', '<p>Wrong password</p>'))
        const mfa = this.options.mfa
        if (mfa === 'none') return signedIn()
        if (mfa === 'challenge') return page(authPage('Verify you are human', '<iframe title="Widget containing a Cloudflare security challenge"></iframe>'))
        if (mfa === 'email-code') return codePage('Check your inbox')
        if (mfa === 'push-first')
          return page(authPage('Check your phone', '<form method="get" action="/auth/methods"><button type="submit">Try another method</button></form>'))
        return codePage('Check your authenticator app')
      }
      case '/auth/methods':
        return page(authPage('Choose a method', '<form method="get" action="/auth/authenticator"><button type="submit">Authenticator app</button></form>'))
      case '/auth/authenticator':
        return codePage('Check your authenticator app')
      case '/auth/code': {
        const code = form.get('code') ?? ''
        this.codeAttempts.push(code)
        const ok = this.options.mfa === 'email-code' ? code === '424242' : totpValid(this.options.totpSecret, code)
        if (ok) return signedIn()
        return codePage(this.options.mfa === 'email-code' ? 'Check your inbox' : 'Check your authenticator app')
      }
    }
    res.writeHead(404).end()
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', this.origin)
    if (url.pathname === '/backend-api/f/conversation' && req.method === 'POST') {
      let body = ''
      for await (const chunk of req) body += String(chunk)
      const sent = JSON.parse(body) as Sent
      this.sent.push(sent)
      const id = sent.conversationId ?? randomUUID()
      const conversation = this.conversations.get(id) ?? { id, turns: [], researches: [] }
      this.conversations.set(id, conversation)
      const user: Conversation['turns'][number] = { role: 'user', text: sent.prompt }
      conversation.turns.push(user)
      const research = sent.deepResearch && !this.options.clarify
      const answer = sent.deepResearch
        ? this.options.clarify
          ? 'Which aspect should the research focus on?'
          : 'Deep Research has started investigating. The final report will appear here.'
        : typeof this.options.answer === 'function'
          ? this.options.answer(sent.prompt, sent)
          : this.options.answer
      if (research) {
        const run = { done: false, report: this.options.report }
        user.research = conversation.researches.push(run) - 1
        if (!this.options.researchHeld)
          setTimeout(() => {
            run.done = true
          }, this.options.researchMs).unref()
      }
      // Like a real session, the cookie is refreshed while answering.
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'set-cookie': `session_refresh=${this.sent.length}; Path=/; Max-Age=3600` })
      this.streams.add(res)
      res.write(`data: ${JSON.stringify({ conversationId: id })}\n\n`)
      await this.options.held(sent.prompt)
      await new Promise((resolve) => setTimeout(resolve, this.options.thinkMs))
      for (const word of answer.split(/(?<= )/)) {
        res.write(`data: ${JSON.stringify({ delta: word })}\n\n`)
        await new Promise((resolve) => setTimeout(resolve, 60))
      }
      if (this.options.loadFailure) return void res.write(`data: ${JSON.stringify({ failed: true })}\n\n`)
      conversation.turns.push({ role: 'assistant', text: answer })
      res.write(`data: ${JSON.stringify({ done: true, research: user.research ?? false, copy: this.options.copied(answer) })}\n\n`)
      // Like the live site, the stream is left open after the answer is complete.
      return
    }
    if (url.pathname === '/signin' && this.options.deviceBound) {
      const sid = randomBytes(8).toString('hex')
      const key = randomBytes(8).toString('hex')
      this.devices.set(sid, key)
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'set-cookie': `SID=${sid}; Path=/; Max-Age=86400; HttpOnly` })
      res.end(
        `<!doctype html><html><body><p id="bound" hidden>signed in</p><script>caches.open('device').then((c) => c.put('/device-key', new Response('${key}'))).then(() => { document.getElementById('bound').hidden = false })</script></body></html>`,
      )
      return
    }
    if (url.pathname === '/_/work-toggles') {
      if (req.method === 'POST') this.workToggles++
      return void res.end(String(this.workToggles))
    }
    if (url.pathname === '/_/device' && req.method === 'POST') {
      let key = ''
      for await (const chunk of req) key += String(chunk)
      const sid = /(?:^|; )SID=([0-9a-f]+)/.exec(req.headers.cookie ?? '')?.[1]
      const ok = sid !== undefined && this.devices.get(sid) === key
      this.deviceChecks.push(ok)
      res.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' }).end('{}')
      return
    }
    const bound = this.options.deviceBound && this.devices.has(/(?:^|; )SID=([0-9a-f]+)/.exec(req.headers.cookie ?? '')?.[1] ?? '')
    const signedIn = this.options.deviceBound
      ? bound
      : this.options.requireCookie
        ? /(?:^|; )session=valid(?:;|$)/.test(req.headers.cookie ?? '')
        : this.options.signedIn
    const runState = /^\/_\/research\/([0-9a-f-]+)\/(\d+)$/.exec(url.pathname)
    if (runState) {
      const run = this.conversations.get(runState[1]!)?.researches[Number(runState[2])]
      res.writeHead(run ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify(run ?? {}))
      return
    }
    const hostMatch = /^\/web-sandbox\.oai\/([0-9a-f-]+)\/(\d+)$/.exec(url.pathname)
    if (hostMatch) {
      const run = this.conversations.get(hostMatch[1]!)?.researches[Number(hostMatch[2])]
      res.writeHead(run ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' })
      res.end(run ? researchDocument(run, this.options.untitledReport) : '')
      return
    }
    const patched = /^\/backend-api\/conversation\/([0-9a-f-]+)$/.exec(url.pathname)
    if (patched && req.method === 'PATCH') {
      this.deleteRequests.push(patched[1]!)
      const known = signedIn && this.conversations.delete(patched[1]!)
      if (known) this.deleted.add(patched[1]!)
      res.writeHead(known ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify({ success: known }))
      return
    }
    if (url.pathname === '/backend-api/me' && req.method === 'GET') {
      res.writeHead(signedIn ? 200 : 401, { 'content-type': 'application/json' })
      res.end(JSON.stringify(signedIn ? { id: this.options.userId, object: 'user' } : { detail: 'unauthorized' }))
      return
    }
    // A session-bound site without its session shows its logged-out home, as the live one did.
    if (this.options.deviceBound && !signedIn && !url.pathname.startsWith('/auth') && !url.pathname.startsWith('/backend-api')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(LOGGED_OUT_HOME)
      return
    }
    if (!signedIn && !url.pathname.startsWith('/auth')) {
      res.writeHead(302, { location: '/auth/login' })
      res.end()
      return
    }
    res.setHeader('content-type', 'text/html; charset=utf-8')
    if (this.options.captcha)
      return void res.end(
        '<!doctype html><html><body><h1>Verify you are human</h1><iframe title="Widget containing a Cloudflare security challenge" src="/cdn-cgi/challenge-platform/h/b" style="width:300px;height:65px"></iframe></body></html>',
      )
    if (this.options.loggedOutHome && !url.pathname.startsWith('/auth')) return void res.end(LOGGED_OUT_HOME)
    if (this.options.interstitial)
      return void res.end(
        '<!doctype html><html><body><div role="dialog" aria-label="Before you continue"><h2>Before you continue</h2><button>Continue</button></div></body></html>',
      )
    if (url.pathname.startsWith('/auth')) return this.auth(url, req, res)
    if (this.options.rotateOnLoad) res.setHeader('set-cookie', `session_seen=${Date.now()}; Path=/; Max-Age=3600`)
    if (this.errorPagesShown < this.options.errorPages) {
      this.errorPagesShown++
      return void res.end(ERROR_PAGE)
    }
    const match = /^\/c\/([0-9a-f-]+)$/.exec(url.pathname)
    const bare = this.pickerMissingShown < this.options.pickerMissingLoads
    if (bare) this.pickerMissingShown++
    const options = bare ? { ...this.options, modelPicker: false, temporaryButton: !this.options.halfDrawn } : this.options
    const page = html(options, match ? this.conversations.get(match[1]!) : undefined, match && this.deleted.has(match[1]!) ? match[1] : undefined, [
      ...this.conversations.keys(),
    ])
    res.end(this.options.deviceBound ? page.replace('<head>', `<head>${DEVICE_CHECK}`) : page)
  }
}
