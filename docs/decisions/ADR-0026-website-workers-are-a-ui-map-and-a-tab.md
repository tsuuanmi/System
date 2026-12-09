---
id: ADR-0026
type: decision
status: accepted
date: 2026-12-06
summary: "`@system/runtime-web` names no Site in code: a Site is a UI map file (YAML or JSON, checked against the `ui-map` JSON Schema, with every binding named in the file), shipped in the package's `ui/` or listed in the row's `sites`; one request to a Site is `ask`, in the shape of OpenAI's Responses API with one set of error codes for every Site; every browser is a headed Chrome on a private Xvfb nobody sees; each Account has one Chrome and an attempt is one tab of it, so an Account runs `maxConcurrentAttempts` attempts at once with composing serialized; a changed Site is repaired by a deterministic map check and a skill, never by a model inside an attempt."
related: [ADR-0018, ADR-0017, ADR-0025]
covers: [packages/runtime-web/src/ask.ts, packages/runtime-web/src/session.ts, packages/runtime-web/src/sites.ts, packages/runtime-web/src/site-check.ts, packages/runtime-web/ui/ui-map.v1.json]
---

# Website Workers are a UI map and a tab

Accepted by the operator on 2026-12-06. The operator asked for the rework on that day, in three messages: a standard package that
controls Website Workers; core logic only, with each Site's interface (ChatGPT, Gemini, DeepSeek) outside the code in a
standard format (YAML or JSON) with a clear schema; invisible, not headless; several Accounts, and several Works at once
on one Account; a request in the shape of the OpenAI request standard (model, provider, effort) answered by the answer
or a normalized error; a plan for 5 to 10 Website Workers at once; a standard procedure to follow when a provider
changes its page or its models; and fewer tests. The choices below are how this change meets them; the operator
accepted them the same day, with a first trial on real Sites ([PLAN.md](../../PLAN.md)). PLAN had the rework as "one pass" with a `BrowserSession` (2026-12-02).

## Context

- The page logic was already generic: the Procedures run fixed control flow over a UI map, and a conformance suite
  runs them on an invented Site that has nothing in common with ChatGPT. What still named ChatGPT was the Runtime
  around them: `chatgpt.ts`, `chatgpt-login.ts`, the `ChatGptWebDriver` class kept for login and recheck (a second
  copy of the sign-in and mode checks), a `SITES` table of one, the provider name in the stored conversation, the
  record schema names, and a dozen element names the Procedures knew by convention.
- An attempt launched its own Chrome on the Account's profile. Chrome locks a profile, so an Account ran one attempt
  at a time and `maxConcurrentAttempts` had to be 1.
- A browser ran on the Host's `DISPLAY` when one was set, so on a desktop Host it was visible.
- Measured on 2026-12-06 with the package's own launch (patchright-core 1.63.0, Chrome on Xvfb): three tabs of one
  headed Chrome all report `visibilityState: visible` and focus, and take typed text at the same time without mixing
  it. Clicks and typing in a tab that is behind another take about ten times as long (a compose of 3.3 s took 12 s),
  and are as fast as alone once the tab is brought to the front.
- A model that proposed repairs to a UI map inside an attempt was deleted on 2026-12-02: it never ran, and a repair
  nobody reads is not evidence.

## Decision

1. **A Site is a UI map file.** The Runtime holds a Site registry ([sites.ts](../../packages/runtime-web/src/sites.ts)):
   every `<site>.ui.yaml` in the package's `ui/`, then every file the row's `sites` lists (a path, relative to
   `$DSH_HOME/system` unless absolute; YAML or JSON). The Site's id is the file's name before `.ui.yaml` or `.ui.json`;
   a listed file with a shipped Site's id replaces it, so the operator can follow a changed Site without a release.
   A map is read once when the row starts and kept; the evidence of each attempt records its revision and hash. A map
   that does not load refuses the Accounts of that Site only, with the reason.
