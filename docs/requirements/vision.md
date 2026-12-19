---
type: requirement
status: draft
related: [requirements/purpose, requirements/philosophy, architecture/system-architecture, governance/documentation]
---

# Vision

Delegate an outcome, not a session. Agree on the goal, scope and proof from your phone or workstation. Come back on another device to the same Work: the deliverable, what the evidence proves and the decision only you can make.

The aim is **reliable delegation over days**. A better tool can take over execution without changing the Work already recorded or requiring a different caller.

```mermaid
flowchart LR
    Intent["Agree on goal, scope and proof"] --> Run["Run within delegated bounds"]
    Run --> Verify["Verify the exact result"]
    Verify --> Review["Review result and evidence"]
    Run --> Hold["Hold when a decision is needed"]
    Hold --> Review
```

Where useful, System proposes a bounded next question, a check that could disprove it, or no further work. A suggestion never authorizes another run.

## Moat

The advantage to prove has three parts:

| Part | What it means |
| --- | --- |
| Verified continuity | Changing the device, caller or Worker does not change the Work, its evidence or the authority needed to act. |
| Capability evolution | A new tool can be evaluated, integrated, replaced or dropped without rebuilding System. |
| Cost-efficient outcomes | Use the least costly authorized path that meets the acceptance criteria. |

The [Purpose](purpose.md#success-measures) owns how this is measured. The [Philosophy](philosophy.md) says when to reuse another tool or simplify System.

See [Purpose](purpose.md) for the commitments and [Plan](../../PLAN.md) for the first checkpoints.
