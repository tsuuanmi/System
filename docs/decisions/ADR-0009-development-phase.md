---
id: ADR-0009
type: decision
status: accepted
date: 2026-12-19
summary: "Use one exact-candidate integration Check during Development; turn off general Verifiers, operator Approval and the dedicated DSH Sandbox row until each is needed, without waiving containment."
related: [architecture/component-boundaries, requirements/philosophy, requirements/stability, ADR-0001, ADR-0004, ADR-0005, ADR-0008]
---

# Use a lean gate during the Development phase

## Context

Prove one complete Work before expanding the controls and integrations around it.
A full production gate would add scope before the first slice can be tested; no
integration gate would let a non-building change become the next Work's base.
Use a single scoped Check and keep containment. Turn off every other control
that building System does not need yet, so development is not slowed by limits
that protect nothing so far, and document the event that turns each back on.
System is stable when all of them are on.

## Decision

The [Development Profile](../architecture/component-boundaries.md#profile-and-the-development-phase)
uses one build-and-test Check on the exact candidate. It blocks integration on
failure. The general `verifiers` row and the dedicated DSH `sandbox` row are
disabled, not removed. Expand the Profile in order: `verifiers` before comparing
Verifier-qualified outcomes, full Checks before concurrent Workers target the
same integration branch, then the DSH Sandbox. Keep integration writes serialized.

No operation asks for operator Approval in this phase. Every operation of the
caller contract runs when it is called, through MCP or the command line, with no
confirmation, hold or Approval record. The two routes are generated from one
operation table, so they offer the same operations. This is safe only because
nothing a Work does leaves the machine: integration is a local branch, and a Work
cannot push, publish or cause an external Effect. Approval as
[ADR-0008](ADR-0008-mcp-tasks-events-and-operator-approval.md) describes it returns
before a Work can do any of those, and before sensitive Work is admitted.

A passing Check is evidence for its exact candidate and scope. If it is stored
as a Check Verdict, it is not a Verifier Verdict and does not establish the
whole Work's acceptance: a result with no Verdict is reported as unverified. The
operator may accept the result manually without recording missing or unverified
evidence as a pass.

Development Work is limited to an explicitly approved, non-sensitive workspace.
Run the Worker with actual CLI confinement and execute candidate-controlled Check
commands under appropriate enforced containment. Neither may reach the Host store,
operator credentials or protected write permissions. Use scoped authorized Worker
access only. A write restriction alone does not stop reads. If the necessary boundary
cannot be demonstrated, use an isolated disposable fixture or stop. The dedicated
Sandbox row is not a substitute for proving isolation on the target environment.

## Consequences

This phase does not qualify a [stable release](../requirements/stability.md) or
sensitive Work. A single Check does not authorize publication. Continue to run
documentation validation when changing docs; it need not be a permanent merge gate.
Collect time, cost and operator actions from the first run, then compare only
matched Verifier-qualified outcomes once that evidence exists. See the [Plan](../../PLAN.md)
for qualification order.

## Changes

- 2026-12-19: operator Approval is off in this phase, and the MCP server and the
  command line are generated from one operation table. The first slice has no
  operation whose result leaves the machine, so a confirmation protected nothing
  and slowed every run.
