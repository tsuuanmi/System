---
description: "The optional runtime-web row: ChatGPT website Accounts as Workers through a headed Chrome; read it to enable, sign in, recover or change the web Runtime and its ported page logic."
kind: "package-reference"
---

# @system/runtime-web

## Summary

`runtime-web` is the `runtime-web` Cordis row: the `web` Runtime, where an Account is the operator's own signed-in
ChatGPT website session driven through a genuine headed Chrome (PROP-0005
([retired](../../docs/governance/retired.md))). It is its own package and an **optional, off** row (config-first
optionality): System's core and the CLI Runtimes of [@system/runtime-cli](../runtime-cli/README.md) do not depend on it,
are tested without it, and work when it is off. It injects `capabilities`, `artifacts` and `subprocess` (DSH), provides
no service and reads no other Runtime's service or config
([ADR-0018](../../docs/decisions/ADR-0018-runtimes-plug-into-the-worker-registry.md) decision 3). Its browser
dependencies (`patchright-core`, `@puppeteer/browsers`, `@novnc/novnc`, `ws`, `ajv`, `yaml`) are this package's alone.
It does not run the CLI Workers (`runtime-cli` owns them), solve a challenge or choose a Worker (routing is the Work
controller's); the Chrome profile is the Account's credential. The page logic of ChatGPT (System 1's driver, UI engine
and UI map, ported whole) lives inside this package under `src/driver/` and `ui/`; the Runtime
([chatgpt.ts](src/chatgpt.ts)) launches the browser, builds the prompt, runs the turn through it and records the
exchange.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

The operator turns the row on in a profile patch and lists the Accounts in its `config.accounts`
([how to enable it](../../docs/operations/accounts-and-workers.md#the-web-account)). Then `system workers` shows each Account,
and `system workers login` and `system workers recheck` reach its Worker by ref.

### Composition

The row in [packages/bundle/cordis.patch.yml](../bundle/cordis.patch.yml) is off:

```yaml
- id: runtime-web
  name: '@system/runtime-web'
  disabled: true
```

- **Injects:** `capabilities`, `artifacts`, `subprocess` (DSH). It provides no service.
- **Accounts** are this row's own `config.accounts`. At start the row checks each (Xvfb, the Chrome, the settings),
  registers its Worker in the Worker registry and keeps its sign-in state; `system workers` shows the result, a refused
  Account with its reason. Sign-in and recheck are the Worker's own (`signIn`, `recheck`), so `system workers login`
  and `recheck` reach them by ref; an Account that is not registered is refused there with the reason it was not.
  An Account's capabilities are `web.search` and `web.browse` (declared by the Runtime), the ones its entry lists and,
  when the UI map binds a Power control, `tier.economy`, `tier.standard` and `tier.frontier`.
- **Row off:** there are no web Accounts: `system workers` lists none, `system workers login` says the ref is not
  registered, and none of this package is loaded. An old profile that patches `web-worker` or `agents` is refused at
  start ([how to move](../../docs/operations/accounts-and-workers.md#moving-the-accounts-to-runtime-cli-and-runtime-web)).

Every config field, its unit and default are described on `Config` in [src/index.ts](src/index.ts) (see
[Clocks](#clocks) for per-stage `timeouts`). Example row with the row turned on:

```yaml
# $DSH_HOME/profiles/system/cordis.patch.yml
- id: runtime-web
  disabled: false
  config:
    # attemptTimeoutMinutes: 60   (an optional backstop; none by default)
    accounts:
      - ref: web/chatgpt/default
        site: chatgpt
        capabilities: [research]
        profileDir: web/chatgpt/default
        temporaryChat: true
        url: https://chatgpt.com/
        chromePath: ...
        timeouts: {load: 120, answer: 1800, stable: 3}
        cooldownSeconds: [120, 300]
```

### No browser in the default suites

With `SYSTEM_NO_BROWSER=1` (set by the `test` and `smoke` scripts, not by `test:web`) every launch of Chrome or Xvfb
(`chromeMajor`, `startXvfb`, `launch`, `startRemoteLogin`) throws "a browser launch was refused" before anything is
spawned ([no-browser.ts](src/no-browser.ts), [tests/no-browser.test.ts](tests/no-browser.test.ts)).

### Clocks

No total-time limit cuts a wait that is still making progress (operator rule, intent 207bc2d27ebf). Every clock is in
seconds, optional, and has a generous default in `TIMEOUT_DEFAULTS` ([chatgpt.ts](src/chatgpt.ts)); the UI map's
`settings` hold the site's own (`readyMs`, `modeReadyMs`, `attachWaitMs`, `sendAckMs`, `answerTimeoutMs`, ...), and an
account's number wins.

| key | default | what it bounds |
|---|---|---|
| `load` | 120 | how long a page may show nothing of the app; a page still loading restarts it |
| `loadBackstop` | 1800 | a page that is still loading, and every navigation |
| `answer` | 1800 | how long nothing may move while an answer is awaited |
| `backstop` | 21600 | the whole wait for an answer |
| `stable` | 3 | how long the answer's text must hold once it can be complete |
| `launch`, `launchGrace` | 120, 10 | Chrome's start (also Xvfb's), and the margin after it for a launch that neither returns nor fails |
| `mode`, `attach`, `sendAck` | the map's | the Chat/Work switch; a pasted body settling; a sent prompt showing as a new turn |
| `screenshot`, `diagnostics` | 30, 30 | the failure evidence |
| `login`, `remote` | 1800, 3600 | a manual sign-in's wait; a remote sign-in session's life |

A timeout is told by Playwright's own error class (`errors.TimeoutError`), never by the words of its message. The Chrome
is `chromePath`, else `CHROME_PATH`, else a system Chrome found by name on `PATH` (`google-chrome`,
`google-chrome-stable`, `chromium`, `chromium-browser`; no install directory is assumed) no older than the engine's
Chromium, else the pinned Chrome for Testing ([chrome.lock.json](chrome.lock.json)), installed under
`$DSH_HOME/system/browsers` on first use ([chrome.ts](src/chrome.ts)). Chrome's `TMPDIR` is `os.tmpdir()`, so `TMPDIR`;
only a directory too deep for its 107-byte profile socket (55 characters are allowed) is replaced by a short owner-only
one under `XDG_RUNTIME_DIR`, else the platform's own. [display.ts](src/display.ts) keeps `/tmp/.X11-unix` and
`/tmp/.X<n>-lock` literal: they are the X ABI's own places, which `TMPDIR` does not move.

### Accounts and attempts

The Account's state is in `$DSH_HOME/system/web/<site>/<name>`; a `profileDir` that is set replaces that directory.

An Account `web/chatgpt/<name>` runs one step as one prompt in the operator's own signed-in ChatGPT web session. It is in
[chatgpt.ts](src/chatgpt.ts) (the sign-in is in [chatgpt-login.ts](src/chatgpt-login.ts)), drives a genuine headed
Chrome with `patchright-core` 1.63.0 (System 1's pin), and runs inside the Host, not as a spawned process. It is
configured in this row's `config.accounts` and the row is off by default: [enable
it](../../docs/operations/accounts-and-workers.md#the-web-account).

One attempt:

1. **Launch** a persistent Chrome context on `profileDir`, **headed**: the profile is the Account's credential and is
   reused by every attempt. One attempt at a time per Account (Chrome locks the profile). The browser is never
   headless: it runs on the Host's `DISPLAY`, or when there is none on a private Xvfb ([display.ts](src/display.ts))
   that the attempt starts and stops, also on cancel and on the time limit. Without Xvfb on `PATH` the Account is
   refused at registration, as is every account when the shipped UI map did not load (WW6f; one line, the first
   schema error). **No restored tabs (WW1):** before every launch `prepareProfile` sets the profile's startup
   preference to a new tab page, marks its last exit clean and removes its tab sessions (`Default/Sessions`); Cookies,
   Login Data, Local Storage, Session Storage and IndexedDB are never touched. A profile a running Chrome holds is
   left alone, and `launch` refuses one: the attempt fails saying which Chrome (pid) holds it, and that Chrome is never
   touched. The launch keeps `--restore-last-session`, which outranks the preferences, because without it Chrome drops
   the profile's session-only cookies; the removed sessions are what keeps the tabs from coming back, and restoring
   many tabs would hold the launch itself. Then the worker's own tab is opened first, every other page is closed, and
   so is any that arrives later (the context's `page` event), before the first navigation. Chrome gets its own clock,
   `timeouts.launch`, apart from the page clocks. A launch that fails, times out or is abandoned does not leave Chrome
   running: the process group that took the profile's lock since the launch began is killed only if this process
   started it (its parent is this process): a Chrome that took the profile some other way is never touched. A context
   that comes up late is closed. A page that will not close fails the attempt (a late one at the next check, before
   the first navigation and after the answer): the one-tab invariant is not claimed when it does not hold. A close is
   `ok` only when the browser process was identified and has exited.
2. **Open and send** through the generic Procedures ([page logic](#generic-procedures-ww2-ii-new-here)) bound to the
   ChatGPT map: `open` loads the site's home and `checkAuth` reads the page's state (up to `load` seconds; a visible
   composer is signed in; a challenge, the login page, the logged-out home held (the map's `signedOutHoldMs`) and the
   site's own error page are each their own failure; the error page is loaded once more first), `openChat` and
   `ensureMode` select **Chat** (a composer that names Work is refused: Work spends the Codex quota) and, when
   `temporaryChat`, **Temporary chat** by the page's own control. System never types into or solves a challenge.
   `observeModel` and `selectPower` read and set the Power level ([below](#one-page-logic-ww2-iv)), `insertInstructions`
   clears the composer and puts in the prompt built like the CLI prompt, with the inputs (and context) inlined as text,
   and each output slot asked for as a four-tilde fenced block labelled with its name (WW5c): at most 200 KiB.
   `attachText` adds the body of a two-part prompt, and `send` sends it. Nothing in the Runtime knows a selector: the
   UI map is the Procedures'.
3. **Wait** (`waitForAnswer`): the answer's finished marker and text unchanged for `stable` seconds. `answer` is how
   long NOTHING may move (no running marker, no new text, no new turn); each of those restarts it, so an answer that
   is still streaming or thinking is never cut, and only `backstop` (6 h) ends the wait regardless.
4. **Read** (`readAnswer`): the answer's rendered text, its code blocks with their labels and the links in it. There is
   no Markdown: the Procedures never press Copy.
5. **Drift:** what the Procedures report (a drifted element) goes to the attempt's log as counts and structure only.
6. **Fill** each slot from the rendered block that carries its name (two of one name are ambiguous and fail the
   attempt), else from a labelled fenced block in the rendered text (backtick or tilde fences by CommonMark: a longer
   fence, or the other character, holds shorter ones; the first block of a name wins). A missing or empty block fails
   the attempt; so does an answer with more than `maxOutsideChars` (account setting, default 200) characters outside
   its output blocks, whitespace ignored (WW5c: a fence closed early by its own content). What was found stays as
   unaccepted partial output. When no rendered block gives any output (the site showed the fences as paragraph text,
   WW5d), the fences in the rendered text are read by the same rules, and `outsideChars` counts that text; text that is
   escaped Markdown (a line of escaped tildes or backticks, or `\:`) never fills an output. Otherwise `outsideChars`
   counts the page text outside the label and code of the blocks that fill outputs.
7. **Record** a `conversation@1`: `prompt.md` and `response.md` as parts, `links.json` (the cited hrefs) as an
   attachment, asserted `provider: ChatGPT`, the page `url` (no `model`: the Procedures select none) and `context:
   [ui-map:<uiRevision>, temporary-chat]` (the latter when used). Its producer is the Worker (the attempt observed the
   exchange). It is returned as the extra output `conversation` (the controller records only a step's declared slots)
   and as partial output `conversation`, which the observation records for a succeeded attempt too (WW6c). Usage is
   unknown. The log is the stage notes.

On any failure the page's screenshot is kept as partial output `screenshot`, with `snapshot`: its URL (no query), the
viewport, the UI map's revision and hash and the DOM's structure, bounded to 20,000 characters: tags, attribute names,
`role`, `aria-label` and `data-testid` values, and every text node and other attribute value replaced by its length
(`[text:42]`); no cookie or storage is read.

#### Evidence (WW1)

Each attempt makes a small JSON record before Chrome launches ([evidence.ts](src/evidence.ts)) and rewrites it,
atomically, as each stage starts and ends: `launch`, `open`, `auth`, `mode`, `observe`, `power`, `insert`, `attach`
(only for a two-part prompt, below), `send`, `wait`, `read`, `close`, in the order they run, with elapsed times. It
also holds `promptSendAttempted` (true from the moment the send is tried, so a retry never assumes the prompt was not
sent), `promptSubmitted` (true only once the page shows a user turn for it), the launch timeout, the page counts
(initial, before the first navigation, and confirmed closed inherited and late, and late ones that would not close), the
viewport, Chrome's version, the UI map's revision and hash, the failed stage and the last completed one, and
`failedKind` (the driver error's kind). For a two-part prompt `attach` records the outcome (`text` or `attachment`)
and the chip count; `filled` records how each output was filled (`block`: the rendered code block labelled with its
name, verbatim; `rendered`: the answer's rendered text, WW5d; older records have `text`) and `outsideChars` the
characters outside the output blocks (WW5c). `stripped` lists, per output, each leaked control token removed from its
edges (the UI map's `answer.leakedTokens`, WW6b), when any was. `waitEnded` records how the wait for the answer ended
(`done`, `site error`, `timeout`) and `siteError` is true when the newest answer held the site's own error, "This
response couldn’t load" (WW6a): that attempt fails at once with the reason "site error: the answer did not load
(retryable)", the screenshot and the structure-only snapshot kept, and is never resent. The record is partial output
`evidence` of every attempt, succeeded or not (WW6c: the observation records it, so `system work show` lists it and
replay keeps it; no Workflow step declares it), and the last line of the log of every attempt.

#### A prompt in two parts (WW1g)

`webPrompt` returns the header (role line, step, instructions, the output-format request, and a line naming the
attached inputs), which the `insert` stage puts in the composer and reads back exactly, and the body (the inputs and
context, fenced and named), which the `attach` stage pastes after it as its own paste. The site decides what a long
paste is: it may keep it as composer text or turn it into an attachment chip. The Procedures accept either (the
composer holds header and body, or header and exactly one new chip named by the body's start, with nothing still being
added) and anything else fails before the send in the stage `attach`, with the screenshot and structure-only DOM
above. Inputs under the map's `attachMinChars` stay in the one part. `timeouts.attach` (seconds) overrides the map's
`attachWaitMs` for the wait. A chip left in the composer by a failed attempt is not removed (the browser closes with
the attempt). The `mode` stage waits for the Chat/Work switch (bounded by `timeouts.mode`, else the map's
`settings.modeReadyMs`, 60 s) and fails closed rather than assuming a mode.

#### Cancel, close and a changed site

Cancel and `attemptTimeoutMinutes` close the browser (`context.close()`, a clean exit), as they stop a CLI; the record
names that `close` stage, which is `ok` only once the browser process (the one in Chrome's `SingletonLock`) has
exited. One that outlives `close()` for a few seconds is killed and the stage fails, saying so. A UI change is a
change to the map (`packages/runtime-web/ui/chatgpt.ui.yaml`), not to this Runtime. After a lost attempt the
Account's slot is held while the process in Chrome's `SingletonLock` lives.

#### One page logic (WW2-iv)

The generic Procedures are the only page logic. The evidence schema is `chatgpt-web-evidence@1` and `state.json`'s is
`chatgpt-web-account@1`. What the Procedures do:

- A `send` the page never shows is `unknown`: the attempt fails as "send outcome unknown: not resent" and nothing is
  sent again. A site error keeps "site error: the answer did not load (retryable)".
- No model is selected (the `conversation@1` has none). The `observe` stage, after `mode` and before `insert`, only
  reads the model and Power the page shows, and the evidence records them as `model` and `powerBefore` (WW8a; a
  string, or null when unreadable or the map binds no such control; never a failure). It opens the model menu, reads,
  and closes it with Escape, verified closed (a menu already open is read as it is and closed too); it never clicks a
  model or moves the slider.
- The Power level comes from the step's tier (WW8b). The `power` stage, after `observe` and before `insert`, opens the
  menu, moves the slider with the arrow keys until the status shows the target, reads it back, and closes the menu,
  verified closed. The levels are read from the live menu, never named: `tier.economy` is the first, `tier.standard`
  the middle one (`ceil(total / 2)`), `tier.frontier` the last; a step that asks no tier gets the middle one. A level
  that cannot be reached or read back (a slider that does not move, a menu that does not close, a page that has lost
  the control) fails the attempt in the `power` stage before anything is typed, so `promptSendAttempted` is false. The
  evidence records `powerTarget`, `powerLevels` (the total) and `power` (the level the status shows after the
  selection). The stage runs when the map binds a Power control or the step asks a tier; a tier asked of a map that
  binds none fails in it. An Account offers the three tier capabilities when the map binds the control (the
  `model.open`, `model.close`, `model.power` and `model.power-status` entries), and a step that asks a tier
  (`workflows/research.yaml` asks `tier.standard`) routes to it. `packages/runtime-web/bin/web-canary --report` counts
  the distinct values per Account.

`chatgpt-{a,b,c}.test.ts` run the attempt tests once, on the Procedures.

### Login

`system workers login web/chatgpt/<name> [--cookies <file> | --remote]` (operator-only operations `workers.login`,
`workers.loginRemote` and `workers.loginWait`): `--cookies` imports a JSON (browser-extension export) or Netscape
cookie file, keeping only the cookies of the UI map's `site.cookieDomains` (chatgpt.com and openai.com) and giving a
session cookie a 30-day lifetime, and deletes nothing; the file is read once by the CLI. With neither flag, a visible
window opens on the Host's `DISPLAY` and waits up to `timeouts.login` (30 minutes) for a sign-in. Each uses the same
headed browser as an attempt, so a check cleared in one stays valid for attempts that share the profile. The
signed-in state is then checked and reported; no cookie value is printed.

`--remote` ([remote-login.ts](src/remote-login.ts)) is for a Host with no display and for a Cloudflare challenge that
only a human can pass. It is a port of System 1's remote login (the file's header names the source and its commit). It
opens the profile headed on a private Xvfb (over the engine's pipe: no CDP port) with a VNC server on that Xvfb
(`x0vncserver` or `x11vnc`, first found on `PATH`; without one it fails at once, naming both) reachable only through
an owner-only unix socket, and serves noVNC (`@novnc/novnc` 1.7.0, MPL-2.0, served unmodified; `ws` 8.22.0 bridges its
WebSocket to the socket) on `127.0.0.1` on a random port under a random 32-byte token (404 without it, and for a Host
header other than loopback). The page shows the whole Xvfb screen, scaled to the window (`scaleViewport`), with real X
input, **Save** and **Cancel** (a POST only from the page's own origin). `x11vnc` is run per connection with `-inetd`
behind a socket the Host listens on, because 0.9.16 has no unix-socket-only mode and would open TCP port 5900. The CLI
prints the `ssh -L <port>:127.0.0.1:<port> <user>@<host>` line and the URL; the runbook has the steps. Save closes the
browser cleanly (so `cf_clearance` and the session stay in the profile), checks the signed-in state (the driver's
`checkAuth`) and reports it; Cancel, Ctrl-C or the session's life (`timeouts.remote`, 60 minutes) end the session
without a check. Everything it started (Xvfb, VNC server, browser, server) is stopped. Nothing solves or clicks a
challenge.

### Account health (WW6d)

Each Account has a circuit breaker ([health.ts](src/health.ts)): a durable state, `state.json` in the Account's profile
directory (owner-only, written atomically, kept across a Host restart): `ready | cooling | needs-sign-in |
challenged`, with the reason, `since`, `cooldownUntil`, the last success and the last notice. An attempt's outcome
moves it by the kind of the driver's error (`ProviderError.kind`, never its words), `classify` in health.ts:

- **Quarantine at once:** `reauth_required` (a sign-in wall, the login page) is `needs-sign-in`; `challenge`
  (Cloudflare, CAPTCHA) is `challenged`. A success of another attempt does not clear a quarantine.
- **Cooldown:** `overloaded` (the site's own error answer or error page) or `quota_exhausted` (a suspected rate limit)
  is `cooling` for the first of `cooldownSeconds` (account setting, default `[120, 300]`: 2 minutes, then 5 after a
  consecutive one; the last repeats), and ends by itself at `cooldownUntil`. A success clears it and the count.
- **Never the Account's:** a failure before the browser began the `open` stage, a launch failure, and any failure
  whose kind says nothing about the Account (a bare timeout, `ui_drift`, a missing output block) leave the state
  alone; a bare timeout is never read as a rate limit. Cancels and the time limit leave it alone too. Since no timeout
  counts, the Host's load is not read: a `reauth_required` is the Account's whatever the load
  ([tests/health.test.ts](tests/health.test.ts)).

A failed attempt also carries `failure` fields (`failureOf` in [chatgpt.ts](src/chatgpt.ts)), so routing treats it as
it does a CLI Runtime's: `quota_exhausted` is `quota`, `reauth_required` and `challenge` are `signed-out` (the code is
the `cause`), a text the site did not take is `attach`; any other kind says nothing.

While not `ready` the Account's Worker offers no capability, so routing skips it as any unavailable Worker, and the
Work controller and the slots are untouched; it stays registered for a Work that names it. `system workers` shows it
`unavailable` with the state and the action, for example "needs sign-in since 05:10: run `system workers login
web/chatgpt/second --remote`, then `system workers recheck web/chatgpt/second`" (the time is the Host's local time). A
state change is noticed once: a line in the Host log and `lastNotice` in the state; the same state seen again, or a
longer cooldown in `cooling`, gives none. There is no automatic retry: a prompt is never resent.

**Recheck** (`system workers recheck <ref>`, operator-only `workers.recheck`, [recheck.ts](src/recheck.ts)) opens the
profile headed on its own Xvfb and runs the driver's `open`: `checkAuth`, the Chat mode and, with `temporaryChat`, the
temporary chat, without typing or sending. The Account moves to `ready` only when they pass; it is the only way out of
`needs-sign-in` and `challenged` (also from a cooldown, early). What it finds on the page moves the state as an
attempt's failure does; a Chrome that cannot start or a held profile changes nothing. A successful `login --remote`
does the recheck itself, and reports "signed in, but ..." when it fails.

### Observable outcomes and failures

What an Account or an attempt reports, with the reason text the code gives (`<ref>` is the Account's ref):

- **Not registered** (shown by `system workers` as the Account's reason; `login` and `recheck` repeat it): the entry
  names no `site`, or its ref is not `web/<site>/<name>` for that site; the UI map did not load ("the UI map did not
  load: ..."); an unknown site; `maxConcurrentAttempts` other than 1; no Xvfb on `PATH` (`XVFB_MISSING`); a
  `chromePath` that does not exist; a `timeouts` entry, `maxOutsideChars`, `cooldownSeconds` or `url` that
  is not valid.
- **Registered, not `ready`:** the state and the action ([Account health](#account-health-ww6d)).
- **Failed attempt**, as `<ref>: <reason>` unless noted:
  - the stage timed out: "the `<stage>` stage timed out after N s" (kind `timeout`; the stage is the one that ran);
  - `auth`: "chatgpt-web: signed out" (with "; sign in again (system workers login)"), the challenge text, "the
    site's own error page shows in place of the app", or "the page showed neither the composer nor a sign-in page in
    time";
  - `mode`: "a forbidden mode holds (...)", "the mode switch never showed: the mode is unverified" or "the mode could
    not be read as the required one"; "a temporary chat is required: ..." when it cannot be entered;
  - a `power` stage that cannot reach or read back the level (before anything is typed); an `attach` stage that sees
    neither the text nor one named chip;
  - a profile held by another Chrome ("the profile ... is held by a running Chrome (pid N); not launching on it"); a
    page that will not close ("N other page(s) could not be closed; the one-tab invariant does not hold", or "late");
    a prompt over 200 KiB ("the prompt is N bytes; a chat takes at most 204800");
  - "send outcome unknown: not resent"; "site error: the answer did not load (retryable)";
  - "wrote no output block for ..." (a missing one), "wrote an empty output block: output ... is empty", "N rendered
    blocks are labelled ... (ambiguous)", and "the answer continues outside its output blocks (N characters): an
    output may be cut short" (more than `maxOutsideChars`);
  - "attempt exceeded its time limit of N minutes" (`attemptTimeoutMinutes`, no `<ref>` prefix) and "cancelled; the
    browser was closed".
- **Partial outputs** of every attempt: `evidence`, `conversation`, and on failure `screenshot` with `snapshot`.
- A browser launch under `SYSTEM_NO_BROWSER=1` is refused.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | The Cordis row: `apply`, `name`, `inject`, `Config`; registers the Accounts of `config.accounts` as Workers |
| [`src/chatgpt.ts`](src/chatgpt.ts) | The attempt: launch, `webPrompt`, the Procedures, labelled blocks, `conversation@1`, `failureOf`; the Account as a `WorkerPort` |
| [`src/chatgpt-login.ts`](src/chatgpt-login.ts) | Sign-in: cookie import, manual window |
| [`src/remote-login.ts`](src/remote-login.ts) | `--remote` login: Xvfb, VNC and noVNC behind a token |
| [`src/recheck.ts`](src/recheck.ts) | `workers.recheck`: the pre-send checks without sending |
| [`src/health.ts`](src/health.ts) | The per-Account circuit breaker and its `state.json` |
| [`src/evidence.ts`](src/evidence.ts) | The per-attempt evidence record |
| [`src/chrome.ts`](src/chrome.ts) | Which Chrome to launch; installs the pinned Chrome for Testing |
| [`src/display.ts`](src/display.ts) | The private Xvfb of an attempt; VNC server lookup |
| [`src/driver/`](src/driver/README.md) | The page logic: `driver.ts`, `procedures.ts`, `ui-ops/`, `core/`; `index.ts` exports only what the Runtime imports |
| [`src/driver/ui-ops/`](src/driver/ui-ops/README.md), [`src/driver/core/`](src/driver/core/README.md) | The UI engine and its helpers; the ported errors, canonical content address and `sleep` |
| [`ui/`](ui/README.md) | `chatgpt.ui.yaml` (the UI map), `ui-map.v1.json` (its schema), `fake-other.ui.yaml` (the hostile Site's map) |
| [`bin/web-canary`](bin/README.md) | The canary run every six hours by the systemd units of [@system/bundle](../bundle/README.md); `--report` counts Power values per Account |

[src/README.md](src/README.md) has one line per source file.

### The page logic (`src/driver`, `ui/`)

System 1's ChatGPT web driver, its UI map and its UI engine, ported whole into this package as `src/driver/`
(operator's decision, 2026-11-07: System 1 already works against chatgpt.com, so its logic is ported, not written
again; PROP-0005 ([retired](../../docs/governance/retired.md)) item 7). The Runtime runs an attempt through the
generic [Procedures](#generic-procedures-ww2-ii-new-here) bound to the UI map (`ui/`), and builds a `ChatGptWebDriver`
for what login, remote login and recheck still ask of it: `checkAuth`, `open`, `diagnostics` and the map. The driver
starts no browser (the Runtime does, with [chrome.ts](src/chrome.ts)) and holds no account, ledger or decision store;
one attempt owns its Chrome profile, so there is no shared page or session. A Site's text and clocks are in its UI
map and the control flow is fixed TypeScript with no Site name in it.

Source: System 1, `tsuuanmi/system`, commit `f199a277b2634f8995a499601cbf03616aa639f7`. Every ported file starts with a
line naming its source path and that commit; the code and comments are System 1's.

| Here | System 1 |
|---|---|
| `src/driver/driver.ts` | `packages/plugins/provider-chatgpt-web/src/driver.ts` |
| `ui/chatgpt.ui.yaml` | `packages/plugins/provider-chatgpt-web/ui/chatgpt-web.ui.yaml` |
| `src/driver/ui-ops/*.ts` (map, locate, engine, outline, network, answers, site) | `packages/ui-ops/src/*.ts` |
| `ui/ui-map.v1.json` | `schemas/ui-map.v1.json` |
| `src/driver/core/` (`errors`, `canonical`, `util`) | the parts of `packages/provider-core/src` and `packages/libs/src` that the above import |
| `tests/engine.test.ts` | `packages/ui-ops/tests/*.spec.ts` |
| `tests/fake-chatgpt.ts` | `packages/plugins/provider-chatgpt-web/fixtures/fake-chatgpt.ts` |

What the driver still does for the Runtime: the sign-in states (`checkAuth`: composer, login page, the logged-out home
held (`signedOutHoldMs`), a challenge, the site's own error page), Chat mode and the refusal of a Work composer,
Temporary chat by the page's own control (`open`), and the page's structure as diagnostics. The rest of System 1's
driver is deleted (code nothing reads): `ask` and model and Power selection were the legacy turn's; Deep research
reads, the conversation snapshot and deletion, credential sign-in, the account identity, the feature probe, the idle
check and the model-proposed self-heal were never used by the Runtime. `src/driver/index.ts` exports only what
`@system/runtime-web` imports.

#### Differences from System 1

Every behavioural difference, and why. Nothing else in the ported files changed but the header line.

- **Not ported:** the Cordis plugin glue (`plugin.ts`, `index.ts`), the scheduler, ledger, gateway, accounts and
  vault, System 1's `Browser`, `Display`, registry and portable state (System has its own Host, slots,
  [chrome.ts](src/chrome.ts) and [display.ts](src/display.ts)), `reconcile.ts` and `start.ts` of provider-core, the
  `ui-outline` schema, and System 1's driver specs (`tests/driver.test.ts` is new and covers what the login and the
  recheck rely on). Imports of `@tsuuanmi/system-libs`, `-provider-core` and `-ui-ops` are relative paths.
- **Nothing is reported to the attempt's log by the driver.** It sets no `onDrift` and has no heal. The local
  `overlay` is not passed (System has no overlay file). `onStage` reports `open` and `auth` only.
- **UI-map validation without the schema registry.** `loadUiMap` compiles only `ui/ui-map.v1.json` with `ajv` 8.20.0
  and `validateFormats: false`: **`uiRevision` is not checked to be a date**. The schema's one `$ref` to System 1's
  `common.v1.json` (the `capability` pattern of a rule's `feature`) is inlined. A map that fails throws an `Error`
  whose message starts `ui-map@1.0:` and names the first schema error only (`(and N more)` after it), not a
  `SchemaError`. `yaml` is 2.9.1.
- **A map is code (WW6f).** A shipped map file is read and validated once, when this package loads in a process, and
  kept for that process's life: an attempt never reads it again, so a Host never pairs its code with another
  version's map. `shippedMapProblem()` is the one-line reason a map did not load, if it did not: the row reports its
  accounts unavailable with it. The Host's code version hashes `ui/*.yaml` and `ui/*.json`, so changing a map
  restarts the Host as changing code does.
- **`erasableSyntaxOnly`.** This repository's TypeScript runs without transforms, so the parameter properties of
  `UiEngine` and `ProviderError` are plain fields assigned in the constructor. Same behaviour.
- **Content addresses.** `contentId` is System 1's `libs/src/canonical.ts`, copied; the map's `hash` is the same value
  as there. (`@system/artifacts` has its own copy of that file, which this package does not depend on.)
- **Fixture without `otpauth`.** `tests/fake-chatgpt.ts` checks a TOTP code with an inline RFC 6238 function instead
  of the `otpauth` package. It lives in `tests/`, not `fixtures/`, so the root `tsconfig` checks it, and
  `tests/serve-fake-chatgpt.ts` (new) serves it from its own process for tests that block their event loop.
- **The answer's fences are the Procedures' (WW5).** System 1's copy path (fences by CommonMark's rule, rendered code
  blocks as `{ label, code }` data, the rendered text as data, tilde fences) was in `ask` and its Markdown readers, and
  went with it; the Procedures' `readAnswer` returns the rendered blocks and text, and the Runtime reads the fences
  (`parseBlocks`, `unblocked`, `outsideChars` in `src/chatgpt.ts`). The live site's code widget, a `[data-code-block]`
  with a header bar and the text in `[data-code-block-source] code`, is the first `answer.code` candidate of the map.
- **Leaked control tokens (WW6b, `ui-map@1.7`).** The map's `answer.leakedTokens` lists literal strings ChatGPT
  sometimes leaks into its visible text (ChatGPT: `["<escape>"]`; default none). The Runtime removes a listed token
  only where it sits at the very start or end of an output, repeatedly, never inside the content, and records it in
  the evidence as `stripped: { <output>: [token, ...] }`, one entry per removal.
- **Long prompts are pasted (WW1c).** The map's `composer.insert` is `do: pasteText`: the UI engine dispatches one
  `ClipboardEvent` `paste` holding the text as `text/plain` into the composer, which the editor takes as one
  insertion (typing a long prompt took minutes); an editor that leaves the event unprevented gets the text typed
  instead. The read-back check is unchanged. The insert is its own stage, `insert`, apart from `mode`.
- **A prompt in two parts: "attach text" (WW1g).** The generic Procedure is `UiEngine.attachText` with the action
  `composer.attach` (`do: attachText`: the same paste, no read-back); what is the Site's is in the map (`ui-map@1.6`):
  the elements `composer.attachment` (a button in `[data-composer-attachments]` whose aria-label is the start of the
  text, whitespace collapsed, and an ellipsis) and `composer.attachment-adding` ("Adding pasted text…"), and the
  settings `attachMinChars` (4000: inputs below it stay one part, used by the Runtime's `webPrompt`), `attachWaitMs`
  (120 s) and `attachLabelChars` (24). At the deadline anything but the accepted outcomes is `ui_drift` ("an attachment
  is still being added", or "neither the text nor one named attachment"), in the stage `attach`, before the pre-send
  checks and the send, with counts only and the size of the input with what to change. Tests on the fake page: a paste
  over N characters becomes a chip after an adding state, or stays text; a wrong label and a chip still adding fail
  before the send (the Procedures' conformance suite and the Runtime's attempt tests drive Chrome, so they belong to
  `test:web`).
- **The Chat/Work switch is awaited, never assumed (WW1).** `open` (and the Procedures' `ensureMode`) waits for the
  switch, bounded by the map's `settings.modeReadyMs` (`ui-map@1.5`; 60 s since 1.8) and requires the mode it shows to
  hold for `settings.modeSettleMs`, sampled every poll (a change, even one that comes back, starts the hold again; a
  mode that cannot be read does not count). The mode is read again right before the send, after the insert. At the
  deadline `open` says what the page is: `challenge`, `signed out` (positive evidence only) or `mode unknown`;
  `ensureMode` is `unknown` ("the mode switch never showed" or "the mode could not be read as the required one").
  `diagnostics(page)` is the structure-only snapshot described above. The Procedures' wait also polls the map's state
  `answer.site-error` (element `answer.error`, inside the newest answer only): when the site shows its own error there
  (WW6a; it can replace the streaming or follow it) the wait stops at once with a `ProviderError` (`overloaded`,
  `siteError`). Nothing is resent or regenerated; a retry is System's `work retry`. `open` is `reach` (load, sign-in)
  then `enterMode`.
- **Tests:** vitest became `node:test` and `node:assert/strict` (`toMatchObject` is `assert.partialDeepStrictEqual`);
  the assertions are the same.

#### Generic Procedures (WW2-ii, new here)

[`src/driver/procedures.ts`](src/driver/procedures.ts): `checkAuth`, `openChat`, `ensureMode`, `observeModel` (WW8a: the
model and Power shown, read only, bound by the map's `model.open`/`model.close` actions and
`model.power-status`/`model.selected` elements; null for a Site without them), `selectPower` (WW8b: the Power level of
a tier by position, read from the status "<level>, <n> of <total>." and moved by arrow keys, verified, with the menu
closed and verified closed; `bindsPower(map)` says whether the map binds the control, and a tier asked of a Site that
does not is `failed`), `insertInstructions`, `attachText`, `send`, `waitForAnswer` and `readAnswer` as fixed
TypeScript control flow over the UI engine, with no Site name in it. Each returns `{ status: 'ok' | 'failed' |
'unknown', reason?, evidence }` (counts and names, never prompt or page text) and throws only for the caller's abort.

- **The map binds, the code decides** (`ui-map@1.7`; 1.6 maps still load). `site` (origin, conversation URL pattern,
  `temporaryChat.action` or none), `modes` (`switch` element, `required` state, `forbidden` states, `select` action;
  none for a Site without modes), `answer` (`turn`, `userTurn`, `container: self|parent`, `prefix`, `running`, `done`,
  `error` state, `code`, `codeLabel`, `leakedTokens`) and `settings` for the holds that were constants
  (`signedOutHoldMs`, `sendAckMs`, `answerPollMs`, `answerStableMs`, `answerTimeoutMs`). By convention the states
  `auth.signed-in` (required), `auth.signed-out`, `auth.login-page`, `auth.challenge`, `site.error-page` and the
  actions `composer.clear`, `composer.insert`, `composer.send` (and `composer.attach`) keep their names, checked by
  `bindingProblems` and not schema fields. One condition, `countAtLeast` (a done marker under every answer), and
  `attr` takes `matches`, a pattern over the attribute's value (ChatGPT's Work composer is the forbidden state
  `mode.work-composer`). `attach` (`chip`, `adding`, `label: aria-label|text`) binds the attachment chip a Site makes
  of a long paste; absent, the elements `composer.attachment` and `composer.attachment-adding` and the chip's
  `aria-label`.
- **Validated before a browser opens.** `loadUiMap` refuses a dangling binding (an unknown state, element or action, a
  bad regular expression); `bindingProblems(map)` lists what a map lacks for the Procedures, and the `Procedures`
  constructor throws on any.
- **Mode.** `ensureMode` verifies the required mode by its own state, held for `modeSettleMs`; a forbidden mode is left
  by `modes.select` once, else `failed`; a switch that never shows is `unknown`, never assumed. `send` checks the mode
  again and refuses (`rejected`) before the click.
- **Send.** `accepted` (a new user turn shows), `rejected` (nothing was sent), `unknown` (it may have been; nothing
  shows it). Nothing here sends again after `unknown`.
- **Answer.** Scope is the turn after the pre-send baseline (`send` returns it). Each poll, in this order: the Site's
  error inside the answer (`failed`, `retryable`, never an answer), a challenge or error page, running, the done
  marker (when the map has one), the text held for `answerStableMs`. `answerTimeoutMs` (the account's `answer`, 30 min)
  is how long nothing may move: a running marker, a change of the text or a new turn restarts it, and
  `answerBackstopMs` (the account's `backstop`, 6 h) is the wide limit of the whole wait; either is `unknown`.
  `readAnswer` returns the text, the code blocks as `{ label, code }` (label element paired by order; a count that does
  not pair gives every block the label `''`, so none fills an output by name, and the evidence counts the labels) and
  the outside links. Leaked tokens stay the Runtime's.
- **Conformance.** [tests/conformance.ts](tests/conformance.ts) is the contract as a suite that runs on any map and
  fake page; [tests/conformance.test.ts](tests/conformance.test.ts) runs it on the hostile Site
  ([tests/fake-other.ts](tests/fake-other.ts), [ui/fake-other.ui.yaml](ui/fake-other.ui.yaml)) and on ChatGPT's map
  and fake page. Every action of the hostile Site is one engine action and every difference an element, a state or an
  answer field in its map; no ordered `steps` list was needed (the inspection behind it is the retired RES-0009, in
  the [ledger](../../docs/governance/retired.md)).
- **Outside the binding model today:** the code label *before* a `pre` (one label element per block, paired by order;
  only the live widget's header bar is bound), and the reload-once on the site's error page (the attempt does it
  around `checkAuth`).

#### Used by the Runtime, not in System 1

- `chatGptDriver(web)` builds the driver on one account's clocks: `readyMs` is `timeouts.load`, `modeReadyMs` is
  `timeouts.mode`. The Procedures' clocks are the map's `settings`, set from the account by `procedureMap`.
- **The site's text is the map's (`ui-map@1.8`).** The driver reads from the map `site.conversationUrl`,
  `conversationPath` (with `{id}`), `cookieDomains` (the cookie import) and `powerReading` (the Power status), and
  `answer.prefix` ("ChatGPT said:"). Its clocks are `settings` too: `readyMs`, `loadBackstopMs`, `resolveMs`,
  `verifyMs`, `clickMs`, all generous. A wait that sees progress (a page still loading, an answer running) is not cut
  while it continues: `UiEngine.waitFor` takes a `progress` probe and a backstop. No code reads the English text of
  Playwright's errors: a detached frame is told by its state (`isDetached()`), a timeout by the error class.
- `conversation: 'temporary'` is the Runtime's default (`temporaryChat: true`).

### Tests

This package's tests drive a real headed Chrome, so they are outside `corepack pnpm test` and `smoke`:
`corepack pnpm test:web` runs them (the `web` check of `.system/checks.yaml`). The files that need no browser are
named `<name>.unit.test.ts` and run in `test`; [tests/README.md](tests/README.md) describes the rest. The driver tests
need a headed Chrome on a private Xvfb like the Runtime's ([test support](../testing/support/README.md)). Smoke tests
through a real Host: [chatgpt-web.test.ts](../testing/smoke/chatgpt-web.test.ts) (the row on) and
[web-worker-off.test.ts](../testing/smoke/web-worker-off.test.ts) (the row off, the main path on the fake Runtimes).
The real-site test is `SYSTEM_REAL_WEB=1 node --test packages/testing/smoke/real-web.test.ts`.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

The decisions and runbooks behind this row:

- [ADR-0018](../../docs/decisions/ADR-0018-runtimes-plug-into-the-worker-registry.md) — Runtimes plug into the Worker
  registry; each row owns its Accounts.
- [Accounts and workers](../../docs/operations/accounts-and-workers.md) — enabling the web Account, sign-in and the
  remote login runbook, recovery from quarantine, moving Accounts to `runtime-cli` and `runtime-web`.
- [Retired documents ledger](../../docs/governance/retired.md) — PROP-0005 (the ChatGPT Website Worker) and RES-0009
  (the web driver inspection).
- [@system/runtime-cli](../runtime-cli/README.md) — the CLI Runtimes, which work with this row off.
- [packages/testing/support](../testing/support/README.md) — shared test stand-ins.

-----

<a id="model-experience"></a>
## Model Experience

Direct consumer: the `web` Runtime puts one prompt, built by `webPrompt` ([chatgpt.ts](src/chatgpt.ts)), in front of a
ChatGPT model through the website, in Chat mode and a Temporary chat when `temporaryChat` is set. The model has no
tools or MCP instructions; the prompt is the whole input: a header (role line, step, instructions, the output-format
request) and a body (the inputs and context, fenced and named), pasted separately and perhaps turned into an
attachment chip when the inputs are at least the map's `attachMinChars` ([two parts](#a-prompt-in-two-parts-ww1g)).
Usage is unknown: the website reports none.

-----

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- **Outside OpenAI's Terms of Use** — the `web` Runtime is outside OpenAI's Terms of Use for its web product; the
  operator accepted that risk for the web Accounts and for regular unattended use, scheduled canaries included
  (2026-11-06, extended 2026-11-07; PROP-0005, retired).
- **Out of scope** — other websites, automating sign-in, getting round a bot check (the human clears one), a headless
  mode, file upload, the ChatGPT API.
- **Chrome version** — it needs a Chrome new enough for chatgpt.com: the pinned build is installed under
  `$DSH_HOME/system/browsers` when no recent one exists.
- **No automatic retry** — a prompt is never resent; a retry is System's `work retry`, and a quarantined Account
  leaves it only through `system workers recheck`.
- **Outside the binding model** — see [Generic Procedures](#generic-procedures-ww2-ii-new-here).
- **One attempt per Account** — Chrome locks the profile, so an Account runs one attempt at a time.
