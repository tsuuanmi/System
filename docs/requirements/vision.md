---
summary: What delegating work to System should feel like, and what sets it apart
status: draft
related: ["[[docs/requirements/purpose]]", "[[docs/requirements/philosophy]]", "[[docs/architecture/system-architecture]]"]
---

# Vision

Give System a goal on your phone or workstation. Agree on scope, constraints and what would count as done. Leave it overnight. When you return on another device, find the deliverable, the evidence and the one decision that may still need you instead of replaying an agent conversation.

The advantage is **reliable delegation over days**, measured by outcomes someone can actually accept. More agents do not make a result more trustworthy. Better tools should make execution cheaper or better without forcing the operator to leave their preferred client or lose the Work already recorded.

Two kinds of work matter most. Development is meant to turn a request into a concrete result that keeps the architecture and has clear checks. Research is meant to start from a proposed direction, go on and change with what it finds and with the operator's steering, and end in a result that can be put to use (a research result, a development pipeline or a workflow) or in a stated reason to stop.

```mermaid
flowchart LR
    Intent["Agree on goal, scope and proof"] --> Run["Run within delegated bounds"]
    Run --> Verify["Verify the exact result"]
    Verify --> Review["Review result and evidence"]
    Run --> Hold["Hold when a decision is needed"]
    Hold --> Review
```

Where useful, System should surface a next step the operator did not think to request: a question supported by the evidence already collected, a check that could disprove it, and a limit on cost or time. Sometimes the useful answer is that there is nothing to pursue. A suggestion is not permission to launch new work; the one exception is [the findings loop](../decisions/ADR-0003-host-and-caller.md#the-findings-loop).

## Reference point

Anthropic has described a research system in which a coordinator, a planning role it calls the "Professor" and many worker agents share the work ([Inside Anthropic, episode 2](https://www.anthropic.com/podcast/what-could-ai-help-us-discover)). System takes inspiration from the coordination pattern, with a goal of lower measured cost, more diverse Workers and no provider lock-in. Planning is optional: a Coordinator can submit bounded Work without it. That is a design goal, not a claim of implementation, parity or savings.

## Moat

What should make System worth keeping has three parts:

| Part | What it means |
| --- | --- |
| Verified continuity | Work and its evidence outlive the session, model or Worker that produced them. |
| Capability evolution | A new tool can be evaluated, integrated, replaced or dropped without rebuilding System. |
| Cost-efficient outcomes | Each step uses the right resource for it, not the most expensive one available. |

If an outside system does all of this better and cheaper, System reuses it or simplifies itself. The [Philosophy](philosophy.md) explains how System decides what to build.

See [Purpose](purpose.md) for the commitments and [Plan](../../PLAN.md) for the open steps and checkpoints.
