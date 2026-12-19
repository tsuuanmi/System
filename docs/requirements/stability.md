---
type: requirement
status: active
decided-by: [ADR-0009]
related: [requirements/purpose, architecture/system-architecture, governance/documentation]
---

# Stable release qualification

“Stable” refers to one pinned release candidate and only the use cases and environments actually qualified. Passing unit tests, a mock workflow or an installation check is not enough.

| Use case | Required evidence |
| --- | --- |
| Development | A real bugfix, feature or maintenance change; an appropriate regression or negative check where feasible; required checks on the exact candidate and integrated result; authorized delivery. |
| Research from sources | A report with source provenance and checked citations; review of the exact report states what the evidence establishes and what it does not. |
| Research by analysis | Versioned code, result and finding; the approved Host reproduces the result using the pinned inputs. Sensitive inputs stay in their approved location. |

Engineering is a [product priority](purpose.md), but these cases do not qualify an Engineering deployment or production pipeline. Each such claim needs operational evidence specific to its scope.

## Release gates

1. **Pin scope before testing.** Record the candidate, allowed workflows and supported environments. Agree on observation window, sample size, risks and pass criteria; document installation, update, approval and diagnosis.
2. **Observe real use.** Count admitted qualification tasks before knowing results. Include representative successes and at least one real failure with its repair, hold or recovery. Claim unattended operation only if it was tested within its authorization.
3. **Exercise recovery and safety.** Test interruption and restart, update and rollback or a failed update. Disqualifiers include lost records or evidence, stale Verdicts accepted as current, unauthorized or duplicate effects, and blockers in the qualified workflows. Record skipped checks and limitations of test coverage.
4. **Review the evidence.** Record exact Work, Artifacts and Verdicts, known incidents, interventions, costs and unknowns in a reviewable result. The operator accepts the pinned release, not a moving branch. If only one use case qualifies, name that limit instead of silently broadening the label.

A merge into `dev` is not a release to `main`. No candidate qualifies as stable while `verifiers` or `sandbox` is disabled, or while only the single Check of the [Development phase](../architecture/component-boundaries.md#profile-and-the-development-phase) gates merges. All three conditions must be satisfied before the operator may call a candidate stable; enabling them is not qualification by itself. No candidate is qualified by this document.
