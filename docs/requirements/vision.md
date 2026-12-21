---
type: requirement
status: draft
related: [requirements/purpose, requirements/philosophy, architecture/system-architecture, governance/documentation]
---

# Vision

Give System a goal on your phone or workstation. Agree on scope, constraints and what would count as done. Leave it overnight. When you return on another device, find the deliverable, the evidence and the one decision that may still need you instead of replaying an agent conversation.

The advantage is **reliable delegation over days**, measured by outcomes someone can actually accept. More agents do not make a result more trustworthy. Better tools should make execution cheaper or better without forcing the operator to leave their preferred client or lose the Work already recorded.

```mermaid
flowchart LR
    Intent["Agree on goal, scope and proof"] --> Run["Run within delegated bounds"]
    Run --> Verify["Verify the exact result"]
    Verify --> Review["Review result and evidence"]
    Run --> Hold["Hold when a decision is needed"]
    Hold --> Review
```

Where useful, System should surface a next step the operator did not think to request: a question supported by the evidence already collected, a check that could disprove it, and a limit on cost or time. Sometimes the useful answer is that there is nothing to pursue. A suggestion is not permission to launch new work.

## First operator

The first operator is a technical individual, or the technical lead of a very small team, who already uses more than one AI subscription or provider, delegates work that lasts hours or days, and personally reviews the result. That operator can state acceptance criteria, feels the cost of lost context, quota interruptions and review, and can judge System from its own record. A large organisation and a non-technical consumer are not the first audience.

System is worth its overhead when work has several of these properties: it outlives one session or may be interrupted; its result needs reviewable evidence; another Account or Worker may have to continue it; it has an external effect to control; or it recurs, so quality and cost can be compared over time. A quick question, a short brainstorm, a task with no acceptance criteria, and a task one capable Worker finishes in one session do not need System. Sensitive work waits for the isolation and Approval its scope requires.

## Trust threshold

Leaving work overnight is earned by evidence, not by a feeling of autonomy. Before a scope is delegated unattended, its record shows: no Work lost and no step or external effect repeated after interruption; every external effect has recorded intent, authority and a reconciled outcome; `unverified`, Check passed, Verifier passed and human accepted are never conflated; escaped defects and Operator acts are no worse than the best whole-task baseline; and the credential, egress and isolation boundary is qualified in the target environment, with a safe stop or rollback. Until then the honest description is supervised delegation.

Responsibility stays separated when a result is wrong. The operator owns the goal, scope, criteria and the decision to accept, merge or publish. System owns executing inside the delegated authority, preserving evidence, not repeating work or effects, and never presenting an unverified result as verified. A Worker or provider answers under its own terms; that does not transfer System's responsibility for coordination. A failure freezes its evidence, names whether the fault was in the criteria, the Worker, the Verifier, policy or recovery, becomes a repair Task where repair is wanted, and joins the replay set when it escaped review.

## Reference point

Anthropic has described a research system in which a coordinator, a planning role it calls the "Professor" and many worker agents share the work ([Inside Anthropic, episode 2](https://www.anthropic.com/podcast/what-could-ai-help-us-discover)). System takes inspiration from the coordination pattern, with a goal of lower measured cost, more diverse Workers and no provider lock-in. Planning is optional: a Coordinator can submit bounded Work without it. That is a design goal, not a claim of implementation, parity or savings.

## Moat

The moat is the **acceptance record** of delegated work: who asked for what, under which criteria and authority, which Worker acted, what evidence was checked, who accepted the outcome, at what cost, and how the Work recovered. Orchestration and provider access are replaceable; that record is what compounds.

Each Work can enrich five assets no chat history holds:

| Asset | What accumulates |
| --- | --- |
| Evidence graph | Intent, Task, Work, Attempts, Artifacts, Checks, Verdicts, Approvals and outcomes, linked by exact subject. |
| Acceptance criteria | Criteria that proved decisive, ambiguous or blind to a defect, per kind of work. |
| Replay set | Recorded Tasks rerun on their base when a model, Worker, prompt or Workflow changes, so "better" is measured on matched work. |
| Routing economics | Cost, latency, quota, success, Operator acts and escaped defects per Worker, Account and Workflow. |
| Recovery record | Interruptions, substitutions and reconciled effects, proving work is neither lost nor repeated. |

Verified continuity, capability evolution and cost-efficient outcomes are consequences of that record: Work and evidence outlive the session, model or Worker; a new tool is qualified against the replay set and dropped without rebuilding System; and routing follows measured cost per accepted outcome, not the most expensive resource available.

If an outside system does all of this better and cheaper, System reuses it or simplifies itself. The [Philosophy](philosophy.md) explains how System decides what to build.

See [Purpose](purpose.md) for the commitments and [Plan](../../PLAN.md) for the first checkpoints.
