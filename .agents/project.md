# Project profile

Rules live in [AGENTS.md](../AGENTS.md).

## Commands

From the root.

| Purpose | Command |
|---|---|
| Toolchain | `nvm use` for the Node of `.nvmrc`; `corepack enable` once, for the pinned pnpm |
| Setup | `pnpm install --frozen-lockfile` |
| Typecheck | `pnpm typecheck`. No build |
| Format, lint | `pnpm format` writes the format of every source; `pnpm lint` fails on another format or a finding. Both are [Biome](https://biomejs.dev), set in [`biome.json`](../biome.json) |
| One test | `node --test [--test-name-pattern '<name>'] <file>` |
| Affected tests | `tests=$(node scripts/tests.ts) && echo "$tests" \| xargs -r node --test`; it also takes changed files. It [can miss a file](../scripts/tests.ts) |
| Full checks | `pnpm check` ([what it runs](../docs/architecture/development-phase.md#the-full-set-of-checks)); `pnpm test` runs every test. They need `python3`, `bwrap`, git 2.38 or later and a user that is not root |
| Docs checks | `python3 scripts/docs.py check` and `python3 scripts/docs.py impact origin/dev`; [CI](../docs/operations/work-and-clients.md#start-ci) runs both |
| Stack upgrades | By a Task: `pnpm outdated -r`, then the catalog of `pnpm-workspace.yaml`; [for DSH](../docs/architecture/development-phase.md#dsh-and-cordis) |
| Boot a Host | `SYSTEM_HOME=$(mktemp -d) pnpm host check`; without `SYSTEM_HOME` it is the operator's Host home |
| Serve and call a Host | `pnpm host serve`, then `pnpm --silent system <operation>` with the same `SYSTEM_HOME` |
| The installed Host | `system <operation>` from any directory. `system update` [moves it](../docs/operations/update.md); never update or restart it to try a change |

Share no compile cache of the tests, `node_modules/.cache/compile`, between checkouts: it is a path from one Check to the next.

## Where tests live

- `packages/<package>/tests/*.test.ts`. What starts a Host in a temporary home is in [process.ts](../packages/host/tests/support/process.ts), a wait for a condition in [wait.ts](../packages/host/tests/support/wait.ts), the whole path of a Work in [work.test.ts](../packages/host/tests/work.test.ts). The real agents run in [real-cli.test.ts](../packages/runtime/tests/real-cli.test.ts), on request.
- Shared stand-ins: the agent CLI `packages/runtime/tests/fixtures/fake-claude.mjs`, the MCP client `packages/mcp/tests/support/client.ts`, `gh` and `ssh` in `packages/work/tests/fixtures/`.
- A slow test of a file whose tests share the environment, the clock or a Host runs beside the others in a process of its own: declare it with the `it` of [solo.ts](../packages/work/tests/support/solo.ts), at most four at once with the rest of the file.

## Evidence map

| Claim | Evidence |
|---|---|
| The Check passes on a commit | The Host's Check Verdict names it, `pnpm check` exits 0 on a clean tree at it, or the `check` run of the pull request is green for it |
| A Work ran, and how it ended | `pnpm --silent system work show --work <id>`: `status`, the `check` result with its `subject` commit, `integration` |
| The Host boots; a plugin is mounted or disabled | `pnpm host check` exits 0 and its JSON has `"ready": true` and the `state` of each row; never the Profile file |
| Which code a Host runs | `root` in `system host status`, not `~/.system/current` |
| Merged into `dev` | `git merge-base --is-ancestor` with the squash commit of `gh pr view <number> --json state,mergeCommit`, not the head |
| A change at a boundary with the outside works: an agent CLI, the machine's processes, the git host, the update path | One real run on a Host with its own `SYSTEM_HOME`, its output in the pull request; no stand-in |
| A commit is fit to release | A Host booted from it on its own `SYSTEM_HOME` carried one Work on each enabled Runtime that a scratch Host takes; the release question names each other one as not tested ([steps](../docs/operations/rehearse-a-release.md)). When the update path changed: `system update` and the way back ran on a scratch home |

## Escaped faults

A change that mends a fault that reached `dev` names in its summary the pull request that brought it in, or "not known". A change passed after its merge when a reader finds no important fault it caused within 7 days; unread, there is no verdict.

## The run on macOS

`.github/workflows/macos.yml` runs the typecheck and every test once a day on `dev`, and by hand, only while the file is on `main`. No merge requires it.

- **By hand:** `gh workflow run macos.yml --ref dev` tests the head of `dev`; `gh run list --workflow macos.yml` finds it. For an older commit, push a branch `release/<description>` at it for `--ref`, and delete it after the run. Never name the branch of a pull request: a run that got no runner holds its merge.
- **The daily run** is listed under the head of `main`; its checkout step prints the tested commit.
- **No runner:** a `cancelled` run with "The job was not acquired by Runner of type hosted" in `gh run view <run>` tested nothing: `gh run rerun <run>`.

## Rules

- A Host test never uses the default Host home: it passes `SYSTEM_HOME`.
- A test that can hang gets a bound that fails it, as `spawnSync`'s `timeout` does in the boot tests.
- A stand-in refuses what the real program refuses.
- A passing run covers only what it selected: `node --test` exits 0 when its pattern matches no file, so read the count of tests, and see that a check you rely on was selected for that event and those paths.
- A test meets what the code meets on a real machine. A change that deletes a test, skips it, loosens it or runs it in an isolation that hides the machine says so, and a review names each such test.
- These guards stay even where they overlap, each with one test through the real Host: the Check gating integration, the sandbox of the Worker and of the Check, one Work per request, and the Host home.
