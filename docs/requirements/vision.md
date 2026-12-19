---
type: requirement
status: draft
related: [requirements/purpose, requirements/philosophy, architecture/system-architecture, governance/documentation]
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

## Reference point

Anthropic has described a research system in which a coordinator, a planning role it calls the "Professor" and many worker agents share the work ([Inside Anthropic, episode 2](https://www.anthropic.com/podcast/what-could-ai-help-us-discover)). System aims to work the same way at lower cost, with more diverse Workers and without locking the operator to one provider. In System the planning role is optional: a caller can submit Work without it. This is an aim, not a delivered capability. The description of Anthropic's system comes from their public material, not from their implementation.

## Moat

What should make System worth keeping has three parts:

| Part | What it means |
| --- | --- |
| Verified continuity | Work and its evidence outlive the session, model or Worker that produced them. |
| Capability evolution | A new tool can be evaluated, integrated, replaced or dropped without rebuilding System. |
| Cost-efficient outcomes | Each step uses the right resource for it, not the most expensive one available. |

If an outside system does all of this better and cheaper, System reuses it or simplifies itself. The [Philosophy](philosophy.md) explains how System decides what to build.

See [Purpose](purpose.md) for the commitments and [Plan](../../PLAN.md) for the first checkpoints.
