---
summary: What delegating work to System should feel like, and what sets it apart
related: ["[[docs/requirements/purpose]]", "[[docs/requirements/philosophy]]", "[[docs/architecture/system-architecture]]"]
---
# Vision

Give System a goal from any device. Agree on scope, constraints and what would count as done. Leave it overnight. When you come back, on another device, you find the deliverable, the evidence and the one decision that may still need you, not an agent conversation to replay.

```mermaid
flowchart LR
    Intent["Agree on goal, scope and proof"] --> Run["Run within delegated bounds"]
    Run --> Verify["Verify the exact result"]
    Verify --> Review["Review result and evidence"]
    Run --> Hold["Hold when a decision is needed"]
    Hold --> Review
```

The advantage is **reliable delegation over days**, measured by outcomes someone can accept. More agents do not make a result more trustworthy.

Three kinds of work matter most, and they are the stages a product goes through. **Research** starts from a direction, changes with what it finds and with the Operator's steering, and ends in a result that can be put to use or in a stated reason to stop. **Development** turns a request into a concrete result that keeps the architecture and has clear checks. **Operations** shows whether a product in use keeps its limits.

Each stage hands on to the next: Research a finding, as an item with "done when"; Development a change that names the limit it must keep; Operations a broken limit, as an item whose repair starts when the Operator agrees. A stage can be entered again at any time ([the cycle](purpose.md#the-cycle-of-a-product)).

Where useful, System shows a next step nobody asked for: a question the evidence supports, a check that could disprove it, and a limit on cost. Sometimes the answer is that there is nothing to pursue. A suggestion is no permission to start work; the one exception is [the findings loop](../architecture/findings-loop.md).

## What makes it worth keeping

| Part | What it means |
| --- | --- |
| Verified continuity | Work and its evidence outlive the session, model or Worker that made them |
| Capability evolution | A tool can be tried, connected, replaced or dropped without rebuilding System |
| Cost-efficient outcomes | Each step uses the right resource, not the most expensive one |

If another system does all of this better and cheaper, System reuses it or gets simpler. [Philosophy](philosophy.md) says how that is decided, [Purpose](purpose.md) what must be delivered, and the [Plan](../../PLAN.md) what is open.
