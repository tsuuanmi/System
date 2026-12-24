---
type: requirement
status: active
reviewed: 2026-12-20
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

## Review sets the pace

A Worker writes a change in minutes. Reading that change and proving it takes longer, so review is what limits how much work System can carry. The number of Works in flight follows what can be reviewed properly, and effort goes first to what makes a review surer and cheaper:

- A pull request is reviewed by a Worker on another Account than the one that wrote the change. Its findings are ranked and posted on the pull request. They inform the Coordinator, and neither merge nor block.
- A Worker's report and a passing Check are not acceptance. A change at a boundary with the outside is accepted on a real run ([evidence map](../../.agents/project.md#evidence-map)).

The [Plan](../../PLAN.md) says when each is built.

## Add on evidence

Rules, checks and parts are added for what happened, not for what might:

- A correction that was needed twice becomes an instruction in the repository: a line of `AGENTS.md` or a skill.
- An instruction that was written and broken again becomes a deterministic check.
- A new part (a package, a Workflow, a Gate) is added when a named Work failed for want of it, or when it removes an [Operator act](../../GLOSSARY.md). The [conditions for a deferred part](../../packages/README.md#before-a-deferred-part-is-added) still apply.

Harm that cannot be undone once it happens is prevented before it happens: the
Host refuses to publish a credential its Workers sign in with. A further exception
to adding on evidence is a decision of the operator, written here. One is made:
within its grant, the [findings loop](../decisions/ADR-0003-host-and-caller.md#the-findings-loop)
may also start from a gap that research names, the code confirms and a number measures.

Each release reports its size beside its changes: source lines, test lines, packages and documents, plus counts of the operations of the client contract, the kinds of event of a Work's record and the Workflows distributed with the Host. There is no ceiling; a Task that raises one of these three counts says so in its goal. Growth that nobody decided is then seen.

## Get simpler as AI gets better

System should be able to get simpler as AI gets better, instead of accumulating scaffolding. Remove scaffolding when a matched trial shows an existing tool meets the same criteria with less cost or operator effort. Preserve recovery, authority, the Work record and its evidence. The executor may change without rewriting the task or grandfathering an earlier result.

The independent review costs more than it returns if a measured period shows it finding nothing that the Check and the Worker's own Preflight had not found. A [replay set](../../.agents/replay/README.md) that never tells two sets of instructions apart says the same of replays.

## Development phase

Start with one Check on the exact candidate for integration. General
Verifiers and the dedicated Sandbox plugin are not required to bootstrap the
first slice, but the actual execution boundary must still meet the Work's
isolation and data-access requirements. A passing Check is not acceptance of
the whole Work. Expand the enabled profile at the documented milestones.

The canonical rule, including what is enabled when, is in [Component Boundaries](../architecture/component-boundaries.md#profile-and-the-development-phase); the reasons are in [ADR-0009](../decisions/ADR-0009-development-phase.md).
