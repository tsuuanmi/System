---
name: site-map
description: Use when a website the web Runtime drives (ChatGPT, Gemini, DeepSeek, any chat site) changed its page or its models and a Worker step failed with ui_drift or named a model the menu no longer offers, when the web canary's rate dropped, or when the operator wants a new Site. It turns the checker's report into an edit of the Site's UI map file, verified, for any Site. Loading it grants no permission to change files, the profile or the live Site.
---

# Update or add a Site's UI map

A Site is one UI map file and nothing else: the code names no Site. Healing is not done inside an attempt (no model repairs a page during a turn). It is done here, offline: a deterministic checker says which bindings of the map no longer hold on the live Site, and you edit the map until it says they do. The format is [packages/runtime-web/ui/ui-map.v1.json](../../../packages/runtime-web/ui/ui-map.v1.json); the short guide to it is [packages/runtime-web/ui/README.md](../../../packages/runtime-web/ui/README.md). Do not describe the format from memory; read those.

## When to use

- A Worker step failed with the error code `ui_drift` (in the attempt's evidence, `failedKind`).
- `packages/runtime-web/bin/web-canary --report` shows the rate of an Account dropped.
- A request failed as `invalid_request` and the message names a model the menu no longer offers.
- The operator asks for a new Site.

## The loop

1. **Free the Account's profile.** Chrome holds a profile, so the checker needs it unused. `system workers` lists each web Account and a `busy:` line for each attempt running on it; wait for it to end or tell the operator. The profile directory is `$DSH_HOME/system/web/<site>/<name>`, or the Account's `profileDir` in the `runtime-web` row of the profile.
2. **Run the checker** on that profile and the Site's map file (the shipped one is `packages/runtime-web/ui/<site>.ui.yaml`; an operator's map is the file in the row's `sites` list):

   ```
   node packages/runtime-web/src/site-check.ts --map <file.ui.yaml> --profile <dir> --json
   ```

   Use Node 24. Exit 0: nothing drifted and the Account is signed in. Exit 1: read the report. Exit 2: it could not run (the message says why, for example another Chrome holds the profile), or an action of the map changed the Account's mode (it reads `modes.required` and `modes.forbidden` after the load and again before it closes, and names the last action it ran: fix that action, then reset the Account by hand). It never types, sends or selects anything.
3. **Read the report.** `auth` first: anything but `signed-in` is not a map problem (see Hard rules). Then `drifted`, the roles that no longer hold, each with a `reason` (what each candidate found). When only `model.*` drifted and the snapshot holds no model control at all, the load may not have finished (seen on gemini.google.com): run the checker once more before you edit. A binding that is `ok` with `candidate` above 0 works but its first candidates no longer match: fix them while you are here. `unchecked` bindings need no action; each says why it cannot be checked without sending. The `snapshot`, present when something drifted or the page is not the signed-in one, is the whole page's structure (tags, class names, roles, aria-labels, test ids, a control's state, text lengths, never text): look for the element that replaced the drifted one.
4. **Edit only the map file.** For each drifted element, add the new candidate first in its `candidates` (the order is the preference) and keep the old ones while they are harmless. Prefer a role with an accessible name, a label or a test id to CSS. Site text belongs in the map's candidates, never in code. Set `uiRevision` to today's date. For the shipped map, also update the fake page of the tests (`packages/runtime-web/tests/fake-chatgpt*`) when the structure it models changed, so the unit checks fail without the new candidate. If the format cannot say what the page now does, stop and report it (see New Site); do not work around it in code.
5. **Check the map offline.** For the shipped map run the map's own tests and the conformance suite, which need a headed Chrome on a private Xvfb:

   ```
   node --import ./packages/testing/support/clean-git-env.mjs --test packages/runtime-web/tests/procedures-map.test.ts packages/runtime-web/tests/procedures.test.ts packages/runtime-web/tests/ui-engine.unit.test.ts packages/runtime-web/tests/conformance.test.ts packages/runtime-web/tests/site-check.test.ts
   ```

   The whole set is `corepack pnpm test:web`.
