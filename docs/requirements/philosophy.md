---
type: requirement
status: active
related: [requirements/vision, requirements/purpose, architecture/system-architecture, architecture/component-boundaries, ADR-0001, ADR-0009]
---

# Philosophy

Two principles guide how System is designed:

> **Build less. Reuse more. Verify outcomes. Stay replaceable. Do not build the wheel.**
>
> **Build for the best tools of tomorrow, using the best tools available today.**

The [Vision](vision.md) says what System aims for and the [Purpose](purpose.md) says what it must deliver. This page says how to decide what System builds.

## Reuse order

Start with the smallest option that can deliver a verified result:

| Step | What it asks |
| --- | --- |
| Reuse | Does an existing AI, tool or system already do this? |
| Evaluate | Is its quality, cost and verifiability good enough for this need? |
| Integrate | Can System connect it behind a stable contract instead of copying it? |
| Build | What is still missing? Build only that. |
| Replace | Qualify the better option against the same task and criteria; preserve recovery and rollback before retiring the old component. |

The [architecture](../architecture/system-architecture.md#stack-and-reuse) records what System reuses and the small part it builds itself.

## Whole tasks first

Do not assume that today's AI cannot do the whole task. One capable Worker may carry a multi-step task from start to end. Split work only for a stated reason:

- the parts are independent and can run in parallel;
- the parts need different expertise or access;
- a separate check needs a separate Worker;
- a measured benefit shows that splitting does better.

Agent count is not a goal. A split that has no such reason adds cost and coordination without adding trust.

## Get simpler as AI gets better

System should be able to get simpler as AI gets better, instead of accumulating scaffolding. Remove scaffolding when a matched trial shows an existing tool meets the same criteria with less cost or operator effort. Preserve recovery, authority, the Work record and its evidence. The executor may change without rewriting the task or grandfathering an earlier result.

## Development phase

Start with one exact-candidate build-and-test Check for integration. General
Verifiers and the dedicated Sandbox plugin are not required to bootstrap the
first slice, but the actual execution boundary must still meet the Work's
isolation and data-access requirements. A passing Check is not acceptance of
the whole Work. Expand the enabled profile at the documented milestones.

The canonical rule, including what is enabled when, is in [Component Boundaries](../architecture/component-boundaries.md#profile-and-the-development-phase); the reasons are in [ADR-0009](../decisions/ADR-0009-development-phase.md).