2. **Every binding is in the file.** The format stays `ui-map` (JSON Schema 2020-12,
   [ui-map.v1.json](../../packages/runtime-web/ui/ui-map.v1.json)). `ui-map@1.10` names what the code knew: `site.name`
   (the provider recorded in a `conversation@1`), `site.abilities`, `site.homePath`, `settings.maxPromptBytes`, and
   three sections beside `modes`, `answer` and `attach`: `auth` (the sign-in states), `composer` (the prompt box and
   its clear, insert, attach and send actions) and `model` (the model menu, its options and the Power control). A map
   that names a binding it does not define does not load. The answer is read from the rendered page (`answer.turn`,
   `answer.code`, `answer.codeLabel`); no Copy button is pressed, so the format has none.
3. **No Site in code.** The source files are named by what they do. `ChatGptWebDriver` and the map overlay are deleted:
   login, remote login and recheck use the Procedures, so there is one page logic. The records are `web-evidence@1`
   and `web-account@1`; a `chatgpt-web-account@1` state file is still read for one release.
4. **One request, one response: `ask`.** [ask.ts](../../packages/runtime-web/src/ask.ts) is the core. The standard it
   follows is OpenAI's Responses API: the request's `model` (selected by the name the Site's menu shows), `reasoning.effort`
   (`low`, `medium`, `high`: the lowest, middle and highest of the Site's levels, by position), `instructions`, `input`
   and `store` (`false` is a temporary chat); the response's `status`, `output`, `output_text` and `error.code`. A website
   adds `site` (the Site's id; the operator's "provider", which the glossary keeps for the company) and the answer's
   labelled code blocks. A failure is a response, never a throw, with
   one of eleven codes that mean the same on every Site (`timeout`, `signed_out`, `challenge`, `rate_limited`,
   `site_error`, `ui_drift`, `attach_failed`, `invalid_request`, `send_unknown`, `browser_failed`, `failed`). The
   Worker is an adapter: it builds the prompt of a Work's step, calls `ask`, fills the output slots, and maps the code
   to routing's failure fields. An Account's `models` names the model per tier; on a Site with no Power control the
   model is the level, and the Account offers only the tiers `models` names. `ask` has no HTTP endpoint and no
   package entry of its own: no caller outside the package exists yet.
5. **Invisible, never headless.** Attempts and rechecks always run on a private Xvfb the Account's browser session
   owns, whatever `DISPLAY` the Host has; Chrome is started as an X client, so a Wayland compositor on the Host never
   gets its window. A window is shown only where a person signs in:
   `system workers login <ref>` on the operator's `DISPLAY`, or `--remote` through the VNC viewer.
6. **One Chrome per Account, one tab per attempt.** A `BrowserSession`
   ([session.ts](../../packages/runtime-web/src/session.ts)) owns the Account's Xvfb and Chrome. The first attempt
   starts them; each attempt takes a tab; the last tab to close ends Chrome and Xvfb, so an Account with one slot
   behaves as before (since 2026-12-06 an Account may keep them up for `keepChromeSeconds`, below). `maxConcurrentAttempts` (row default, Account override; 1 by default) is how many attempts an
   Account runs at once. Composing is one at a time per Account: from the mode check to the sent prompt showing as a
   turn, one tab holds the Account's compose lock and is the window's front tab, because the model, the Power level
   and the mode may be shared between tabs. Opening the page, the sign-in check, the wait for the answer and reading
   it run side by side. A cancel or a failure closes that attempt's tab only. A page the session did not open is
   closed; one that cannot be closed, or a Chrome that dies, fails the open tabs, and the next attempt starts a new
   Chrome. A sign-in needs the whole browser: it is refused while attempts run, and the Worker is unavailable to
   routing while it runs. Site errors of attempts that ran at the same time count as one incident in the Account's
   health.
7. **Several Accounts** stay as they were: each entry of `accounts` is its own profile, health record and Worker, on
   any registered Site; two Accounts on one profile directory are refused. Each Account offers the capability
   `site.<id>`, so a Workflow step chooses the Site the way it chooses anything else: by listing a capability.
8. **A changed Site is repaired by a check and a procedure.** [site-check.ts](../../packages/runtime-web/src/site-check.ts)
   opens the Site in the Account's profile, types and sends nothing, and reports which bindings of the map no longer
   hold, the models the menu offers and a structure-only snapshot of the page; it reads the Site's mode states
   after the load and again before it closes, and exits 2 naming the last action it ran when they differ. The skill
   [site-map](../../.agents/skills/site-map/SKILL.md) is the procedure from that report to a verified map edit, the same
   for a changed Site, a changed model list and a new Site. No model repairs a map inside an attempt.

## Running 5 to 10 Website Workers at once

Capacity is the sum over Accounts of `maxConcurrentAttempts`: 10 attempts are, for example, 2 Accounts of 5 tabs or 5
Accounts of 2. What limits a tab count is the Site (how many chats an account may run at once is the Site's rule and is
not measured here), not this package: on the fake Site three attempts at once on one Account took 14.3 s against 7.0 s
for one, because only composing (about 3.3 s) is serialized.

- **Managing them.** Nothing new: the Host's slots hold `maxConcurrentAttempts` per Account, routing picks among the
  Accounts that offer the step's capabilities and tier, `system workers` shows each Account's state and reason, and
  the health record takes an Account out of routing on a sign-in wall or a challenge (until a recheck) or cools it
  down after a site error. Start with 2 tabs per Account and raise it while the canary's success rate holds.
- **Checking the answers**, in three layers. The Runtime accepts an answer only when it is whole: each output is a
  labelled block of the rendered page, more than `maxOutsideChars` outside the blocks fails the attempt, and a prompt
  whose send was not seen is never sent again. The Workflow's verifier then judges the Artifact itself, bound to its ID.
  The canary (a scheduled Work per Account) measures the rate over time and is the gate for raising concurrency.
- **Not decided here:** a repair turn when a block is missing and how many tabs a real Site tolerates. Each needs a
  measurement on the live Site first.

## Alternatives considered

- **UI maps only outside the repository** (nothing shipped): rejected for now. The ChatGPT map is tested against the
  fake page in the `web` check and versioned with the code that reads it; moving it out is a `git mv` and one `sites`
  line if the operator prefers that reading of "not in the codebase".
- **A directory scanned for maps** instead of the `sites` list: rejected, a list is visible in `--dump-config` and
  nothing is loaded that the profile does not name.
- **An OpenAI-compatible HTTP server** in front of `ask`: not built. Nothing calls it, and it would be a second way
  into an Account beside the Host's slots and health. The shape is kept so that adding one is an adapter.
- **A copy of the profile per attempt** for parallel attempts: rejected, Sites rotate session cookies and two Chromes
  on copies sign each other out.
- **A window per attempt:** not needed, tabs measured as visible (Context).
- **A Chrome kept between attempts:** left out of the decision until measured, then added as an Account setting
  (operator, 2026-12-06): `keepChromeSeconds`, 0 by default, is the idle clock, and a kept Chrome that died is replaced
  at the next tab like one that died under its tabs. The measurement is in [PLAN.md](../../PLAN.md) (WW): on Gemini
  12 of 87 loads on a Chrome that had just started came up without the mode picker, and 0 of 96 in a Chrome that stays up.
- **A model that repairs the map when a Procedure fails:** rejected again. A selector a model guessed on a signed-in
  page, then typed into, is an unreviewed change of what is sent to the Site.

## Consequences

- A second Site needs a UI map checked against the live Site, an entry in `sites` (or a file in `ui/`) and Accounts
  with `site: <id>`. No map for Gemini or DeepSeek is shipped: none has been checked against the live Site. What the
  format may lack for them is not known until one is written: an answer with a separate reasoning section, levels
  chosen from a list instead of a slider, a home under an account path, toggles outside `modes`.
- Evidence gains `sharedBrowser`, `composeWaitMs` and `modelSelected`; its `pages` are the browser's counts, and its
  `close` stage is the tab's (and the browser's when the tab was the last).
- The tests of the package fall to the ones that guard a behaviour no other test shows; the page logic is tested once,
  on both Sites, by the conformance suite.
- A condition of a map reads the page as it is and never waits: an element gone between the engine finding it and
  reading it (an `attr` or `stableTextMs` condition) reads as not found, so the Procedure sees the page's new state
  instead of ending as a Playwright `TimeoutError`.
- The stable-release scope ([stability.md](../requirements/stability.md)) is unchanged: the web Runtime stays
  available and not qualified.
