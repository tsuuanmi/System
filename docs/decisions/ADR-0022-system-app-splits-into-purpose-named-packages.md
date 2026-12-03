---
id: ADR-0022
type: decision
status: proposed
date: 2026-12-01
summary: "`@system/app` splits into purpose-named packages after DSH's layout (a seam apart from its backends, a thin client apart from the server, data apart from code): workflows, bootstrap, doctor, host-process, cli, mcp-server, install and schedule; `app` keeps the startup row `system-app` and `bin/system`; no CLI contribution registry."
related: [ADR-0017, ADR-0001, ADR-0015, ADR-0016, ADR-0019, ADR-0020, ADR-0024]
---

# `@system/app` splits into purpose-named packages

Extends [ADR-0017](ADR-0017-plugin-boundaries-follow-dsh-seams.md) (two entries per package, no plugin-to-plugin
import). Amended by [ADR-0024](ADR-0024-no-system-app.md): `@system/app` is deleted; what it kept moves to cli and
`@system/test`. Proposed 2026-12-01 for Item split-0 (Intent `24f0828cc9a1`). The moves are Items split-1 to
split-8; this decision does not move code.

## Context

`@system/app` (about 3,500 lines of `src/`) holds eight unrelated things: the startup row, the Host process, the doctor,
the thin client and its CLI, the MCP server, bootstrap, the scheduled caller (`items.ts`, `schedule.ts`), install and
update (`bin/service.mjs`, `bin/update.mjs`, `release.ts`, `pending-install-check.ts`) and the bundled Workflow files.
A change to any of them selects the whole package's unit tests
([ADR-0021](ADR-0021-checks-by-affected-package-and-milestone-branches.md)) and the package is a hub of its own.
DeepSeek Harness's `packages/README.md` splits by purpose: a seam apart from its
backends, an SDK client apart from the server, data apart from code. The Charter's philosophy 11 (stay changeable)
asks for the same.

## Decision

1. **Packages and what each owns.** Names are purpose names; none is "utils" or "common".

   | Package | Kind | Owns (from `packages/app` today) |
   |---|---|---|
   | `@system/workflows` | data, no code (`files` lists the YAML) | the Workflow files of `workflows/` and their README |
   | `@system/bootstrap` | library, no Cordis entry | `src/bootstrap.ts`, `src/bootstrap-plan.ts` and their tests; imports `@system/verifiers` through its exports |
   | `@system/doctor` | Cordis row | `src/doctor.ts`, `src/store-check.ts`, `probeStorage` and `profileProblem` of `src/index.ts` |
   | `@system/host-process` | Cordis row | `runHost`, the services the Host serves, `workersView`, `releaseHolds`, `buildHostProgram` (`system host`) |
   | `@system/cli` | thin client, no DSH boot | `src/cli.ts` `buildProgram`, `src/client.ts`, `src/remote.ts`, `src/io.ts` |
   | `@system/mcp-server` | thin client, no DSH boot | `src/mcp.ts`, `bin/mcp-front.mjs` |
   | `@system/install` | library plus scripts | `bin/service.mjs`, `bin/update.mjs` (and their `.d.mts`), `src/release.ts`, `src/pending-install-check.ts` |
   | `@system/schedule` | library | `src/items.ts`, `src/schedule.ts` |
   | `@system/app` | Cordis row | the startup row `system-app` (`name`, `inject`, `Config`, `apply`: reads the launcher's arguments, dispatches `doctor` and `host` to their rows, exits through `ctx.appExit`) and `bin/system` |

2. **`@system/app` stays the entry of the launcher.** `packages/app/bin/system` keeps its path: the launcher of
   lay-2 and `releaseEntry` run that path, so it moves in no release before one whose updater knows another. The
   smoke tests stay in `packages/app/smoke`: they drive the whole `system` through a real Host and belong to no one
   package.
3. **The thin client does not boot DSH.** `@system/cli` and `@system/mcp-server` import the Host protocol and operation
   table through `@system/host-protocol` and `@system/work/contract`, never a row's entry (ADR-0017 decision 3), so
   `bin/system` loads them without starting DSH as `lib/client.js` does today.
4. **The doctor reads the row list from the Loader.** `@system/doctor` lists the mounted rows from the running Loader
   (or DSH's `host/plugin-inventory`), not from the hand-kept `ROWS` of `src/doctor.ts`, so adding a row to
   `packages/bundle/cordis.patch.yml` needs no second edit; `required` comes from the row's own declaration.
5. **No CLI contribution registry.** DSH has none (a command is a `cmdline` registration of one row). A row
   contributing `system` subcommands is added only when a third row needs it; until then `@system/cli` names the
   operations it calls.
6. **Order.** `@system/workflows` first (data, no importers), then `bootstrap`, `doctor`, `host-process`, `cli` and
   `mcp-server`, `install`, `schedule`. A path an installed release's updater reads (`bin/service.mjs`,
   `bin/update.mjs`, the Workflows) moves only in a release after one whose updater knows the new path (lay-3);
   `releaseWorkflow` looks in the new place first, then the old one, for that release.
7. **Each package follows ADR-0017**: `Config` and `inject` for a row, `./contract` for what others import, a
   README, and an entry in `packages/README.md`.

## Alternatives considered

- **Leave `@system/app` whole.** Costs nothing now, but every change reruns the eight areas' tests and keeps the hub.
- **A contribution registry for CLI commands.** Rejected: DSH has none, and two rows (`doctor`, `host`) do not need it.
- **One package for the thin client (`cli` plus `mcp-server`).** Rejected: the MCP front restarts itself on a moved
  `current` link and ships as its own script; the CLI does not.

## Consequences

- Each move is an Item keeping its tests; the unit-check selection by package
  ([ADR-0021](ADR-0021-checks-by-affected-package-and-milestone-branches.md)) gets finer.
- Gate paths move with them (`.system/checks.yaml`, Workflow files): those Items are held for the Operator.
- Acceptance does not mean the code follows yet.
