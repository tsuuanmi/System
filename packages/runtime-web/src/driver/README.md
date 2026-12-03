# The page logic (`src/driver`)

- [driver.ts](driver.ts) — `ChatGptWebDriver`: what is left of System 1's driver for the login and the recheck (`checkAuth`, `open`, `diagnostics`, the map); every element, action and state comes from [the map](../../ui/chatgpt.ui.yaml).
- [procedures.ts](procedures.ts) — the generic Procedures (WW2-ii): fixed control flow over the engine, bound to a Site by its map; no Site name in it.
- [ui-ops/](ui-ops) — System 1's UI engine: map loading, resolution, actions and their postconditions, answers, drift evidence.
- [core/](core) — `ProviderError`, the map's content address and `sleep`, from System 1's provider-core and libs.
- [index.ts](index.ts) — the package's public interface: what the Runtime imports, and no more.

See the [package README](../../README.md#the-page-logic-srcdriver-ui) for the source of each file and every difference from System 1.
