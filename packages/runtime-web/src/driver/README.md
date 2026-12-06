# The page logic (`src/driver`)

- [procedures.ts](procedures.ts) — the generic Procedures (WW2-ii): fixed control flow over the engine, bound to a Site by its map; no Site name and no id in it. `selectModel(name)` chooses a model of the Site's menu by its name, verified by reading the selection back.
- [diagnostics.ts](diagnostics.ts) — what a page shows, as structure only, for a failure nobody watched.
- [ui-ops/](ui-ops) — System 1's UI engine: map loading, resolution, actions and their postconditions, answers, drift evidence.
- [core/](core) — `ProviderError`, the map's content address and `sleep`, from System 1's provider-core and libs.
- [index.ts](index.ts) — the package's public interface: what the Runtime imports, and no more.

## The bindings

The Procedures read the ids of a map's states, actions and elements from its explicit sections, never from a name written in code: `site`, `modes`, `answer` and `attach`, and `auth` (the states of the page), `composer` (the input, and the actions that clear, insert, attach and send) and `model` (the model menu and the Power slider). A key a map leaves out is the conventional id; a key it names must be defined, or the map is refused. [ui-map.v1.json](../../ui/ui-map.v1.json) describes each key; `bindings(map)` lists every id the Procedures use with its role, whether it is required and whether the map defines it, and `bindingProblems(map)` is what a map still lacks.

See the [package README](../../README.md#the-page-logic-and-its-origin) for where the page logic came from.
