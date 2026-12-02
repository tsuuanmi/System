---
id: ADR-0024
type: decision
status: accepted
date: 2026-12-02
summary: "`@system/app` is deleted: `system` is the built entry `lib/bin.js` of `@system/cli`, declared in its package.json `bin` field and found only through it, and the `system-app` row lives in cli; `@system/test` holds the smoke suite, fake-workers and test-support; `@system/install` stays its own package; the root `bin` and `workflows` links go; compatibility is kept with the previous release only."
related: [ADR-0022, ADR-0017, ADR-0015, ADR-0019]
---

# No `@system/app`

Amends [ADR-0022](ADR-0022-system-app-splits-into-purpose-named-packages.md) decisions 1 and 2 (what `@system/app`
keeps) and the smoke suite's place. Settled by the operator on 2026-12-02 (Intent `207bc2d27ebf`).

## Context

After the split of ADR-0022, `@system/app` held three things: the startup row `system-app` (195 lines), the launcher
`packages/app/bin/system` (305 lines, mostly install and update logic that imports `@system/install`), and the smoke
suite (49 files). The launcher's path was hardcoded in the updater, the launcher text, the install check, the MCP front
and the upgrade rehearsal, so it could not move; the root links `bin` and `workflows` were kept for older releases'
updaters. No release older than the layout change is installed any more.

## Decision

1. **The entry is a package `bin`.** `system` is `packages/cli/src/bin.ts`, built to `lib/bin.js` and declared as
   `"bin": { "system": "./lib/bin.js" }` in `packages/cli/package.json` (npm's standard). Every place that runs
   `system` (updater, launcher, install check, MCP front, rehearsal, `install.sh`, test support) reads that field; none
   names a path. The `system-app` row moves to `packages/cli/src/row.ts`; cli may depend on doctor and host-process,
   neither of which depends on cli.
2. **`@system/install` stays a package.** `service.mjs` and `update.mjs` must run unbuilt, since they do the build, and
   `@system/host-process` uses install (the pending install check, the upgrade hold): inside cli, which now depends on
   host-process, that would be a cycle. cli owns the commands (`system update`, `system release prepare`); install owns
   how a Release is put on a machine.
3. **`@system/test` holds the "System work mechanism" tests:** the smoke suite (whole `system` through a real Host),
   the fake-workers plugin and test-support. The bundle depends on it because a DSH profile resolves plugins only from
   its bundle's dependencies; none of its rows is on unless a test patch inserts it.
4. **Two releases.** Release A adds the bin-field lookup and keeps `packages/app/bin/system` as a thin forwarder, so
   the running release's updater (which looks for that path) can install it. Release B deletes `packages/app`, the root
   `bin` and `workflows` links and the old-path lookups.
5. **Compatibility N-1.** A compatibility path serves the previous release only and says in a comment which release
   removes it.

## Consequences

- One fewer package; nothing hardcodes the entry's path, so it can move again by editing one `package.json`.
- The smoke suite, its fake Worker and the shared stand-ins have one home and one owner.
- An install more than one release behind must update through each release in turn.
- Standards considered: npm's `bin` field (adopted), a launcher shell script (rejected: a path every caller must know),
  keeping `app` as a shim (rejected: a package that only forwards).
