# scripts

Scripts that the checks ([`.system/checks.yaml`](../.system/checks.yaml)), the git
hooks, the install or a systemd unit run by path. This README does not list them:
the header of each file says what it does.

- **A path here is an interface.** [bootstrap-plan.ts](../packages/bootstrap/src/bootstrap-plan.ts),
  `.system/checks.yaml`, [.github/workflows/docs.yml](../.github/workflows/docs.yml)
  and `packages/bundle` name files in this directory, and an installed release or a
  unit file may too. Moving or renaming one changes those; a new script is added
  with the caller that runs it.
- **The pre-push hook** is `scripts/hooks/pre-push`. Enable it once per clone with
  `git config core.hooksPath scripts/hooks`; skip it once with `git push --no-verify`.
  It runs docs, STATUS, typecheck, `scripts/unit-affected.ts`, which runs the tests of the
  packages affected since `origin/dev` (all when it is missing), and `scripts/lint-affected.ts` on the same selection.
- **`scripts/unit-affected.ts`** is the `unit` check of `.system/checks.yaml`: it selects the packages changed
  since `$SYSTEM_CHECK_BASE` and those that depend on them (every package for a root file), prints them and runs
  their tests in one `node --test` as the `test` script does (both read the exclusions from `scripts/test-sets.json` through `scripts/test-sets.ts`, which also gives the `smoke`, `smoke:full` and `test:web` scripts their files). **`scripts/lint-affected.ts`**, the `lint` check, runs
  eslint on the same selection; both select with `scripts/affected.ts`.
- **`scripts/mcp-client-probe.mjs`** is a hand-run probe, not a check: a client under test starts it (`claude mcp add`) and the log it writes shows whether the client sends the MCP Tasks extension, declares elicitation (form, url) and answers a form elicitation inside a plain `tools/call` (`probe_confirm`).
- **`scripts/*.ts` run by Node's type stripping** (`node scripts/<file>.ts`): no build
  step, so they use erasable TypeScript syntax only (no enums, no parameter
  properties) and import with explicit extensions.
