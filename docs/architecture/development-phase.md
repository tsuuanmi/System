---
summary: What is on and off while System is being built, what the one Check runs, and when each control is turned on
related: ["[[docs/requirements/stability]]", "[[docs/architecture/component-boundaries]]", "[[docs/architecture/authority]]"]
---
# The Development phase

System is still being built. A full production gate would come before the first Work that could be tested; no gate would let a broken change become the next Work's base. So one Check gates integration, and every control that protects nothing yet is off, with the event that turns it on written here.

## What is on and off

| Control | Now | Turned on |
| --- | --- | --- |
| `checks`: one Check for each workspace | On, and a failure blocks integration | It is the [full set](#the-full-set-of-checks) once [its condition](#the-condition) holds |
| `verifiers`: quotations, and the limits of a case | On | It does not judge whether a quotation supports the claim |
| The setting `sandbox` of the rows whose Workers run commands, and of `checks` | Off by default; a Host may turn it on ([where](../requirements/stability.md#the-sandbox)) | After `verifiers`, before the full set |
| The framework's own `sandbox` row | Off | No event asks for it |
| Operator Approval of an operation | Off: each operation runs when it is called | Before other outside effects or sensitive Work are admitted |
| A [process namespace](../../packages/runtime/docs/process-namespace.md) for each Attempt, Check and command of a case | Always on, without a setting | It separates processes, not files or the network. A Host that cannot make one does not start |

"Off" is a setting of the Profile: the row stays and is not loaded.

**Only approved workspaces without sensitive data.** With the sandbox off, a Worker's commands and the Check have the Operator's own access to disk, home and network. The limit holds with it on too: [most of the disk stays readable](../operations/turn-on-the-sandbox.md). Before sensitive Work, turn it on and prove the isolation in the target environment.

**One outside effect without Approval**: the Host publishes a candidate that passed as a draft pull request to the destination the workspace names, and its own comments there. The Task holds nothing private by rule. A failed publishing changes no result.

**A passing Check is no acceptance.** It is evidence for its exact candidate. A result without a Verdict is unverified, and accepting it by hand never records missing evidence as a pass. Integration writes stay one at a time.

What is never enough by itself: the Host keeps its environment from Workers and the Check, and a Worker may not push. The Read and Edit tools of Claude Code are refused [some paths](../../packages/runtime/docs/confinement.md#with-the-sandbox-on-or-off), and its token is unset before each command. That is care, not a barrier: with the sandbox off a command can read the login files and the Host home.

## The full set of Checks

Six members, all in the one command `pnpm check`:

- the documentation check, `docs.py check`;
- the lint: the format of the sources and the rules of [`biome.json`](../../biome.json);
- the typecheck;
- every test, less those a run skips, such as the run of a real agent, which costs money, or one whose platform or program is not there;
- the test of the package layers;
- the test that opens the store of the previous release.

A new member joins as soon as it is ready. Outside stay what can change its answer for one commit, or cannot run each time: `docs.py impact`, a CI job on every pull request; the rehearsal with real Accounts, a [step of a release](../../.agents/skills/release/SKILL.md#3-rehearse-that-commit); and the [tests on macOS](../../.agents/project.md#the-run-on-macos), once a day and before a release.

### Tests of documents

When every file that differs from the common ancestor with `origin/dev` is Markdown, `pnpm check` runs only the tests that [`scripts/tests.ts`](../../scripts/tests.ts) names for them. In every other case, also when no file differs or the choice fails, it runs all. A line that begins with `tests:` says which it was ([`scripts/check-tests.ts`](../../scripts/check-tests.ts)). CI runs every test on every pull request.

## The condition

The full set counts as on when all three hold:

1. The `verifiers` row is enabled.
2. The `sandbox` setting is on for every Worker that changes repositories and for the Check. The commands of an [engineering case](../../packages/verification/docs/engineering.md) run outside it, so the Host [refuses that Workflow from another machine](../../packages/host/docs/other-machines.md).
3. It is proven in the target environment: a real Worker of each kind carried a `development` Work to a passing Check with it on, and each of these, tried from a Worker's command and from the Check, fails:
   - reading the Host home, but for [the git directory that a command of Codex can read](../../packages/runtime/docs/the-git-directory.md) there, or any of [the logins that are hidden](../../packages/runtime/docs/confinement.md#the-logins-that-are-hidden);
   - leaving a file outside the checkout, the temporary directories and [what was opened for it](../../packages/runtime/docs/confinement.md);
   - connecting to the socket of the machine's container daemon ([why](../requirements/stability.md#release-gates));
   - from a Worker's command only: sending a press to the [dashboard](../../packages/ui/README.md). A Check reaches the network unless its row has [`network: false`](../../packages/verification/README.md#settings).

A [stable release](../requirements/stability.md) has the `verifiers` row, the sandbox and the full set on. It needs neither the framework's `sandbox` row nor Operator Approval.
