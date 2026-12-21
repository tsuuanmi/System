---
type: requirement
status: active
reviewed: 2026-12-21
related: [requirements/vision, requirements/purpose, architecture/system-architecture, architecture/component-boundaries, ADR-0001, ADR-0009]
---

# Philosophy

Two principles guide how System is designed:

> **Build less. Reuse more. Verify outcomes. Stay replaceable. Do not build the wheel.**
>
> **Build for the best tools of tomorrow, using the best tools available today.**

The [Vision](vision.md) says what System aims for and the [Purpose](purpose.md) says what it must deliver. This page says how to decide what System builds. The [`philosophy` skill](../../.agents/skills/philosophy/SKILL.md) is the checklist an agent runs when a change proposes building, adding or replacing a part; this page remains the canonical rule.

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

Reuse is a dependency, and a dependency is a risk System accepts on purpose. Each dependency that can break Work records why it was chosen, the qualified version, the contract or adapter that contains it, a real integration test, the condition that would replace it, and the exit and rollback path. A failure upstream should surface at that boundary, not inside the Work ledger. An unofficial protocol, such as a website Worker's, also records its terms, account and session limits, how a change is detected, and how it is switched off quickly; convenience never makes it the only path.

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

Review effort follows risk, not diff size alone. A small change with deterministic checks and no credential, data, isolation or external-effect boundary is reviewed lightly. A change across many modules or user-visible behaviour gets an evidence packet and an independent review. A change to credentials, sandbox, Approval, migration, publication or deletion gets a careful human review and a rollback. Work in flight is limited per risk tier by the review that tier needs.

The evidence packet is organised by acceptance criterion, not as a replay of the Worker's session: the criterion, the change that claims it, the Check or Verifier result on the exact candidate, what remains unverified, the residual risk, and any test deleted, skipped or loosened. Deterministic verification comes first — typecheck, tests, schemas, contract and boundary invariants, citation matching — then a reviewing Worker looks for logic errors and side effects, then the operator accepts. A reviewing Worker is a layer of evidence, never the only one: two models can share a blind spot.

Review itself is measured: escaped defects, findings that held, repair rounds, criteria met by the first Work, and review time and cost per accepted outcome. A defect that escapes review adds its Task to the replay set and, where one exists, becomes a deterministic check or a line in the evidence packet, so the bottleneck improves instead of only growing.

The [Plan](../../PLAN.md) says when each is built.

## Add on evidence

Rules, checks and parts are added for what happened, not for what might:

- A correction that was needed twice becomes an instruction in the repository: a line of `AGENTS.md` or a skill.
- An instruction that was written and broken again becomes a deterministic check.
- A new part (a package, a Workflow, a Gate) is added when a named Work failed for want of it, or when it removes an [Operator act](../../GLOSSARY.md). The [conditions for a deferred part](../../packages/README.md#before-a-deferred-part-is-added) still apply.

Harm that cannot be undone once it happens is prevented before it happens: the
Host refuses to publish a credential its Workers sign in with. The same exception covers a leaked credential, deleted or overwritten data, an unintended merge or publication, access to sensitive data, an external effect that cannot be reconciled, and a provider-terms violation. Those are settled by a threat model and a pre-mortem before the capability is enabled, not by waiting for the first incident. A further exception to adding on evidence is a decision of the operator, written here.

Each release reports its size beside its changes: source lines, test lines, packages and documents, plus counts of the operations of the client contract, the kinds of event of a Work's record and the Workflows distributed with the Host. There is no ceiling; a Task that raises one of these three counts says so in its goal. Growth that nobody decided is then seen.

## Get simpler as AI gets better

System should be able to get simpler as AI gets better, instead of accumulating scaffolding. Remove scaffolding when a matched trial shows an existing tool meets the same criteria with less cost or operator effort. Preserve recovery, authority, the Work record and its evidence. The executor may change without rewriting the task or grandfathering an earlier result.

Simplification is audited, not left to chance. Each release asks what can now be removed: a component a platform feature replaces, a Workflow one Worker now carries whole, a Check that no longer catches anything, a document that repeats another, a dependency whose reason has expired. A removal is qualified like a replacement, on matched tasks with recovery and rollback preserved.

## Development phase

Start with one exact-candidate build-and-test Check for integration. General
Verifiers and the dedicated Sandbox plugin are not required to bootstrap the
first slice, but the actual execution boundary must still meet the Work's
isolation and data-access requirements. A passing Check is not acceptance of
the whole Work. Expand the enabled profile at the documented milestones.

The canonical rule, including what is enabled when, is in [Component Boundaries](../architecture/component-boundaries.md#profile-and-the-development-phase); the reasons are in [ADR-0009](../decisions/ADR-0009-development-phase.md).
