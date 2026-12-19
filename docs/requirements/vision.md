---
type: requirement
status: draft
related: [requirements/purpose, architecture/system-architecture, governance/documentation]
---

# Vision

Give System a goal on your phone or workstation. Agree on scope, constraints and what would count as done. Leave it overnight. When you return on another device, find the deliverable, the evidence and the one decision that may still need you instead of replaying an agent conversation.

The advantage is **reliable delegation over days**, measured by outcomes someone can actually accept. More agents do not make a result more trustworthy. Better tools should make execution cheaper or better without forcing the operator to leave their preferred caller or lose the Work already recorded.

```mermaid
flowchart LR
    Intent["Agree on goal, scope and proof"] --> Run["Run within delegated bounds"]
    Run --> Verify["Verify the exact result"]
    Verify --> Review["Review result and evidence"]
    Run --> Hold["Hold when a decision is needed"]
    Hold --> Review
```

Where useful, System should surface a next step the operator did not think to request: a question supported by the evidence already collected, a check that could disprove it, and a limit on cost or time. Sometimes the useful answer is that there is nothing to pursue. A suggestion is not permission to launch new work.

> Build for the best tools of tomorrow, using the best tools available today.

See [Purpose](purpose.md) for the commitments and [Plan](../../PLAN.md) for the first checkpoints.
