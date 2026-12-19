---
id: ADR-0009
type: decision
status: accepted
date: 2026-12-19
summary: "While System is being built, Verifiers and the Sandbox are disabled and one Check gates each merge; each is enabled by a stated event."
related: [architecture/component-boundaries, requirements/philosophy, requirements/stability, ADR-0001, ADR-0004, ADR-0005]
---

# Run the Development phase with Verifiers and the Sandbox off

## Context

System v1 enforced its full set of controls while it was still being built. From its repository and its own work report for 2026-11-20 to 2026-12-19:

| Observation | Count |
| --- | --- |
| Required Checks on a change | 17 |
| Lines of tests, for 39,625 lines of source | 73,004 |
| Results refused by a Check or a Verifier | 250 |
| Defects that escaped anyway, of 855 merged Items | 62 (7.3%) |

The records do not say how many of the 250 refusals caught a real fault. The operator's judgement is that many of these constraints were not needed yet and that they limited development time.

Four courses were weighed:

| Course | Outcome |
| --- | --- |
| Keep every control on from the first Work, as v1 did | Rejected: it is the cause of the problem |
| Do not build the controls until later | Rejected: most of them exist in the reused stack, and a disabled row keeps the seam at no cost |
| Remove every Check as well | Rejected: a change that does not build would enter the shared branch, and the next Worker would start from a broken base |
| Disable Verifiers and the Sandbox in the Profile, keep one Check | Chosen |

Switching per repository rather than per Host was also considered. It would let one Host carry a free repository and a controlled one, but needs repository policy before the first Work. It can follow when System carries a second repository.

## Decision

The operator decided this on 2026-12-19. The Host's Profile has three separate rows:

| Row | In the Development phase | Enabled when |
| --- | --- | --- |
| `checks` | Enabled with one Check: build and tests of the changed part, minutes long, blocking the merge | The full set of Checks: when two or more Workers merge into one branch in parallel |
| `verifiers` | Disabled | Before the benefit is measured |
| `sandbox` | Disabled | Last |

- **Disabled is a Profile setting.** The row stays and the Plugin is not loaded. Nothing is deleted, so enabling a row is one edit.
- **No Verdict means unverified.** A result that no Check or Verifier judged is shown as unverified and the operator accepts it by hand. It is never recorded as a pass.
- **A Worker is still confined.** While `sandbox` is disabled, a Worker runs under its own CLI's confinement, not with full access. That confinement limits writes and does not hide data from reads, so System takes no Work on a repository that holds sensitive data until `sandbox` is enabled.
- **Also off:** the documentation checker as a merge gate, package-layer tests, the upgrade rehearsal, the Item anchor rule, gate paths and the citation ratio.
- **Order of enabling:** `verifiers`, then the full set of Checks, then `sandbox`.

This applies to this codebase only. System v1's rule of 2026-12-08, that its Sandbox is never turned off, was made for a Host that carried work on sensitive data.

[Component Boundaries](../architecture/component-boundaries.md) holds the rule as it currently stands.

## Consequences

Beyond the one Check, the operator is the only judge of a result. Faults a Verifier would catch reach `dev` and are found by the operator or by later Work, so operator time per accepted result is the number to watch.

System cannot be compared with v1's baseline until `verifiers` is enabled: before that there is no Verdict to count. No candidate qualifies as [stable](../requirements/stability.md) in this phase.

The isolation that ADR-0004 proposes is the target, not the present state. Its rule that an environment unable to isolate is unavailable holds here through the exclusion of repositories with sensitive data. ADR-0005 holds with one Check: only the candidate that passed it is integrated.

A temporary state can become permanent unnoticed. Each row therefore has its own event, and the [Plan](../../PLAN.md) carries them.
