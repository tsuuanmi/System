---
summary: How to decide what System reuses, builds and replaces
related: ["[[docs/requirements/vision]]", "[[docs/requirements/purpose]]", "[[docs/architecture/system-architecture]]", "[[docs/architecture/component-boundaries]]", "[[docs/decisions/ADR-0001-control-plane-boundaries]]", "[[docs/decisions/ADR-0009-development-phase]]"]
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

The [package index](../architecture/built-on.md) records what each package reuses and the small part System builds itself.

## Whole tasks first

Do not assume that today's AI cannot do the whole task. One capable Worker may carry a multi-step task from start to end. Split work only for a stated reason:

- the parts are independent and can run in parallel;
- the parts need different expertise or access;
- a separate check needs a separate Worker;
- a measured benefit shows that splitting does better.

Agent count is not a goal. A split that has no such reason adds cost and coordination without adding trust.

## Review sets the pace

A Worker writes a change in minutes. Reading that change and proving it takes longer, so review is what limits how much work System can carry. The number of Works in flight follows what can be reviewed properly, and effort goes first to what makes a review surer and cheaper:

- A pull request is reviewed by a Worker on another Account than the one that wrote the change. Its findings are ranked, and a comment on the pull request counts them and shows the important ones. The review itself blocks nothing; the [merge rule](../../.agents/skills/orchestration/SKILL.md#6-merge) says which findings hold a merge and which small changes need no review.
- A Worker's report and a passing Check are not acceptance. A change at a boundary with the outside is accepted on a real run ([evidence map](../../.agents/project.md#evidence-map)).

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

## Get simpler as AI gets better

System should be able to get simpler as AI gets better, instead of accumulating scaffolding. Remove scaffolding when a matched trial shows an existing tool meets the same criteria with less cost or operator effort. Preserve recovery, authority, the Work record and its evidence. The executor may change without rewriting the task or grandfathering an earlier result.

The independent review costs more than it returns if a measured period shows it finding nothing that the Check and the Worker's own Preflight had not found. A [replay set](../../.agents/replay/README.md) that never tells two sets of instructions apart says the same of replays.
