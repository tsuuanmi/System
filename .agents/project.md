# Project profile

Read by the [`test`](skills/test/SKILL.md) and [`verify`](skills/verify/SKILL.md) skills. Rules live in [AGENTS.md](../AGENTS.md); this file holds commands and where things are. Every command below was run on 2026-12-19.

## Commands

From the repository root.

| Purpose | Command |
|---|---|
| Toolchain | Node 24, the line `.nvmrc` names (`nvm use`); the shell's default Node may be older. `corepack enable` once, for the pinned pnpm |
| Setup | `pnpm install --frozen-lockfile` |
| Build | None: Node runs the TypeScript sources. `pnpm typecheck` is the compile check |
| One test | `node --test [--test-name-pattern '<name>'] <file>` |
| Affected tests | The test files of each package you changed, and of each package that uses what you changed: `node --test "packages/<package>/tests/*.test.ts"` |
| Full checks | `pnpm check` (the documentation check, the typecheck, then every test). It needs `python3`, `bwrap`, git 2.41 or later for the tests of [`packages/git`](../packages/git/README.md#tests), and a user that is not root, as the Host runs: root can read the environment of a process that hides it, so `packages/work/tests/processes.test.ts` fails under root (seen in a cloud container on 2026-12-21). CI runs the same command: `.github/workflows/check.yml` |
| Typecheck, lint | `pnpm typecheck`; no linter yet |
| Docs checks | `python3 scripts/docs.py check`, `python3 scripts/docs.py sync --check`, `python3 scripts/docs.py impact origin/dev`. `pnpm check` runs the first two (`node --run docs`). CI runs all three on a pull request that touches documents: `.github/workflows/docs.yml` |
| Stack upgrades | By a Task, when there is a reason: `pnpm outdated -r` lists what is behind, the catalog of `pnpm-workspace.yaml` is where a version is raised, and the Check qualifies the raise. A DSH raise goes through the `dsh-doc` skill. `@types/node` follows the Node major the stack runs |
| Boot a Host | `SYSTEM_HOME=$(mktemp -d) pnpm host check` for a throwaway one; without `SYSTEM_HOME` it is the operator's Host home, `~/.system` |
| Serve and call a Host | `pnpm host serve`, then `pnpm --silent system <operation>` with the same `SYSTEM_HOME`; `pnpm system help` lists the operations |
| The installed Host | `system <operation>` calls it from any directory; `system update [--to <commit>]` moves it to a release ([setup guide](../docs/operations/setup.md#update-and-go-back)). Never run an update or a restart to try a change: boot a checkout on its own `SYSTEM_HOME` |

## Where tests live

- `packages/<package>/tests/*.test.ts`, beside the package they test, run with `node:test`.
- A test that needs a Host boots a real one through `packages/host/bin/host.ts` in its own temporary home ([boot.test.ts](../packages/host/tests/boot.test.ts) has the helper). It asserts the exit code and the JSON on stdout.
- The whole path of a Work is [work.test.ts](../packages/host/tests/work.test.ts): a real `host serve`, the real MCP server and command line, the real Check runner, and a stand-in for the `claude` CLI.
- The test files of the Work Controller boot it in their own process, each on a home and repositories of its own, through `packages/work/tests/support/controller.ts`. Node runs test files side by side and the tests of one file in turn, so a long test goes in a file of its own.
- Shared stand-ins, each with one home: the `claude` CLI is `packages/runtime/tests/fixtures/fake-claude.mjs` (a line `FAKE {json}` in the structured Task’s `goal` tells it what to do; change plans report criteria with evidence); the MCP test client is `packages/mcp/tests/support/client.ts`; the GitHub CLI is `packages/work/tests/fixtures/gh.mjs`, with a temporary bare remote and no network; the `ssh` client is `packages/verification/tests/fixtures/ssh.mjs`, which runs the real command line in another home of this machine.

## Evidence map

| Claim | Evidence |
|---|---|
| The tests pass on a Worker's change | The affected tests and the typecheck exit 0 on the final tree. The whole Check is the Host's |
| The Check passes on a commit | The Host's Check Verdict names that commit, `pnpm check` exits 0 on a clean tree at it, or the `check` run of the pull request is green for that commit |
| A Work ran, and how it ended | `pnpm --silent system work show --work <id>` on the Host that holds it: `status`, the `check` result with its `subject` commit, and `integration` |
| The Host boots | `pnpm host check` exits 0 and its JSON has `"ready": true`; a row's state is read from that report, never from the Profile file |
| Which code a Host runs | `root` in `system host status`: a checkout, or `<home>/releases/<commit>` for the install. `readlink ~/.system/current` only says what the next start runs |
| A plugin is mounted, or disabled | The same report: `"state": "mounted"` or `"disabled"` |
| Merged into `dev` | After `git fetch`: `git merge-base --is-ancestor <commit> origin/dev` |
| A stack version is in use | `pnpm-lock.yaml`, or `pnpm why <package>` |
| A change at a boundary with the outside works: an agent CLI, the processes of the machine, the git host, the update path | One real run on a Host booted on its own `SYSTEM_HOME`, with its output in the pull request. A test with a stand-in is not this evidence |
| A commit is fit to release | A Host booted from that commit on its own `SYSTEM_HOME` carried one Work on each enabled Runtime ([steps](../docs/operations/recovery-and-releases.md#rehearse-a-release-on-a-machine)). When the update path changed: `system update` and the way back ran on a scratch home |

## Rules

- A Host test never uses the default Host home: it passes `SYSTEM_HOME`.
- A test that can hang gets a bound that fails it, as `spawnSync`'s `timeout` does in the boot tests.
- `Promise resolution is still pending but the event loop has already resolved` against a whole test file, under `Interrupted while running`, is what Node prints for a file that a signal stopped: a time limit passed. It does not say that a wake was lost.
- A stand-in refuses what the real program refuses.
- A passing run covers only what it selected: `node --test` exits 0 when its pattern matches no file, so read the count of tests, and see that a check you rely on was selected for that event and those paths.
- A test meets what the code meets on a real machine. A change that deletes a test, skips it, loosens it or runs it in an isolation that hides the machine says so, and a review names each such test.
