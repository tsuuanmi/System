---
summary: What is on and off while System is being built, what the one Check runs, and when each control is turned on
related: ["[[docs/decisions/ADR-0009-development-phase]]", "[[docs/requirements/stability]]", "[[docs/architecture/component-boundaries]]"]
---
# The Development phase

The Profile is the configuration that lists the Host's Plugins and says which are
enabled, as DSH config does. The Development phase is the period while System
itself is still being built; [ADR-0009](../decisions/ADR-0009-development-phase.md)
gives the rationale. Three separate rows, and one separation no row turns off, decide how much is checked and isolated:

| Row | Development phase | Enabled when |
| --- | --- | --- |
| `checks` | Enabled with one Check, the workspace's own, blocking the merge; this repository's is `pnpm check` in [`package.json`](../../package.json), with [these members](#the-full-set-of-checks) | The full set of Checks: when it [counts as on](#the-condition); branch updates remain serialized |
| `verifiers` | Enabled for citation checks through `citations.note`, `citations.gate` and `citations.quote`, and for the limits of a case through `engineering.measure`, `engineering.faults` and `engineering.verdict`; no configuration | On since the first Verifier; entailment is not judged |
| `sandbox` | Disabled. The `sandbox` setting of the `claude-code`, `codex` and `checks` rows is off by default ([where it is on](../requirements/stability.md#the-sandbox)) | The three settings: after `verifiers`, before the full set of Checks; qualify isolation in the target environment before admitting sensitive Work. The row itself: no condition asks for it, also not that of a stable release |
| No row: the [process namespace](../../packages/runtime/docs/process-namespace.md) of each Attempt, each Check and each command of a case | Always on, with no setting: on Linux a command sees and signals only the processes of its own; [on macOS](../../packages/runtime/docs/confinement-on-macos.md#a-job-in-place-of-the-namespace) it sees every process, and a `sandbox-exec` profile or the CLI's own sandbox limits what it signals. It is no file or network containment | From the start; a Host that cannot make one does not start |

"Disabled" is a Profile setting, as in DSH config: the row stays and its plugin is
not loaded. Nothing is deleted.

- **Check evidence is not acceptance.** The single Check can yield a Verdict
  for its exact candidate and criteria. It does not verify the wider outcome or
  count toward the Verifier-based comparison. The operator decides acceptance;
  anything with no Verdict stays unverified, not passed.
- **Restricted Development scope.** Limit this phase to approved
  workspaces with no sensitive data. The sandbox of a Worker's commands and the
  containment of the Check are off by default; `sandbox: true` on the `claude-code`, `codex`
  and `checks` rows turns each on. With them off both run with the operator's own
  access to files and network, so nothing sensitive may be within reach of a workspace's Work. An
  enabled Sandbox row is not evidence that sensitive-data isolation works.
- **No operator Approval yet.** Every operation of the client contract runs when
  it is called, through MCP or the command line, without a confirmation, a hold
  or an Approval record. After recording the final result, or while a Work that
  reviews its change runs, the Host may publish
  the passed candidate as a draft pull request to the workspace's explicit
  destination. The Task must be fit to publish, Memory is excluded, and
  review and merge follow [ADR-0010](../decisions/ADR-0010-task-and-pull-request.md#review-and-merge).
  Approval returns before other external Effects or sensitive Work are admitted.

The order is: the `verifiers` row, then the three `sandbox` settings, then the full set of
Checks.

## The full set of Checks

These five, all in the one command `pnpm check`, which runs [fewer of the tests for documents alone](#tests-of-documents):

- the documentation check, `docs.py check`;
- the typecheck;
- every test, less those that a run skips, which do not fail it: the run of the real `claude`
  (`packages/runtime/tests/real-cli.test.ts`), which costs money and runs only when asked, and each test
  whose platform, user, file system or program is not there, such as the one of the installed `codex` in the same file;
- the package-layer test;
- the test that opens the store of the previous release.

### Tests of documents

When every file that differs from the common ancestor with `origin/dev` is a document (`*.md`), and there
is at least one, `pnpm check` runs of the tests only the files that [`scripts/tests.ts`](../../scripts/tests.ts) names for
them. For any other change, and when nothing differs, `origin/dev` is not there (as on another machine that runs Checks) or
the choice fails or is empty, it runs every test. A renamed or deleted file counts by its old name, and a file not committed counts. A line that begins with `tests:`, before
the output of the tests and again after it, says which of the two it was ([`scripts/check-tests.ts`](../../scripts/check-tests.ts)). CI runs every test on every pull request.

### What stays outside

A member joins the Check, and blocks a merge, as soon as it is ready; the full set counts as on
only when all five are in the Check and the [condition](#the-condition) holds.

Two things stay outside it, because their answer for one commit can change: `docs.py impact`, a CI
job on every pull request that reads its body and base, and the upgrade rehearsal with real Accounts, a
[step of a release](../../.agents/skills/release/SKILL.md#3-rehearse-that-commit). The
[tests on macOS](../../.agents/project.md#the-run-on-macos) stay outside it too, because GitHub does not
always have a macOS runner: they run once a day and before a release, and hold no pull request.

### The condition

The full set of Checks counts as on when all three hold:

1. The `verifiers` row is enabled.
2. The sandbox is on for the commands of the Claude Code and Codex Workers, which change
   repositories, and for the Check: `sandbox: true` on the `claude-code`, `codex` and
   `checks` rows. On Linux the `codex` row
   [needs `allowLocalSockets: true` with it](../../packages/runtime/docs/codex.md). The
   condition does not depend on the DSH `sandbox` row. It leaves out one kind of command: `measure` and
   `faults` of an [engineering case](../../packages/verification/docs/engineering.md) run in no
   sandbox, whatever these rows say, with the operator's access to files and network. So the Host
   [refuses that Workflow from another machine](../../packages/host/docs/other-machines.md).
3. That sandbox is verified in the target environment by real runs: a real Claude Code Worker
   and a real Codex Worker each carried a `development` Work from Task to a passing Check with
   it on, and these, tried from a command of each Worker and, but for the press, from the Check, fail:
   - reading the Host home, where the Accounts' login files are by default;
   - reading any of [the logins that are hidden](../../packages/runtime/docs/confinement.md#the-logins-that-are-hidden),
     those of SSH and the GitHub command line among them;
   - sending a press to the [dashboard](../../packages/ui/README.md), from the Workers' commands only: a Check
     reaches the machine's network unless its row has [`network: false`](../../packages/verification/README.md#settings);
   - leaving a file on the machine outside the checkout, the temporary directories and the
     directories opened for it (a Claude Code Worker has the repository's git directory
     opened, [but for what is denied again](../../packages/runtime/docs/confinement.md));
   - connecting to the Unix socket of the machine's container daemon
     ([why](../requirements/stability.md#release-gates)).

What is off is off to keep development fast, not because it is unwanted. A
[stable release](../requirements/stability.md) has these on: the `verifiers` row, the sandbox
of the Workers' commands and of the Check, and the full set of Checks. It does not need the
DSH `sandbox` row. Operator Approval returns on its own event: before other external Effects
or sensitive Work are admitted.
