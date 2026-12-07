---
description: "The optional runtime-web row: Website Workers on any Site that has a UI map (ChatGPT shipped), one Chrome per Account and a tab per attempt; read it to enable, sign in, recover or change the web Runtime, and for its error codes."
kind: "package-reference"
---

# @system/runtime-web

## Summary

`runtime-web` is the `runtime-web` Cordis row: the `web` Runtime, where an Account is the operator's own signed-in
session on a website, driven as a Worker through a genuine headed Chrome on a private display nobody sees
(PROP-0005 ([retired](../../docs/governance/retired.md)),
[ADR-0026](../../docs/decisions/ADR-0026-website-workers-are-a-ui-map-and-a-tab.md)). It is its own package and an
**optional, off** row (config-first optionality): System's core and the CLI Runtimes of
[@system/runtime-cli](../runtime-cli/README.md) do not depend on it and work when it is off. It injects
`capabilities`, `artifacts` and `subprocess` (DSH), provides no service and reads no other Runtime's service or config
([ADR-0018](../../docs/decisions/ADR-0018-runtimes-plug-into-the-worker-registry.md) decision 3). Its browser
dependencies (`patchright-core`, `@novnc/novnc`, `ws`, `ajv`, `yaml`) are this package's alone.

No Site is named in the code. A **Site** is a UI map file: [ui/chatgpt.ui.yaml](ui/chatgpt.ui.yaml) ships, and the row's
`sites` lists more. The code runs fixed control flow (the Procedures of [src/driver](src/driver/README.md)) over the
map. The package does not run the CLI Workers, solve a challenge or choose a Worker (routing is the Work controller's);
the Chrome profile is the Account's credential.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

The operator turns the row on in a profile patch and lists the Accounts in its `config.accounts` ([how to enable
it](../../docs/operations/accounts-and-workers.md#the-web-account)). Then `system workers` shows each Account, and
`system workers login` and `system workers recheck` reach its Worker by ref.

### Composition

The row in [packages/bundle/cordis.patch.yml](../bundle/cordis.patch.yml) is off (`disabled: true`). Turned on:

```yaml
# $DSH_HOME/profiles/system/cordis.patch.yml
- id: runtime-web
  disabled: false
  config:
    maxConcurrentAttempts: 1                  # attempts at once on each Account (a tab each); default 1
    sites: [web/sites/example.ui.yaml]        # more Sites: a UI map file each, named <site>.ui.yaml
    accounts:
      - ref: web/chatgpt/1              # web/<site>/<name>
        site: chatgpt
        capabilities: [research]
        maxConcurrentAttempts: 3              # this Account only
        models: { economy: '<menu name>', standard: '<menu name>', frontier: '<menu name>' }   # as the Site's menu shows them
        temporaryChat: true
        timeouts: { load: 120, answer: 1800 }
```

- **Injects:** `capabilities`, `artifacts`, `subprocess`. It provides no service.
- **Sites:** the shipped maps, then the files in `sites` (a path relative to `$DSH_HOME/system`, or absolute). A listed
  file with a shipped Site's id replaces it, so the operator can follow a changed Site without a release. A map is read
  and validated once per process and kept, so a Host never pairs its code with a map that changed under it; the Host's
  code version hashes `ui/`, so a changed shipped map restarts the Host.
- **Accounts** are this row's own `config.accounts`. At start the row checks each one and registers its Worker in the
  Worker registry; `system workers` shows a refused Account with its reason. `register` in [src/index.ts](src/index.ts)
  is the full list of refusals: a ref that does not read `web/<site>/<name>` for its `site`, an unknown Site, a map that
  did not load (this refuses only that Site's Accounts), a `url` that is not https (loopback excepted), a tier that is
  not `economy`, `standard` or `frontier` in `models`, a `maxConcurrentAttempts` that is not a whole number of 1 or
  more, a `timeouts` key that is not a clock, a bad clock, `cooldownSeconds`, `driftFailures` or `keepChromeSeconds`, a `profileDir` another Account
  already has, no Xvfb on `PATH`, and a `chromePath` that does not exist. Every field, unit and default is on `Config`
  there.
- **Capabilities** of an Account: `site.<id>` (a Workflow step that lists `site.gemini` runs on an Account of that
  Site: this is how a step chooses the Site), the Site's `site.abilities` (ChatGPT and Gemini: `web.search`),
  the ones its entry lists and the tiers: `tier.economy`, `tier.standard` and `tier.frontier` when the map binds a
  Power control, else the tiers its `models` names ([Models and effort](#models-and-effort)).
- **Row off:** there are no web Accounts, `system workers login` says the ref is not registered, and none of this
  package is loaded. A profile that patches the old rows `web-worker` or `agents` is refused at start ([how to
  move](../../docs/operations/accounts-and-workers.md#moving-the-accounts-to-runtime-cli-and-runtime-web)).

The Chrome is `chromePath`, else `CHROME_PATH`, else a system Chrome found by name on `PATH` that is no older than the
engine's Chromium, else the managed Chrome: Google's own package of the version pinned in
[chrome.lock.json](chrome.lock.json), fetched, held to the lock's sha256 and unpacked with `dpkg-deb` under
`$DSH_HOME/system/browsers` on first use, never installed ([chrome.ts](src/chrome.ts)). It is Google's Chrome and not
Chrome for Testing because a Site sees the difference. The lock has a package for `linux-x64` only: elsewhere, or
with no `dpkg-deb`, install Chrome and name it. The Account's state is in
`$DSH_HOME/system/web/<site>/<name>`; a `profileDir` replaces that directory.

### Invisible, never headless

Every browser is a headed Chrome on a private Xvfb that the session owns ([display.ts](src/display.ts)), whatever
`DISPLAY` the Host has. The window is never shown: attempts and rechecks run on it. Chrome is started as an X client
(`--ozone-platform=x11`), so on a Wayland desktop it does not open on the compositor either. Only a manual sign-in
shows a window, on the operator's `DISPLAY` or in the remote viewer. Without Xvfb on `PATH` the Account is refused.

### Models and effort

A step's tier selects the Power level by position in the live menu: `tier.economy` the first, `tier.standard` the
middle one, `tier.frontier` the last; a step that asks no tier gets the middle one. The Account's `models` names the
model to select for each tier, by the name the Site's menu shows (the Procedure `selectModel`; case is ignored). A tier
without a name keeps the model the Site has selected. A name the menu does not offer fails before anything is typed,
as `invalid_request`, listing the names offered. A Power level that cannot be reached or read back fails the same way
before anything is typed.

A Site whose map binds no Power control has no levels: there the model is the level. An Account on it offers only the
tiers its `models` names, and a step's tier selects that model and nothing else.

### Concurrency: one Chrome, a tab per attempt

Chrome locks a profile, so an Account has one Chrome and each attempt is a tab of it ([session.ts](src/session.ts)).
The profile is held while its `SingletonLock` names a process that has it open. A lock is stale only when it names this
host and either no process has its pid, or that process's command line (`/proc/<pid>/cmdline`) can be read and names another
`--user-data-dir=` (readable, with a readable working directory `/proc/<pid>/cwd` when relative, compared by device and inode), or has no `--user-data-dir=` and its executable (`/proc/<pid>/exe`) is not this Account's Chrome; a stale lock (a reboot, a crash) is removed when the launch prepares the
profile. Everything else is held and nothing is deleted: a lock of another host (the refusal names that host and the lock file, so a
person can remove it; `worker.ts` surfaces the same reason while `gone` stays false), a live process whose command line, working directory, or directory stat cannot be read, and a live process on this Account's Chrome without `--user-data-dir=`.

- `maxConcurrentAttempts` (the row's value, an Account's own value over it, default 1) attempts run at once on an
  Account; the Host's slots enforce it.
- When the row is unloaded (the Host stops, or the row is reloaded) the Host does not cancel running attempts, so the row
  ends each Account's session itself: Chrome and the display are closed (killed, if Chrome will not exit) within the
  `close` clock, open tabs fail with `browser_failed`, and the next load of the row gets a new session, whose Chrome
  starts once the old one has ended. Sign-ins close their Chrome the same way.
- A Chrome that is up and opens no tab within the `launch` clock is ended, and the tab is opened once in a new one.
- Composing (from the mode to the send) is one tab at a time, and the composing tab is brought to the front: a click or
  keystroke in a tab behind another takes ten times as long. Opening the page, the sign-in check, the wait and the read
  run side by side.
- The first tab starts the Xvfb and Chrome; the last tab to close ends both, so nothing runs between attempts, unless
  the Account keeps its Chrome: with `keepChromeSeconds` (the row's value, an Account's own over it, default 0) both stay
  up until no tab was open for that long, and the next attempt takes a tab of the Chrome that is up. A Site's page loads
  whole far more often there than in a Chrome that has just started (measured on Gemini, [PLAN.md](../../PLAN.md) WW). A
  sign-in ends a kept Chrome first; one that died is replaced at the next tab. A cancel
  closes only its tab. A Chrome that dies fails its tabs, and the next attempt starts a new one.
- A sign-in (`system workers login`) takes the whole browser. It is refused while attempts run, and the Worker offers
  nothing while it runs.
- Measured on 2026-12-06 on the fake Site: three attempts at once on one Account took 14.3 s against 7.0 s for one.
  Composing took about 3.3 s each and is serialized; the waits overlap. The gain is the wait for the answer, which is
  the long part on a real Site.

### Clocks

No total-time limit cuts a wait that is still making progress. Every clock is in seconds, optional, with a generous
default in `TIMEOUT_DEFAULTS` ([config.ts](src/config.ts)); the map's `settings` hold the Site's own, and an Account's
number wins. The ones an operator changes: `load` (a page showing nothing of the app, 120), `answer` (nothing moves while
an answer is awaited, 1800), `launch` (Chrome's start, and a tab opening in a Chrome that is up, 120), `login` and `remote` (a manual and a remote sign-in, 1800
and 3600). `attemptTimeoutMinutes` is an optional wall-clock backstop of one attempt, none by default.

### Sign-in and recovery

`system workers login web/<site>/<name> [--cookies <file> | --remote]` (operator-only):

- `--cookies` imports a JSON (browser-extension export) or Netscape cookie file, keeping only the cookies of the map's
  `site.cookieDomains` and giving a session cookie a 30-day life. The file is read once by the CLI; no cookie value is
  printed.
- `--remote` ([remote-login.ts](src/remote-login.ts)) is for a Host with no display and for a challenge only a person
  can pass: the Account's Xvfb is shown through a VNC server and noVNC on `127.0.0.1` behind a random token, over an SSH
  tunnel ([runbook](../../docs/operations/accounts-and-workers.md#the-web-account)). **Save** closes the browser cleanly
  and rechecks the Account; **Cancel**, Ctrl-C or `timeouts.remote` end it without a check. Nothing solves a challenge.
- With neither, a window opens on the Host's `DISPLAY` and waits up to `timeouts.login` for a sign-in.

[login.ts](src/login.ts) and the remote login are refused while attempts run on the Account.

**Recheck** (`system workers recheck <ref>`, [recheck.ts](src/recheck.ts)) takes a tab, loads the Site's home and runs
the sign-in check, the required mode and, with `temporaryChat`, the temporary chat. It types and sends nothing. It is
the only way out of `needs-sign-in` and `challenged`, and also leaves a cooldown early. A Chrome that cannot start or a
held profile changes nothing.

### Account health

Each Account has a circuit breaker ([health.ts](src/health.ts)): a durable record `web-account@1` in `state.json` of the
Account's directory (owner-only, atomic; the previous name is read for one release). `system workers` shows any state but
`ready` as `unavailable`, and the Worker offers no capability meanwhile, so routing skips it.

| State | Entered by | What to do |
|---|---|---|
| `ready` | a success, a finished cooldown or a passed recheck | nothing |
| `cooling` | a site error, a suspected rate limit, or `driftFailures` (default 3) consecutive `ui_drift` failures | wait: it ends by itself after the first of `cooldownSeconds` (default `[120, 300, 900, 3600]`, the last repeats) |
| `needs-sign-in` | a sign-in wall | `system workers login <ref> --remote`, then `system workers recheck <ref>` |
| `challenged` | a challenge (Cloudflare, CAPTCHA) | pass it by hand through `login --remote`, then `recheck` |

A success does not clear a quarantine. Site errors of attempts that ran at the same time count as one incident. A
failure before the browser reached the Site, a launch failure, a bare timeout, fewer than `driftFailures` `ui_drift`
failures, a missing output, a cancel and the time limit leave the state alone. A change of state is noticed once, in
the Host log and `lastNotice`.

### Error codes

`ask` never throws for a failure: it returns a response with `status: failed` and `error: { code, message, stage }`.
`AskErrorCode` in [src/ask.ts](src/ask.ts) is the one list, the same for every Site. The Worker turns it into
routing's failure fields (`failureOf` in [src/worker.ts](src/worker.ts)): `rate_limited` is `quota`, `signed_out` and
`challenge` are `signed-out`, `attach_failed` is `attach`; the others say nothing to routing.

| Code | When | What the operator or caller does |
|---|---|---|
| `timeout` | a stage ran out of its clock; the message names the stage and the seconds | `work retry`; raise that `timeouts` entry if the Site is slow |
| `signed_out` | the Site shows its sign-in wall | the Account is `needs-sign-in`: `login --remote`, `recheck` |
| `challenge` | the Site shows a check only a person passes | the Account is `challenged`: pass it by hand, `recheck` |
| `rate_limited` | the Site says the Account is over its limit | the Account cools down; wait, or route to another |
| `site_error` | the Site showed its own error in place of the app or the answer | the Account cools down; `work retry` later |
| `ui_drift` | the page no longer matches the map (an element, a mode, a menu) | update the map ([a changed Site](#a-changed-site)); `driftFailures` (default 3) in a row cool the Account |
| `attach_failed` | the Site did not take the pasted text | `work retry`; the Site's paste handling may have changed (the map's `attach` section) |
| `invalid_request` | the request itself: a Site the Account is not on, an unknown model or tier level, a prompt over `settings.maxPromptBytes` | fix the Workflow or the Account's `models`; the message says what |
| `send_unknown` | the prompt may have been sent and nothing shows it | never resent: read the chat on the Site, then `work retry` if wanted |
| `browser_failed` | Chrome did not start or ended, a profile held by another Chrome, a sign-in holds the browser | check `chromePath`, Xvfb and who holds the profile; `work retry` |
| `failed` | anything else, for example a missing or empty output block, or more than `maxOutsideChars` (default 200) outside the output blocks | read the message and the attempt's `evidence` |

A failed attempt keeps the page's `screenshot` and a structure-only `snapshot` (tags, attribute names, the values of
`role`, `aria-label`, a test id and a control's state; text replaced by its length) as partial outputs. Every attempt keeps `evidence` and
`conversation` (a `conversation@1` of the prompt, answer and links, the provider named by the map's `site.name`). Usage is
unknown: a website reports none. The `screenshot` is the whole page as the signed-in person sees it: it can show the
account's name and the titles of other conversations, so it stays on the Host and is never published.

### A changed Site

A Site's page or models change without notice. The fix is a change to its map, never to code: edit the map file (or
list a corrected copy in `sites`) and check it against the live Site. The format is described in
[ui/README.md](ui/README.md) and [ui/ui-map.v1.json](ui/ui-map.v1.json). The procedure, the same for a changed page,
a changed model list and a new Site, is the skill [site-map](../../.agents/skills/site-map/SKILL.md). Its first step is
the checker, which opens the Site in the Account's profile, types and sends nothing, and reports which bindings of the
map no longer hold, the models the menu offers and a snapshot of the page's structure:

```sh
node packages/runtime-web/src/site-check.ts --map <file.ui.yaml> --profile <dir> [--json]
```

It runs without the Host and needs the profile unused, so no attempt may run on the Account meanwhile and no kept
Chrome may be up (`keepChromeSeconds`)
([site-check.ts](src/site-check.ts)).

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals: click to expand</summary>

### The request and the response

`ask(deps, request, options)` in [ask.ts](src/ask.ts) is the core: one request to a Site, one response, in the shape of
OpenAI's Responses API (the standard considered, ADR-0026). The request has `site` (the Site's id, absent means the
Account's), `model`, `reasoning.effort` (`low`, `medium` or `high`, the lowest, middle or highest Power level),
`instructions`, `input` and `store` (`false` asks in a temporary chat). The response has `status` (`completed`, `failed`
or `cancelled`), `output`, `output_text`, `blocks` (the answer's labelled code blocks), `model`, `reasoning`, `url` and
`error`. The request's tab is closed before the response returns, whatever the outcome. `ask` has no public package
entry: [index.ts](src/index.ts) exports only the row.

### An attempt

[worker.ts](src/worker.ts) is the Account as a `WorkerPort`. One attempt builds the prompt of its step
([prompt.ts](src/prompt.ts)), asks the Site once, fills each output slot from a labelled block of the answer
([outputs.ts](src/outputs.ts)) and stores the exchange. The stages, each written to the evidence record as it starts and
ends: `launch` (a tab), `open`, `auth`, `mode`, `observe`, `model` (only when a model is named), `power`, `insert`,
`attach` (only for a two-part prompt), `send`, `wait`, `read`, `close`. [turn.ts](src/turn.ts) runs them through the
Procedures; `requireSignedIn` and `enterChat` are also what login and recheck run, so there is one page logic. `mode`
selects Chat (Work spends the Codex quota and is refused) and a temporary chat when asked. A page whose chat cannot be
entered in `mode`, or whose model menu does not open in `observe`, is opened once more before anything is typed, once
in a turn (`reloaded` in the evidence): a load does not always finish.

- **The prompt** has a header (role line, step, instructions, the output-format request), typed in the composer, and a
  body (the inputs and context, fenced and named), pasted after it. The Site may keep a long paste as text or turn it into
  an attachment chip; the Procedures accept either and fail anything else in `attach`. Inputs under the map's
  `attachMinChars` stay in one part.
- **Outputs.** Each slot is a block labelled with its name, filled from the rendered code block that carries the name,
  else from a labelled fenced block in the rendered text (CommonMark fences; the first of a name wins). When that leaves
  an output missing, a fence line the page joined to the line next to it is taken apart and the text read once more
  (`joined` in the evidence). Two rendered blocks of one name are ambiguous and fail; so do a missing or empty block and more than `maxOutsideChars` outside the
  blocks. The map's `answer.leakedTokens` are removed from an output's edges only.
- **A send** whose click or key was made and that the page never shows is `send_unknown` and is never repeated; one that
  failed before the click sent nothing and fails as what stopped it. The Site's own error in the answer fails the
  attempt at once. While an answer is awaited, a session that ended, a challenge or the Site's error page ends the wait
  as `signed_out`, `challenge` or `site_error`; an answer that is running, with or without text yet, or whose text
  still grows, restarts the `answer` clock. An answer that stands with nothing running and no done marker until that
  clock ends is `ui_drift`: the map's `answer.done` no longer matching is likelier than a slow Site. A map's error rule
  `on: answer` (the Site answering with its usage limit, say) fails the read as the rule's kind; no shipped map has one
  yet.
- **Evidence** (`web-evidence@1`, [evidence.ts](src/evidence.ts)) is written before Chrome starts and rewritten
  atomically at each stage: stage times, `promptSendAttempted` and `promptSubmitted`, the failed stage and its kind, the
  model and Power seen and selected (`modelSelected`), how each output was filled and how many code blocks the page
  rendered (`blocks`), the session's page counts (`pages`),
  `sharedBrowser` and `composeWaitMs`. Counts, times and versions only: no cookie, prompt or answer text.
- **The browser.** [session.ts](src/session.ts) closes any page it did not open (a restored tab, a popup); a page that
  will not close fails the open tabs. [launch.ts](src/launch.ts) prepares the profile (cookies and storage are never
  touched), kills only a Chrome this process started and refuses a profile held by another one. A close is `ok` only once
  the browser process has exited.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | The Cordis row: `apply`, `name`, `inject`, `Config`; validates and registers the Accounts |
| [`src/worker.ts`](src/worker.ts) | The Account as a `WorkerPort`; one attempt; `failureOf` |
| [`src/ask.ts`](src/ask.ts) | The core: the request, the response, `AskErrorCode` |
| [`src/turn.ts`](src/turn.ts) | The staged turn through the Procedures; `requireSignedIn`, `enterChat` |
| [`src/prompt.ts`](src/prompt.ts) | The prompt in two parts |
| [`src/outputs.ts`](src/outputs.ts) | `fillOutputs` and the parsing of labelled blocks |
| [`src/config.ts`](src/config.ts) | Account settings and clocks |
| [`src/sites.ts`](src/sites.ts) | The Site registry: shipped maps and the row's `sites` |
| [`src/session.ts`](src/session.ts) | `BrowserSession`: one Chrome per Account, a tab per attempt, the compose lock |
| [`src/launch.ts`](src/launch.ts) | Chrome on a profile |
| [`src/chrome.ts`](src/chrome.ts) | Which Chrome; unpacks the pinned Google Chrome |
| [`src/display.ts`](src/display.ts) | The private Xvfb; VNC server lookup |
| [`src/login.ts`](src/login.ts) | Sign-in: cookie import, manual window |
| [`src/remote-login.ts`](src/remote-login.ts) | `--remote` login: Xvfb, VNC and noVNC behind a token |
| [`src/recheck.ts`](src/recheck.ts) | `workers.recheck`: the pre-send checks without sending |
| [`src/health.ts`](src/health.ts) | The per-Account circuit breaker and its `state.json` |
| [`src/evidence.ts`](src/evidence.ts) | The per-attempt evidence record |
| [`src/failure.ts`](src/failure.ts) | The Runtime's own failure, with the error code it carries |
| [`src/no-browser.ts`](src/no-browser.ts) | `SYSTEM_NO_BROWSER=1` refuses every browser launch |
| [`src/driver/`](src/driver/README.md) | The Procedures, the UI engine and the map loader |
| [`ui/`](ui/README.md) | `chatgpt.ui.yaml` (the shipped Site), `ui-map.v1.json` (the format) |
| [`bin/web-canary`](bin/README.md) | The canary run every six hours by the systemd units of [@system/bundle](../bundle/README.md); a run exits 1 when a Work was refused or did not end `succeeded`, so the unit shows it |

[src/README.md](src/README.md) has one line per source file.

### The page logic and its origin

The Procedures (`checkAuth`, `openChat`, `ensureMode`, `observeModel`, `selectModel`, `selectPower`,
`insertInstructions`, `attachText`, `send`, `waitForAnswer`, `readAnswer`) are fixed TypeScript over the UI engine, bound
to a Site only by its map. The map's explicit sections `auth`, `composer` and `model` beside `site`, `modes`, `answer`
and `attach` name every state, action and element the Procedures use; `bindings(map)` lists them. A map that leaves a
binding undefined is refused before a browser opens. The format (`ui-map@1.14`) lives in
[ui/ui-map.v1.json](ui/ui-map.v1.json) and [ui/README.md](ui/README.md). The conformance suite
([tests/conformance.ts](tests/conformance.ts)) runs the Procedures on any map and fake page; it runs on ChatGPT's and Gemini's shipped maps (each on its
fake page) and on an invented hostile Site's.

The page logic was ported from System 1 (`tsuuanmi/system`, commit `f199a277b2634f8995a499601cbf03616aa639f7`); every ported
file starts with a line naming its source path and that commit, and the code and comments in them are System 1's. What
was not ported, and every change since, is in git history, not here.

### Tests

The tests drive a real headed Chrome, so `corepack pnpm test:web` runs them (the `web` check of `.system/checks.yaml`);
files named `<name>.unit.test.ts` need no browser and run in `test`. [tests/README.md](tests/README.md) describes them.
Smoke tests through a real Host: [chatgpt-web.test.ts](../testing/smoke/chatgpt-web.test.ts) (the row on) and
[web-worker-off.test.ts](../testing/smoke/web-worker-off.test.ts) (the row off). The real-site test is
`SYSTEM_REAL_WEB=1 node --test packages/testing/smoke/real-web.test.ts`; [test support](../testing/support/README.md)
holds the stand-ins.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [ADR-0026](../../docs/decisions/ADR-0026-website-workers-are-a-ui-map-and-a-tab.md): Website Workers are a UI map and a
  tab.
- [ADR-0018](../../docs/decisions/ADR-0018-runtimes-plug-into-the-worker-registry.md): Runtimes plug into the Worker
  registry; each row owns its Accounts.
- [Accounts and workers](../../docs/operations/accounts-and-workers.md): enabling the web Account, sign-in and the
  remote login runbook, recovery from quarantine, moving Accounts to `runtime-cli` and `runtime-web`.
- [Retired documents ledger](../../docs/governance/retired.md): PROP-0005 (the ChatGPT Website Worker) and RES-0009
  (the web driver inspection).
- [@system/runtime-cli](../runtime-cli/README.md): the CLI Runtimes, which work with this row off.

-----

<a id="model-experience"></a>
## Model Experience

Direct consumer: the `web` Runtime puts one prompt, built by `webPrompt` ([prompt.ts](src/prompt.ts)), in front of a
model through a website, in Chat mode and a temporary chat when `temporaryChat` is set. The model has no tools or MCP
instructions; the prompt is the whole input: a header (role line, step, instructions, the output-format request) and a
body (the inputs and context, fenced and named), pasted separately and perhaps turned into an attachment chip. Usage is
unknown: the website reports none.

-----

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- **An answer that repeats a block's whole content outside the block may read as `ambiguous`.** This holds where that content
  holds a fenced text naming the output. The attempt fails and nothing wrong is accepted. A lasting fix reads the text outside
  the blocks from the page's structure, not from the text.
- **Gemini's map is a draft.** [ui/gemini.ui.yaml](ui/gemini.ui.yaml) has its first accepted Works, and its header
  says what is not bound; the trial is in [PLAN.md](../../PLAN.md) (WW). No other Site has a map. The format's known gaps for other Sites are hypotheses: a separate reasoning section in the
  answer, effort chosen from a list or toggle instead of a slider, a home path under an account prefix, and toggles
  outside `modes`.
- **The canary gate counts an Account only when its own runs reach 95%.** `web-canary --report` prints `gate: does not hold`
  and names each Account below it when fewer than two Accounts reach it, whatever the rate over all runs together (exit 3).
- **Qualified for `research` only.** The web Runtime is inside the stable release gate of
  [stability.md](../../docs/requirements/stability.md) for the `research` Workflow (Sites ChatGPT and Gemini); for any other Workflow it is not qualified.
- **No public `ask` entry.** The package exports only the row; `ask` gets an entry when a caller outside the package
  needs one.
- **Outside OpenAI's Terms of Use.** The `web` Runtime is outside OpenAI's Terms of Use for its web product; the operator
  accepted that risk for the web Accounts and for regular unattended use, scheduled canaries included (2026-11-06,
  extended 2026-11-07; PROP-0005, retired).
- **Out of scope:** automating sign-in, getting round a bot check (the human clears one), a headless mode, file upload
  and any Site's API.
- **No retry inside an attempt.** This Runtime never sends a prompt twice. A step is attempted again, in a new chat,
  only by its Workflow's own [`retry`](../../docs/architecture/workflow-composition.md) (a failure the attempt marked
  retryable: a missing or empty output block, or an Account that left routing) or by `work retry`. A quarantined
  Account leaves it only through `system workers recheck`.
