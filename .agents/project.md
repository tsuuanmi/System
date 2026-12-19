# Project profile

Read by the `test` and `verify` skills of the [craft](https://github.com/tsuuanmi/craft) plugin. Rules live in [AGENTS.md](../AGENTS.md); this file holds commands and where things are. Every command below was run on 2026-12-19.

## Commands

From the repository root.

| Purpose | Command |
|---|---|
| Toolchain | Node 24, the line `.nvmrc` names (`nvm use`); the shell's default Node may be older. `corepack enable` once, for the pinned pnpm |
| Setup | `pnpm install --frozen-lockfile` |
| Build | None: Node runs the TypeScript sources. `pnpm typecheck` is the compile check |
| One test | `node --test [--test-name-pattern '<name>'] <file>` |
| Affected tests | The test files of each package you changed: `node --test "packages/<package>/tests/*.test.ts"` |
| Full checks | `pnpm check` (typecheck, then every test), about 10 seconds. CI runs the same command: `.github/workflows/check.yml` |
| Typecheck, lint | `pnpm typecheck`; no linter yet |
| Docs checks | `python3 scripts/docs.py check`, `python3 scripts/docs.py sync --check`, `python3 scripts/docs.py impact origin/dev`. CI runs them on a pull request that touches documents: `.github/workflows/docs.yml` |
| Stack upgrades | Dependabot proposes new versions as pull requests to `dev` (`.github/dependabot.yml`, active once `main` holds it); the Check qualifies each one |
| Boot a Host | `SYSTEM_HOME=$(mktemp -d) pnpm host check` for a throwaway one; without `SYSTEM_HOME` it is the operator's Host home, `~/.system` |

## Where tests live

- `packages/<package>/tests/*.test.ts`, beside the package they test, run with `node:test`.
- A test that needs a Host boots a real one through `packages/host/bin/host.ts` in its own temporary home ([boot.test.ts](../packages/host/tests/boot.test.ts) has the helper). It asserts the exit code and the JSON on stdout.
- Shared fakes: none yet. The first one gets a single home under `packages/<package>/tests/support/`.

## Evidence map

| Claim | Evidence |
|---|---|
| The Check passes on a commit | `pnpm check` exits 0 on a clean tree at that commit, or the `check` run of the pull request is green for that commit |
| The Host boots | `pnpm host check` exits 0 and its JSON has `"ready": true`; a row's state is read from that report, never from the Profile file |
| A plugin is mounted, or disabled | The same report: `"state": "mounted"` or `"disabled"` |
| Merged into `dev` | After `git fetch`: `git merge-base --is-ancestor <commit> origin/dev` |
| A stack version is in use | `pnpm-lock.yaml`, or `pnpm why <package>` |

## Rules

- A Host test never uses the default Host home: it passes `SYSTEM_HOME`.
- A test that can hang gets a bound that fails it, as `spawnSync`'s `timeout` does in the boot tests.
