# UI engine

System 1's `packages/ui-ops/src`, [engine.ts](engine.ts) first: it resolves a
[map](map.ts) element to one visible match, runs an action and checks its
postcondition, evaluates states with the passive [network](network.ts)
observer. [map.ts](map.ts) loads and validates a map, fills the bindings it leaves out
and refuses a name it does not define; no map is layered over another. [answers.ts](answers.ts) reads an answer's text and links,
[outline.ts](outline.ts) describes a page as structure only (drift evidence) and
[locate.ts](locate.ts) turns a candidate into a Locator. The Site registry that reads a map once per process is [../../sites.ts](../../sites.ts).
System 1's `packages/ui-ops/README.md` (at the commit in the
[package README](../../README.md)) describes each in full.
