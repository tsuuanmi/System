---
type: requirement
status: active
decided-by: [ADR-0009]
related: [requirements/vision, requirements/purpose, architecture/system-architecture, architecture/component-boundaries]
---

# Philosophy

Two sentences guide every design choice in System:

> **Build less. Reuse more. Verify outcomes. Stay replaceable. Do not build the wheel.**
>
> **Build for the best tools of tomorrow, using the best tools available today.**

The [Vision](vision.md) says what System aims for and the [Purpose](purpose.md) says what it must deliver. This page says how to decide what System builds.

## Reuse order

Every need goes through the same steps, in this order:

| Step | What it asks |
| --- | --- |
| Reuse | Does an existing AI, tool or system already do this? |
| Evaluate | Is its quality, cost and verifiability good enough for this need? |
| Integrate | Can System connect it behind a stable contract instead of copying it? |
| Build | What is still missing? Build only that. |
| Replace | When something better appears, swap it in and drop what it supersedes. |

The [architecture](../architecture/system-architecture.md#stack-and-reuse) records what System reuses and the small part it builds itself.

## Whole tasks first

Do not assume that today's AI cannot do the whole task. One capable Worker may carry a multi-step task from start to end. Split work only for a stated reason:

- the parts are independent and can run in parallel;
- the parts need different expertise or access;
- a separate check needs a separate Worker;
- a measured benefit shows that splitting does better.

Agent count is not a goal. A split that has no such reason adds cost and coordination without adding trust.

## Get simpler as AI gets better

System should be able to get simpler as AI gets better, instead of accumulating scaffolding. When a model or tool can do what a System mechanism did, the mechanism is removed. The Work record, its evidence and the acceptance criteria stay; the way a step is carried out may change.

## Development phase

While System is being built, the controls meant for a finished System are off. The earlier codebase carried its full set of controls while it was still changing, and those controls took much of the time meant for development. So in the Development phase one Check gates each merge, the Verifiers and the Sandbox are disabled in the Profile, and each is enabled by its own stated event.

The canonical rule, including what is enabled when, is in [Component Boundaries](../architecture/component-boundaries.md#profile-and-the-development-phase); the reasons are in [ADR-0009](../decisions/ADR-0009-development-phase.md).
