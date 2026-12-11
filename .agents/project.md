# Project profile

Read by the `test` and `verify` skills of the [craft](https://github.com/tsuuanmi/craft) plugin. The rules are in [AGENTS.md](../AGENTS.md) ("Fast, testable feedback", "No petty failures", "Required verification"); this file holds commands and where things are.

## Commands

From the repository root.

| Purpose | Command |
|---|---|
| Toolchain | `export PATH="$(node scripts/node-bin.ts .):$PATH"` (the shell's default Node is older than `engines.node`) |
| Setup | `corepack pnpm install --frozen-lockfile` |
| Build | `corepack pnpm build`. A test imports its own package's `../src/*.ts`, but every other `@system/*` from its built `lib`: rebuild after changing a package another package's test reads |
| One test | `SYSTEM_NO_BROWSER=1 node --import ./packages/test/support/clean-git-env.mjs --test [--test-name-pattern '<name>'] <file>` |
| Affected tests | `node scripts/unit-affected.ts --base origin/dev` (`--list` prints the packages); `corepack pnpm test:tools` when `scripts/` changed; the smoke files of the surface you changed |
| Full checks | [`.system/checks.yaml`](../.system/checks.yaml), each check with `SYSTEM_CHECK_BASE=<base>`; `corepack pnpm check` runs every test set |
| Typecheck, lint | `corepack pnpm typecheck`; `node scripts/lint-affected.ts --base origin/dev` |
| Docs checks | `python3 scripts/docs.py check`, `python3 scripts/docs.py sync --check`, `python3 scripts/docs.py impact <base>` |

`<base>` is `git merge-base HEAD origin/dev` after `git fetch`, or a Task's base.

## Where tests live

- `packages/test/smoke/`: needs a booted profile and the real `system` CLI. A new CLI command or MCP tool always gets one. Which set runs a file: [smoke README](../packages/test/smoke/README.md).
- `scripts/tests/`: tools under `scripts/` that need no booted profile.
- `packages/<package>/tests/`: everything else, beside the tests of the file you change.
- Shared fakes (Workers, CLIs, GitHub, in-memory stores, throwaway `DSH_HOME`): [packages/test/support](../packages/test/support/README.md); a second copy in a test file is a defect.
- A test file's header names the Item, gate or Escaped defect it guards.

## Evidence map

| Claim | Evidence |
|---|---|
| The checks pass on a commit | `task=$(system task new --repo . --ref <commit> --against <base> --text 'check <commit>')`, `system work submit --workflow checks --input "$task"`, then `system work show <work>` ends `pass`. A check that fails on the base too is `inconclusive`, not a pass ([recovery](../docs/operations/recovery.md#a-check-the-base-fails-too)) |
| A Work succeeded | `system work show <id>`: status `succeeded`, and the `integrate.checks` verdict names the change Artifact you mean |
| Merged into `dev` | after `git fetch`: `git merge-base --is-ancestor <commit> origin/dev` |
| An Item is done | `system status --json --item <id>`: state `done` (the checkout's STATUS.md marks lag `origin/dev`) |
| Released, live | `readlink ~/.system/current` names `releases/<commit>` at or after your commit, and `system doctor --json` has `ok` and `host.answering` true; the checkout's build never reaches the live Host ([install and update](../docs/operations/install-and-update.md)) |
| A plugin is active | Runtime inspection of the running Host, never its configuration |

## Rules

- An Escaped defect is recorded with `system defect add <item-or-commit>`; its guard follows the Guardrail rule of [packages/workflows/README.md](../packages/workflows/README.md).
- A System Worker follows its Workflow's instructions first ([develop.yaml](../packages/workflows/develop.yaml)): it runs the tests of the files it changes, build and typecheck, and leaves the full checks to the `integrate.checks` step.
