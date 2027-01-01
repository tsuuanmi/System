---
summary: Which controls are on and off, what the one Check runs, when it counts as full, and the traps of the framework
---
# The Development phase

One Check gates integration. Every control that protects nothing yet is off, with the event that turns it on.

## What is on and off

| Control | Now | Turned on |
| --- | --- | --- |
| `checks`: one Check for each workspace | On; without a pass nothing is integrated | It is the [full set](#the-full-set-of-checks) once [its condition](#the-condition) holds |
| `verifiers`: quotations, and the limits of a case | On | It does not judge whether a quotation supports the claim |
| `sandbox` of `checks` and of the rows whose Workers run commands | Off by default; [a Host may turn it on](../operations/turn-on-the-sandbox.md) | After `verifiers`, before the full set |
| The framework's own `sandbox` row | Off | No event asks for it |
| Operator Approval of an operation | Off: each runs when it is called | Before other outside effects or sensitive Work |
| A [process namespace](../../packages/runtime/docs/confinement.md#the-process-namespace) for each Attempt, Check and command of a case | Always on; a Host that cannot make one does not start | It separates processes, not files or the network |

- **Only approved workspaces without sensitive data.** With the sandbox off, a Worker's commands and the Check have the Operator's disk, home, logins and network. With it on, most of the disk stays readable. Before sensitive Work, turn it on and prove the isolation there.
- **Two outside effects without a question each time:** the Host publishes a candidate that passed as a draft to the destination the workspace names, and its own comments there; and it puts the answers of `investigate` as new files into the folder that [`results`](../operations/add-a-project.md#get-the-answers-as-files) of the workspace names. Listing that folder in the settings is the Operator's yes to these files.
- **A paid API needs a budget of the Operator**; none is set. The terms of a free tier are read before its Account is listed. No service that fronts several Providers carries a turn.
- **A passing Check is no acceptance.** A result without a Verdict is unverified, and accepting it by hand never records missing evidence as a pass.

## The full set of Checks

All in the one command `pnpm check`: `docs.py check`; the lint of [`biome.json`](../../biome.json); the typecheck; every test, but those a run skips, such as a real agent, which costs money, or one whose platform or program is not there; the test of the package layers; the test that opens the store of the previous release.

Outside stay `docs.py impact`, a CI job for pull requests; the rehearsal with real Accounts, a [step of a release](../../.agents/skills/release/SKILL.md#3-rehearse-that-commit); and the [tests on macOS](../../.agents/project.md#the-run-on-macos), once a day and before a release.

### Tests of documents

When every file that differs from the common ancestor with `origin/dev` is Markdown, `pnpm check` runs only the tests that [`scripts/tests.ts`](../../scripts/tests.ts) names for them; in every other case, also when no file differs or the choice fails, all. Its line `tests:` says which. [CI](../operations/work-and-clients.md#start-ci) runs every test.

## The condition

The full set counts as on when all three hold:

1. The `verifiers` row is enabled.
2. `sandbox` is on for every Worker that changes repositories and for the Check. The commands of an [operations case](../../packages/verification/docs/operations.md) run outside it.
3. It is proven in the target environment: a real Worker of each kind carried a `development` Work to a passing Check with it on, and each of these, tried from a Worker's command and from the Check, fails:
   - reading the Host home, but for [the git directory that Codex can read](../../packages/runtime/docs/confinement.md#the-git-directory), or any of [the hidden logins](../../packages/runtime/docs/confinement.md#the-logins-that-are-hidden);
   - leaving a file outside the checkout, the temporary directories and [what was opened for it](../../packages/runtime/docs/confinement.md);
   - connecting to the socket of the machine's container daemon, which gives control of the machine;
   - from a Worker's command only: sending a press to the [dashboard](../../packages/ui/README.md). A Check reaches the network unless its row has [`network: false`](../../packages/verification/README.md#settings).

Each platform is proven by itself, and a pass on one says nothing of another: the exact transport, isolation, denial, containment of credentials, safe interruption and cleanup, with a safe offline case that must be refused.

A [stable release](../requirements/requirements.md#a-stable-release) has all of this on. It needs neither the framework's `sandbox` row nor Operator Approval.

## DSH and Cordis

System uses DSH as a library of plugins on Cordis. Facts come from the installed packages, never from memory: the `README.md`, `lib/types/` and `src/` of the package, found from the System package that depends on it:

```sh
node -p "require('node:path').dirname(require.resolve('@deepseek-ai/dsh-app-boot/package.json', { paths: ['packages/host'] }))"
```

When reading does not settle it, boot a tree such as `packages/*/tests/cordis.yml` in a temporary home. The traps:

- A file that augments Cordis (`declare module '@deepseek-ai/cordis'`) must also import from it, or the declaration replaces the module.
- A patch entry's `config` replaces the row's whole config.
- A bare row name is resolved from the `node_modules` beside the configuration file: add a row and its package to `packages/host` together.
- `ctx.storageDomain.open` is asynchronous and fails when a stored record does not fit the schema.
- `dsh-storage-sqlite` has no `busy_timeout`: patch it before a second process writes to the store.
- The policy of `dsh-sandbox-local` cannot hide a path, pin one read-only or allow one writable file: patch it before the `sandbox` row is enabled.

**To raise a version**, change the catalog, install, read the diff of each package's `README.md` and `lib/types/` for what System calls, delete here what the new version mends, and run the [checks of a change](../../.agents/skills/development/SKILL.md#2-fast-checks-then-the-check).
