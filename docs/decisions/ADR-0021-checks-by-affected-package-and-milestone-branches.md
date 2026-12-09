---
id: ADR-0021
type: decision
status: accepted
date: 2026-11-29
summary: One unit check runs the packages selected by their files, their transitive @system dependencies and the root files, in one process; smoke on pull_request runs a fixed core set of 5 to 10 files and smoke-full the rest on the merge into dev and on release; the pre-push hook runs only the unit tests and lint of the packages affected since origin/dev; a Batch has a Batch branch m/<name> whose Works merge without re-check when the target moved only in paths their checks do not select, and one integration Work merges it into dev with the full tier.
related: [ADR-0014, ADR-0016, ADR-0015]
---

# Checks by affected package, a core smoke set and milestone branches

Amends [ADR-0014](ADR-0014-checks-in-tiers-by-event.md) decision 2. The moves are Items ckt-2 to ckt-8 in
[.system/items/](../../.system/items/); acceptance does not mean the code follows it yet.

## Context

Measured 2026-11-29: the 36 offline smoke files take 69 s wall, bounded by pending-install-check (41 s), mcp-update
(33 s) and publish-crash (30 s). A Host boot costs 2.4 s per file, so merging files would save little and lose the
parallelism. One `unit` check runs every package's tests for a change to any of them.

## Decision

1. **Unit by package, in one process.** The `unit` check runs `scripts/unit-affected.ts`. It selects the packages whose
   files, or whose `@system/*` dependencies (transitively), changed between `$SYSTEM_CHECK_BASE` and HEAD. It selects
   every package when the base is unset or a root file changed (`package.json`, `pnpm-lock.yaml`, `tsconfig.json`,
   `packages/test-support/**`, `packages/fake-workers/**`, `.system/**`; Markdown excepted; `packages/fakes/**`
   until rm-2 renamed it). Amended 2026-12-02: `packages/test-support/**` and `packages/fake-workers/**` are no longer
   root files. A test-support file selects the packages whose tests reach it by a static import scan (every package
   when the scan cannot tell); fake-workers is an ordinary package (scripts/affected.ts, which the `lint` check shares
   through scripts/lint-affected.ts). It runs their tests in one
   `node --test`, with the import, env and exclusions of the `test` script. It first ran as 12 generated
   `unit-<package>` checks (ckt-9); those ran one after another, so a change to `packages/work` took 227 s on
   2026-11-29 where the one `unit` check took 82 s, and they were replaced.
2. **Smoke in two sets.** `smoke` runs a fixed core set of 5 to 10 files on `pull_request`; `smoke-full` runs the
   other offline files on the merge into `dev` (`merge_group`) and on `release`. When the Work's files and the files
   the target changed since the Work's base are disjoint for every check that needs `install` or `build`, the merge
   queue runs no check on the merge, the checks before `install` (docs, statusmd, ratchets, secrets) included.
3. **Light pre-push.** The hook runs docs, statusmd, typecheck and the unit tests of the packages affected since
   `origin/dev` (every package when `origin/dev` is missing). DSH's lefthook pre-push runs typecheck only.
   Amended 2026-12-02: it also runs eslint on the same selection (scripts/lint-affected.ts), since a hand push skips the
   `pull_request` tier where `lint` runs; a one-package change lints in about 8 s where `eslint .` takes 17 s.
4. **Batch branches.** A Batch (GLOSSARY) has a Batch branch `m/<name>` cut from `dev`
   (named milestone branch before 2026-11-30; the `m/` prefix stays).
   - Its Works merge into it after their `pull_request` checks, with no re-check when the target moved only in
     paths the Work's checks do not select.
   - One integration Work merges `m/<name>` into `dev` with the full tier and conflict resolution, and names the
     Batch's Items when it fails.
5. **Tiers per event** (replaces the table of ADR-0014 decision 2):

   | Events | Checks |
   | --- | --- |
   | `pull_request`, `merge_group`, `release` | docs, statusmd, install, build, typecheck, unit |
   | `pull_request`, `release` | secrets, lint, smoke (core), web |
   | `merge_group`, `release` | smoke-full |
   | `release` only | upgrade, install-guide |

6. Standards considered: pnpm `--filter "...[<base>]"`, Nx and Turborepo affected, bors and GitHub merge queues, git
   integration branches, and DSH's CI (full suite in parallel jobs on a PR, an OS matrix after merge). The package
   selection reuses the `paths` globs of `.system/checks.yaml` rather than a new format.

## Trade-off

- **Given up:** a Work's `pull_request` run no longer covers the non-core smoke files; a defect only they catch is
  found on the merge into `dev` or at release, as ADR-0014 accepted for the heavy checks.
- **Gain:** a change to one leaf package runs its own tests, not the whole suite, in one process.
