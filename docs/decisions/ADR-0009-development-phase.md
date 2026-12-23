---
id: ADR-0009
type: decision
status: accepted
date: 2026-12-23
summary: "Use one exact-candidate integration Check during Development; enable the `verifiers` row for citation checks and the limits of a case; turn off operator Approval, the sandbox of the Worker and of the Check, and the dedicated DSH Sandbox row until each is needed."
related: [architecture/component-boundaries, requirements/philosophy, requirements/stability, ADR-0001, ADR-0004, ADR-0005, ADR-0008]
---

# Use a lean gate during the Development phase

## Context

Prove one complete Work before expanding the controls and integrations around it.
A full production gate would add scope before the first slice can be tested; no
integration gate would let a non-building change become the next Work's base.
Use a single scoped Check. Turn off every other control
that building System does not need yet, so development is not slowed by limits
that protect nothing so far, and document the event that turns each back on.
System is stable when all of them are on.

## Decision

The [Development Profile](../architecture/component-boundaries.md#profile-and-the-development-phase)
uses one Check on the exact candidate: the documentation check, the typecheck, then
every test (`check` in [`package.json`](../../package.json)). It blocks integration
on failure. `docs.py impact` stays a CI job outside the Check: it reads the pull
request's body and base, so its answer for one commit changes. The
`verifiers` row is enabled, for citation checks and for the limits of an
engineering case (the [Profile](../../packages/host/cordis.yml) names it). The
dedicated DSH `sandbox` row is disabled, not removed. After `verifiers`, expand the
Profile in order: the sandbox, then the
[full set of Checks](../architecture/component-boundaries.md#full-set-of-checks), on
[this condition](../architecture/component-boundaries.md#full-checks-condition).
Keep integration writes serialized.

No operation asks for operator Approval in this phase. Every operation of the
client contract runs when it is called, through MCP or the command line, with no
confirmation, hold or Approval record. The two routes are generated from one
operation table, so they offer the same operations. A Work's first external
Effect is publishing its passed candidate as a draft pull request to the
workspace's explicit destination ([ADR-0010](ADR-0010-task-and-pull-request.md)).
It needs no Approval: the Task holds nothing private by rule, the Memory is
excluded, GitHub refuses secrets it recognises, and a Coordinator reviews and
merges. The Host never merges. A publishing failure leaves the Work's terminal
result unchanged and is retried only by an explicit command. Approval as
[ADR-0008](ADR-0008-mcp-tasks-events-and-operator-approval.md) describes it returns
before other external Effects or sensitive Work are admitted.

A passing Check is evidence for its exact candidate and scope. If it is stored
as a Check Verdict, it is not a Verifier Verdict and does not establish the
whole Work's acceptance: a result with no Verdict is reported as unverified. The
operator may accept the result manually without recording missing or unverified
evidence as a pass.

Development Work is limited to an explicitly approved, non-sensitive workspace.
No sandbox is used in this phase. The Claude Code and Codex CLIs' own sandboxes for
a Worker's commands and the bubblewrap containment of the Check are present and off;
`sandbox: true` on the `claude-code`, `codex` and `checks` rows turns each on. With them
off, a command a Worker runs and the Check have the operator's own access: the
disk, the home and the network. That is what lets a Worker install and run a
repository's toolchain. It is acceptable only because the workspaces hold nothing
sensitive and only the Host publishes to an explicit workspace destination.

Each Attempt and each Check has a process namespace of its own, sandbox or not, so
a kill by name in one cannot decide the Verdict of another. It separates
processes, not files or the network.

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
matched Verifier-qualified outcomes once that evidence exists. See the [Plan](../../PLAN.md)
for qualification order.

## Changes

- 2026-12-19: operator Approval is off in this phase, and the MCP server and the
  command line are generated from one operation table. The first slice has no
  operation whose result leaves the machine, so a confirmation protected nothing
  and slowed every run.
- 2026-12-19: no sandbox in this phase, by the operator's decision. The CLI's
  sandbox for a Worker's commands and the containment of the Check are off by
  default, one setting each. With the sandbox on, a Worker had no network and
  could not install a repository's dependencies, so System could not carry its
  own Work.
- 2026-12-20: the Host publishes draft pull requests after recording the Work's
  result, without Approval for this scoped Effect; private Task data is forbidden,
  Memory stays local, and the Coordinator keeps review and merge.
- 2026-12-20: aligned role and client wording with the glossary; no decision changed.
- 2026-12-20: enabled the `verifiers` row for the citation check, the first Verifier, because a real research report quoted words that were not on the page it cited.
- 2026-12-22: each Attempt and each Check runs in a process namespace of its own,
  because a Worker's `pkill` by name ended test files of another Work's Check, which
  was recorded as failed.
- 2026-12-22: the text names the enabled `verifiers` row, the `codex` row's `sandbox` setting and what holds for Claude Code only, and says
  what the one Check runs; no decision changed.
- 2026-12-23: by the operator's decision, the full set of Checks comes after the sandbox and
  its verification; the earlier event, concurrent Workers on one integration branch, had
  already happened, with Works running side by side, each with one pull request to `dev`.
- 2026-12-23: the documentation check joins the Check, because it reads only the candidate's
  files, answers the same each time and takes under a second. The full set of Checks has five
  named members. The upgrade rehearsal left its list, because quota and logins change its
  answer: it stays a step of a release. Gate paths and the citation ratio left it, because no
  document defines them.
