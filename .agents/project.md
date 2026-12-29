# Project profile

Read by the [`test`](skills/test/SKILL.md) and [`verify`](skills/verify/SKILL.md) skills. Rules live in [AGENTS.md](../AGENTS.md); this file holds commands and where things are. Every command below was run on 2026-12-19, that of the affected tests on 2026-12-25, except those of [the run on macOS](#the-run-on-macos), which need its workflow on `main`.

## Commands

From the repository root.

| Purpose | Command |
|---|---|
| Toolchain | Node 24, the line `.nvmrc` names (`nvm use`); the shell's default Node may be older. `corepack enable` once, for the pinned pnpm |
| Setup | `pnpm install --frozen-lockfile` |
| Build | None: Node runs the TypeScript sources. `pnpm typecheck` is the compile check |
| One test | `node --test [--test-name-pattern '<name>'] <file>` |
| Affected tests | `tests=$(node scripts/tests.ts) && echo "$tests" \| xargs -r node --test`; [the script](../scripts/tests.ts) takes changed files as arguments too. The choice can miss a file: the header of the script says which, and CI runs every test |
| Full checks | `pnpm check` (the documentation check, the lint, the typecheck, then the tests: [every one, or fewer for documents alone](../docs/architecture/component-boundaries.md#tests-of-documents)). `pnpm test` runs every test. It needs `python3`, `bwrap`, git 2.41 or later for the tests of [`packages/git`](../packages/git/README.md#tests), and a user that is not root, as the Host runs: root can read the environment of a process that hides it, so `packages/work/tests/processes.test.ts` fails under root (seen in a cloud container on 2026-12-21). CI runs the parts of the same command in jobs of their own, every test in one of four shards, and `check` stands for all of them: `.github/workflows/check.yml`. One shard by hand: the step of that file that sets `slow`, with the number of the shard in place of `${{ matrix.shard }}` |
| Compile cache of the tests | `pnpm test`, and so `pnpm check`, gives Node a [compile cache](https://nodejs.org/docs/latest-v24.x/api/module.html#module-compile-cache) in `node_modules/.cache/compile` of the checkout, so the programs that the tests start compile each module once. Node compiles a changed file again. Each checkout has its own: a shared one would be a path from one Check to the next, as [the cache of a contained Check](../packages/verification/README.md#what-a-repositorys-check-needs-from-the-operator) is. The shards of CI have the same one, new in each job. `node --test` by hand has none, unless `NODE_COMPILE_CACHE` names an absolute path. It can be deleted at any time |
| Typecheck | `pnpm typecheck` |
| Format, lint | `pnpm format` writes the format of every source; `pnpm lint` fails on a file of another format or a finding. Both are [Biome](https://biomejs.dev), set in [`biome.json`](../biome.json), which names the files and the rules that are off |
| Tests on macOS | `gh workflow run macos.yml --ref dev` tests the head of `dev` at that moment; `gh run list --workflow macos.yml` lists the runs: [how to read one](#the-run-on-macos) |
| Docs checks | `python3 scripts/docs.py check`, `python3 scripts/docs.py sync --check`, `python3 scripts/docs.py impact origin/dev`. `pnpm check` runs the first two (`node --run docs`). CI runs all three on a pull request that touches documents: `.github/workflows/docs.yml` |
| Stack upgrades | By a Task, when there is a reason: `pnpm outdated -r` lists what is behind, the catalog of `pnpm-workspace.yaml` is where a version is raised, and the Check qualifies the raise. A DSH raise follows [Raising a version](../docs/architecture/dsh-and-cordis.md#raising-a-version). `@types/node` follows the Node major the stack runs |
| Boot a Host | `SYSTEM_HOME=$(mktemp -d) pnpm host check` for a throwaway one; without `SYSTEM_HOME` it is the operator's Host home, `~/.system` |
| Serve and call a Host | `pnpm host serve`, then `pnpm --silent system <operation>` with the same `SYSTEM_HOME`; `pnpm system help` lists the operations |
| The installed Host | `system <operation>` calls it from any directory; `system update [--to <commit>]` moves it to a release ([setup guide](../docs/operations/setup.md#update-and-go-back)). Never run an update or a restart to try a change: boot a checkout on its own `SYSTEM_HOME` |

## Where tests live

- `packages/<package>/tests/*.test.ts`, beside the package they test, run with `node:test`.
- A test that needs a Host boots a real one through `packages/host/bin/host.ts` in its own temporary home ([boot.test.ts](../packages/host/tests/boot.test.ts) has the helper). It asserts the exit code and the JSON on stdout.
- The whole path of a Work is [work.test.ts](../packages/host/tests/work.test.ts): a real `host serve`, the real MCP server and command line, the real Check runner, and a stand-in for the `claude` CLI.
- Shared stand-ins, each with one home: the `claude` CLI is `packages/runtime/tests/fixtures/fake-claude.mjs` (a line `FAKE {json}` in the structured Task’s `goal` tells it what to do; change plans report criteria with evidence); the MCP test client is `packages/mcp/tests/support/client.ts`; the GitHub CLI is `packages/work/tests/fixtures/gh.mjs`, with a temporary bare remote and no network (`gate`, `reports` and `ui` have their own: `tests/fixtures/gh.ts` of the first two, `packages/ui/tests/support/approve-gh.ts`); the `ssh` client is `packages/work/tests/fixtures/ssh.mjs`, which runs the real command line in another home of this machine.

## Evidence map

| Claim | Evidence |
|---|---|
| The tests pass on a Worker's change | The affected tests, the lint and the typecheck exit 0 on the final tree. The whole Check is the Host's |
| The Check passes on a commit | The Host's Check Verdict names that commit, `pnpm check` exits 0 on a clean tree at it, or the `check` run of the pull request is green for that commit |
| The tests pass on macOS on a commit | The `macos` run started by hand on that commit is green: [how to read it](#the-run-on-macos) |
| A Work ran, and how it ended | `pnpm --silent system work show --work <id>` on the Host that holds it: `status`, the `check` result with its `subject` commit, and `integration` |
| The Host boots | `pnpm host check` exits 0 and its JSON has `"ready": true`; a row's state is read from that report, never from the Profile file |
| Which code a Host runs | `root` in `system host status`: a checkout, or `<home>/releases/<commit>` for the install. `readlink ~/.system/current` only says what the next start runs |
| A plugin is mounted, or disabled | The same report: `"state": "mounted"` or `"disabled"` |
| Merged into `dev` | After `git fetch`: `git merge-base --is-ancestor <commit> origin/dev`, with the squash commit that `gh pr view <number> --json state,mergeCommit` gives. The head of a pull request is not in `dev` after its squash merge |
| A stack version is in use | `pnpm-lock.yaml`, or `pnpm why <package>` |
| A change at a boundary with the outside works: an agent CLI, the processes of the machine, the git host, the update path | One real run on a Host booted on its own `SYSTEM_HOME`, with its output in the pull request. A test with a stand-in is not this evidence |
| A commit is fit to release | A Host booted from that commit on its own `SYSTEM_HOME` carried one Work on each enabled Runtime that a scratch Host takes, and the release question names each other one as not tested ([steps](../docs/operations/recovery-and-releases.md#rehearse-a-release-on-a-machine)). When the update path changed: `system update` and the way back ran on a scratch home |

## Escaped faults

A fault that reached `dev` is recorded in the summary of the change that mends it: a Worker's final message, or What changes
in the body of a pull request made by a session. It names the pull request that brought the fault in, found with `git log`
or `git blame`, or says "not known". There is no other list.

## The run on macOS

`.github/workflows/macos.yml` runs the typecheck and every test file
on macOS 26: once a day on `dev`, and by hand. It is no required check. GitHub starts it,
either way, only while the file is on `main`, the default branch.

- **By hand** the run belongs to the commit it tested:
  `gh run list --workflow macos.yml --event workflow_dispatch --commit <full hash>`. `--ref` takes a branch or a tag, no
  commit: when `dev` has moved past the commit you mean, push a branch `release/<description>` at it, name that, and delete it
  when the run has ended. Do not start it on the branch of a pull request: a run there that got no runner holds the merge.
- **The daily run** is listed under the head of `main`, though it tested `dev`: its checkout step prints the commit.
- **No runner.** A run that is `cancelled` with "The job was not acquired by Runner of type hosted" in
  `gh run view <run>` tested nothing: it is not a failure and not a pass. Start it again with `gh run rerun <run>`; for a
  daily run the next day's is enough. A run that reached its time limit can also read `cancelled`, without that line: that one
  is looked into.

## Rules

- A Host test never uses the default Host home: it passes `SYSTEM_HOME`.
- A test that can hang gets a bound that fails it, as `spawnSync`'s `timeout` does in the boot tests.
- A stand-in refuses what the real program refuses.
- A passing run covers only what it selected: `node --test` exits 0 when its pattern matches no file, so read the count of tests, and see that a check you rely on was selected for that event and those paths.
- A test meets what the code meets on a real machine. A change that deletes a test, skips it, loosens it or runs it in an isolation that hides the machine says so, and a review names each such test.