6. **Run the checker again** on the live Site until `drifted` is empty and `auth` is `signed-in`.
7. **One live canary run.** `packages/runtime-web/bin/web-canary` runs the fixed Research question once on each registered web Account (it needs the Host running, and a Host that loaded the edited map: see below). That is the only command for it; it is built for the shipped Sites. For a map the repository does not ship there is no canary: say so, and ask the operator for one real Work on the Account.
8. **Hand over.** For the shipped map, open a pull request with the map, the fake page and the checker's before and after output (counts and roles, no page text). For an operator-owned map outside the repository, the file is the operator's: give them the edited file. The Host reads it only when the `runtime-web` row starts, from the row's `sites` list (a file with a shipped Site's id replaces it), so the operator restarts the Host; do not restart it yourself.

## When the models changed

The checker's `models` is what the Site's menu offers now; `powerLevels` is how many levels the Power control has. An Account's `models` setting (per tier: `economy`, `standard`, `frontier`) holds the menu names to select. A model that was renamed or retired is a change to that setting in the row's config, not to code or the map: tell the operator the new name from `models`. A changed Power control (levels chosen from a list or a toggle instead of the slider, a different status text) is a change to the `model.*` bindings and `site.powerReading` of the map.

## A new Site

1. Copy the smallest working map, [packages/runtime-web/tests/fake-other.ui.yaml](../../../packages/runtime-web/tests/fake-other.ui.yaml): it is a Site with nothing in common with ChatGPT. Name the copy `<site>.ui.yaml` (lower case letters, digits and dashes); the name is the Site's id. Fill `site` first.
2. Fill the bindings section by section: `auth`, `composer`, `answer`, optional `modes`, `model`, `attach`. Run the checker after each section against a signed-in profile of the Site and fix what it reports before you go on. `answer.*` and `attach.*` cannot be checked on a home page: they are checked by the first real Work.
3. Only a map that is to be shipped needs a fake page and the conformance suite (`tests/conformance.ts`); an operator's own map needs the checker and a canary-like real Work.
4. Name the page's language. The names in a map are in one language, and a Site shows its page in the Account's own unless the URL says otherwise: put what selects the map's language in `site.homeQuery` (gemini.google.com: `hl=en`), and make the `auth.*` elements hold in any language (a link's address, not its label), since a sign-in can end on a page without that query.
5. When a click fails with `could not be clicked`, something covers its target: the snapshot shows what (a tip about a new feature, a consent banner). Add an `overlays` rule: `when` it shows, the `dismiss` action that removes it; `at` places that click when the covering element's middle is taken.
6. Look at how the Site shows a code block's fence name (a Work's outputs are blocks named `report`, `sources`...). A Site that shows the name as the block's label needs nothing. One that shows none (gemini.google.com heads every block "Code snippet" or its language) sets `answer.blocksInOrder: true`.
7. Ask what the Site's editor makes of a paste before the first real Work: an editor that rewrites it (gemini.google.com turns a line with a list marker into a list item) takes its header and body as text instead, `do: insertText` on `composer.insert` and `composer.attach`.
8. Report what the format cannot express yet. These are hypotheses to verify on the Site, not facts: an answer that contains a separate "reasoning" section that must be left out of the text; effort levels chosen from a list or a toggle instead of the slider (the Power control is slider-by-position today); a home path under an account prefix (`site.homePath`); toggles that are not a `modes` entry.

## Hard rules

- Never type, send or select a model on the live Site while checking. The checker does not; neither may you, by hand or with another tool.
- Never weaken a `verify` condition to make a check pass: an action that verifies nothing sends into the dark.
- Never bypass a challenge or a sign-in wall. `auth` of `challenge`, `signed-out` or `error-page` is the Account's state: stop and tell the operator (`system workers login <ref> --remote`, then `system workers recheck <ref>`).
- Never commit a profile, a cookie, or a snapshot or report that holds account data. The checker's report keeps no page text, but read it before you paste it anywhere.
- One home per fact: the format is the schema, the guide is `ui/README.md`; do not copy either into the map's comments, a pull request or this skill.
