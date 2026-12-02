# UI engine

System 1's `packages/ui-ops/src`, [engine.ts](engine.ts) first: it resolves a
[map](map.ts) element to one visible match, runs an action and checks its
postcondition, evaluates states with the passive [network](network.ts)
observer. [answers.ts](answers.ts) reads an answer's text and links,
[outline.ts](outline.ts) describes a page as structure only (drift evidence),
[locate.ts](locate.ts) turns a candidate into a Locator and [site.ts](site.ts)
reads the shipped map once per process. System 1's `packages/ui-ops/README.md` (at the commit in the
[package README](../../README.md)) describes each in full.
