---
id: ADR-0009
type: decision
status: accepted
date: 2026-12-19
summary: "Use one exact-candidate integration Check during Development; defer general Verifiers and the dedicated DSH Sandbox row without waiving containment."
related: [architecture/component-boundaries, requirements/philosophy, requirements/stability, ADR-0001, ADR-0004, ADR-0005]
---

# Use a lean gate during the Development phase

## Context

Prove one complete Work before expanding the controls and integrations around it.
A full production gate would add scope before the first slice can be tested; no
integration gate would let a non-building change become the next Work's base.
Use a single scoped Check, preserve approval and isolation, and document when
the deferred Profile rows are enabled.

## Decision

The [Development Profile](../architecture/component-boundaries.md#profile-and-the-development-phase)
uses one build-and-test Check on the exact candidate. It blocks integration on
failure. The general `verifiers` row and the dedicated DSH `sandbox` row are
disabled, not removed. Expand the Profile in order: `verifiers` before comparing
Verifier-qualified outcomes, full Checks before concurrent Workers target the
same integration branch, then the DSH Sandbox. Keep integration writes serialized.

A passing Check is evidence for its exact candidate and scope. If it is stored
as a Check Verdict, it is not a Verifier Verdict and does not establish the
whole Work's acceptance. The operator may accept the result manually without
recording missing or unverified evidence as a pass.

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
