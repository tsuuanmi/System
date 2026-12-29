---
summary: How to decide what System reuses, builds, splits, adds and removes
related: ["[[docs/requirements/vision]]", "[[docs/requirements/purpose]]", "[[docs/architecture/system-architecture]]", "[[docs/architecture/built-on]]"]
---
# Philosophy

> **Build less. Reuse more. Verify outcomes. Stay replaceable. Do not build the wheel.**
>
> **Build for the best tools of tomorrow, using the best tools available today.**

## Reuse order

Start with the smallest option that can deliver a verified result:

| Step | What it asks |
| --- | --- |
| Reuse | Does an existing tool or system already do this? |
| Evaluate | Is its quality, cost and verifiability good enough here? |
| Integrate | Can System connect it behind a stable contract instead of copying it? |
| Build | What is still missing? Build only that |
| Replace | Does the better option pass the same task and criteria? Keep recovery and a way back before the old part goes |

What each package reuses: [built on](../architecture/built-on.md).

## Whole tasks first

One capable Worker may carry a whole task. Split it only for a stated reason:

- the parts are independent and can run in parallel;
- they need different expertise or access;
- a separate check needs a separate Worker;
- a measurement shows that splitting does better.

The number of agents is not a goal.

## Review sets the pace

A Worker writes a change in minutes; reading and proving it takes longer. So the number of Works in flight follows what can be reviewed properly, and effort goes first to a surer and cheaper review. A Worker on another Account than the writer's reads the change. The [merge rule](../../.agents/skills/orchestration/SKILL.md#6-merge) says which findings hold a merge. A change at a boundary with the outside is accepted on a real run ([evidence map](../../.agents/project.md#evidence-map)).

## The order of the steps

Every plan takes them in order, before its Task is written.

1. **Question each requirement.** Name who asked and what happens without it. The Operator's too is questioned, with a number or case; only they drop it.
2. **Delete.** Before adding, look for what to delete: how often and by whom it was used, and when last. A new part that does an old one's work replaces it in the same change. When nothing ever needs adding back, too little was deleted. Before a plan deletes features, tests, data or protections, ask the Operator one question for them all; a change's [surplus](../../.agents/skills/test/lean.md#delete-the-surplus) needs no asking.
3. **Simplify** only what is left.
4. **Make faster** the longest part, measured first, waiting counted.
5. **Automate last** what was done by hand several times and was worth doing, with a day to check it is still used.

## Add on evidence

Rules, checks and parts are added for what happened, not for what might:

- A correction that was needed twice becomes an instruction in the repository.
- An instruction that was written and broken again becomes a check by a program.
- A new part is added when a named Work failed for want of it, or when it removes an [Operator act](../../GLOSSARY.md). The [conditions for a deferred part](../../packages/README.md#before-a-deferred-part-is-added) still apply.

Two exceptions. Harm that cannot be undone is prevented before it happens: the Host refuses to publish a credential its Workers sign in with. And the Operator may decide one, written here: within its grant, the [findings loop](../architecture/findings-loop.md) may also start from a gap that research names, the code confirms and a number measures, or from a fault that running the code shows.

## Get simpler as AI gets better

Remove scaffolding when a matched trial shows that an existing tool meets the same criteria with less cost or effort. Keep recovery, authority, the Work record and its evidence. An independent review costs more than it returns once a measured period shows it finding nothing that the Check and the Worker had not found; a [replay set](../../.agents/replay/README.md) that never tells two sets of instructions apart says the same of replays.
