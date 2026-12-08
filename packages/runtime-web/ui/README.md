# The UI maps

A Site is one file here, `<site>.ui.yaml` (or `.yml`, `.json`), checked against [ui-map.v1.json](ui-map.v1.json), the
only description of the format. The code names no Site: a new Site is a new map, not new code. [chatgpt.ui.yaml](chatgpt.ui.yaml)
is the shipped map of chatgpt.com; [gemini.ui.yaml](gemini.ui.yaml) is a draft for gemini.google.com (its first lines say
what is not checked yet). [fake-other.ui.yaml](../tests/fake-other.ui.yaml) is the map of an invented Site, unlike
ChatGPT in every way the Procedures could lean on, which proves that a map and a page are enough.

## What a Site's file names

The generic Procedures read these and nothing else of the Site. Each entry names an element, an action or a state defined
in the same file.

| The Procedures need | The file names it in |
|---|---|
| The Site's URL (a new chat opens there) | `site.origin`, `site.homePath` when the app is not at `/`, and `site.homeQuery` when the URL must say more (the page's language, say) |
| The Site's Provider (a step may prefer another Provider than a step before it) | `site.provider` |
| The prompt box and how text goes into it | `composer.input`, `composer.clear`, `composer.insert`, `composer.attach` |
| Send | `composer.send` |
| The answer: its turns, its code blocks and their labels | `answer.turn`, `answer.userTurn`, `answer.code`, `answer.codeLabel` (and `answer.running`, `answer.done`, `answer.error`) |
| Whether the Account is signed in | `auth.signedIn`, `auth.signedOut`, `auth.loginPage`, `auth.challenge`, `auth.errorPage` |
| The model and the effort (Power) | `model.*`: the actions that open and close the menu, the list, each option, the selected one, the Power slider and its status |

The Procedures read the rendered answer, its text and its code blocks as the page shows them. They never press a Copy
button: what Copy puts on the clipboard is not what the page shows.

Everything else (modes, attachment chips, the Site's own clocks in `settings`, passive network signals, error rules,
what the Site puts over its page in `overlays`, the control tokens a Site leaks into its text, blocks a Site shows without their name) is in the schema, with a description of each key. Elements are ordered
candidates: the first that matches is used, and a later one that matches reports the earlier ones as drifted.

The answer clocks resolve in one order: an Account's own `timeouts` (`stable`, `answer`, `backstop`, `loadBackstop`), then the map's
`settings` (`answerStableMs`, `answerTimeoutMs`, `answerBackstopMs`, `loadBackstopMs`), then the Runtime's `TIMEOUT_DEFAULTS`. Only a setting the map's file itself sets counts (the rest is the driver's default, not the Site's word), and a 0 there is not a clock: an Account's 0 is refused, so the map's is skipped. A map's hash changed with this release because it now covers the `settings` the file sets.

## Changing a map

When a Site changed its page or its models, or a new Site is wanted, follow the skill
[`.agents/skills/site-map/SKILL.md`](../../../.agents/skills/site-map/SKILL.md). Its first tool is the checker,
`node packages/runtime-web/src/site-check.ts --map <file> --profile <dir>` ([src/site-check.ts](../src/site-check.ts)),
which says which bindings no longer hold on the live Site and prints a structure-only snapshot (class names kept) to repair from.

## Format version

A file declares its version in `schema` (`ui-map@1.x`); the schema lists the versions it accepts.
