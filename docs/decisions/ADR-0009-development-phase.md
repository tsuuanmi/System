---
id: ADR-0009
status: accepted
date: 2026-12-28
summary: "Use one exact-candidate integration Check during Development; enable the `verifiers` row for citation checks and the limits of a case; turn off operator Approval until it is needed, keep the sandbox of the Worker and of the Check a setting that is off by default and on for the Host that carries Works, and leave the dedicated DSH Sandbox row off."
related: ["[[docs/architecture/component-boundaries]]", "[[docs/requirements/philosophy]]", "[[docs/requirements/stability]]", "[[docs/decisions/ADR-0001-control-plane-boundaries]]", "[[docs/decisions/ADR-0004-authorization-and-isolation]]", "[[docs/decisions/ADR-0005-verified-integration-and-release]]", "[[docs/decisions/ADR-0008-mcp-tasks-events-and-operator-approval]]"]
---

# Use a lean gate during the Development phase

## Context

Prove one complete Work before expanding the controls and integrations around it.
A full production gate would add scope before the first slice can be tested; no
integration gate would let a non-building change become the next Work's base.
Use a single scoped Check. Turn off every other control
that building System does not need yet, so development is not slowed by limits
that protect nothing so far, and document the event that turns each back on. The DSH
`sandbox` row has no such event: nothing here needs it.
A stable System has these on: the `verifiers` row, the sandbox of the Workers'
commands and of the Check, and the full set of Checks. It does not need the DSH
`sandbox` row. Operator Approval returns on [its own event](#decision): before other
external Effects or sensitive Work are admitted.

## Decision

The [Development Profile](../architecture/development-phase.md)
uses one Check on the exact candidate: the documentation check, the typecheck, then
the tests (`check` in [`package.json`](../../package.json)), of which a change of documents alone runs
[fewer](../architecture/development-phase.md#tests-of-documents). It blocks integration
on failure. `docs.py impact` stays a CI job outside the Check: it reads the pull
request's body and base, so its answer for one commit changes. After the `verifiers`
row, expand the Profile in order: the sandbox, then the
[full set of Checks](../architecture/development-phase.md#the-full-set-of-checks), on
[this condition](../architecture/development-phase.md#the-condition). A row
that is off is disabled, not removed. Keep integration writes serialized.

No operation asks for operator Approval in this phase: each runs when it is called,
through MCP or the command line, with no confirmation, hold or Approval record. A
Work's first external Effect is publishing its passed candidate as a draft pull
request to the workspace's explicit destination
([ADR-0010](ADR-0010-task-and-pull-request.md)). It needs no Approval: the Task holds
nothing private by rule, the Memory is excluded, GitHub refuses secrets it recognises,
and review and merge follow [ADR-0010](ADR-0010-task-and-pull-request.md#review-and-merge).
The Host never merges. A publishing failure
after a Work's end leaves its result unchanged and is retried by an explicit command.
Approval as [ADR-0008](ADR-0008-mcp-tasks-events-and-operator-approval.md)
describes it returns before other external Effects or sensitive Work are admitted.

A passing Check is evidence for its exact candidate and scope. If it is stored
as a Check Verdict, it is not a Verifier Verdict and does not establish the
whole Work's acceptance: a result with no Verdict is reported as unverified. The
operator may accept the result manually without recording missing or unverified
evidence as a pass.

Development Work is limited to an explicitly approved, non-sensitive workspace.
The sandbox is a setting in this phase, off by default: `sandbox: true` on the
`claude-code`, `codex` and `checks` rows turns each one's on. The Host that carries
this repository's Works has run its Workers and its Check in it since its release 26.
A release candidate and a stable release have it as
[the stability requirement](../requirements/stability.md#the-sandbox) says.

Where it is off, a command a Worker runs and the Check have the operator's own access
to the disk, the home and the network. That is acceptable only because the workspaces
hold nothing sensitive and only the Host publishes to an explicit workspace
destination. The limit on workspaces holds with the sandbox on too, because
[most of the disk stays readable](../operations/setup.md#turn-the-sandbox-on-or-off) and
the isolation is not yet proven as below.

Each Attempt and each Check has a process namespace of its own, sandbox or not (on
macOS a launchd job of its own, in which a command still sees every process), so a kill
by name in one cannot decide the Verdict of another. It separates processes, not files
or the network.

What stays is not a boundary: the Host's environment is kept from the Worker and
the Check, and a Worker may not push. Claude Code's Read and Edit tools are also
refused the Host home, and its Account's token is taken out of the environment of
its Worker's commands.
Before sensitive Work is admitted, turn the sandbox on and prove the isolation on
the target environment. The dedicated Sandbox row is not a substitute for that
proof.

## Consequences

This phase does not qualify a [stable release](../requirements/stability.md) or
sensitive Work. The workspace setting authorizes this draft pull request Effect;
a single Check alone does not authorize other publication.
Collect time, cost and operator actions from the first run, then compare only
matched Verifier-qualified outcomes once that evidence exists. The order in which the rows are enabled is in
[Component Boundaries](../architecture/development-phase.md).

## Changes

- 2026-12-19: operator Approval is off in this phase, because the first slice has no
  operation whose result leaves the machine, so a confirmation protected nothing.
- 2026-12-19: no sandbox in this phase, by the operator's decision: with it on, a Worker
  had no network and could not install a repository's dependencies.
- 2026-12-20: the Host publishes draft pull requests after recording the Work's result,
  without Approval for this scoped Effect.
- 2026-12-20: enabled the `verifiers` row for the citation check, because a real research
  report quoted words that were not on the page it cited.
- 2026-12-22: each Attempt and each Check runs in a process namespace of its own, because
  a Worker's `pkill` by name ended test files of another Work's Check.
- 2026-12-23: by the operator's decision, the full set of Checks comes after the sandbox
  and its verification, because concurrent Workers, the earlier event, had already happened.
- 2026-12-23: the documentation check joins the Check, because it answers the same each
  time; the upgrade rehearsal is a step of a release, because quota and logins change its answer.
- 2026-12-25: the text names the controls a stable System has on, because the stability
  requirement asks for those, and neither for the DSH `sandbox` row nor for operator Approval,
  which has an event of its own; and it says that no event turns that row on.
- 2026-12-25: the sandbox is a setting that the Host carrying Works has on, no longer a control
  that this phase does without, because that Host has run in it since its release 26; and by the
  operator's decision the release candidate of 2027-01-03 runs with it on.
- 2026-12-27: the Check of a change of documents alone runs only the tests that those documents can
  reach, because of 186 such Checks 14 failed, 13 of them only in tests that the change could not reach,
  and none for what the documents say; CI still runs every test before a merge.
- 2026-12-28: `docs.py impact` runs on every pull request and covers the pages of each package, because a change of
  source alone was never asked about its documents.
