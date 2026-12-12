---
id: ADR-0044
type: decision
status: proposed
date: 2026-12-12
summary: "Proposed: System invests in what grows in value as models get smarter (the Work and Artifact ledger, exact-subject verification, effects, the operator's authority, the Intent and the headline measure, a provider-neutral Worker registry) and treats what makes up for a model's weakness today (procedural prompts, caller-written context packs, the one-Item-per-attempt rule, multi-model ensembles) as scaffolding that says what it makes up for and is removed when a newer model no longer needs it; authority does not grow with a model's capability; the web Runtime is a durable channel to what providers' websites offer."
related: [ADR-0003, ADR-0012, ADR-0013, ADR-0018, ADR-0026, RES-0033, RES-0035]
---

# Build for a smarter model

Proposed. The operator set the principle on 2026-12-12 (Charter philosophy 15) and asked for this decision on how it
applies to System; the analysis is the product-direction report of the same day.

## Context

Models get more capable every few months. Code that makes up for what a model cannot do today has a short life: the
Claude Code team says no part of it is older than six months and cut most of its system prompt as models improved;
Hex removes several such workarounds a week ([source](https://ayushjj.github.io/knowledge-graph/insight/scaffolding-is-tech-debt-against-the-next-model)).
Agent harness structure (planner loops, tool wrappers, memory layers, multi-agent graphs) becomes debt, while data and
evaluation keep their value ([source](https://leehanchung.github.io/blogs/2026/05/08/hidden-technical-debt-agent-harness/)).

A smarter model does more work, for longer, with less help. The scarce things then are the operator's statement of
what they want, proof that a result is right, control of effects, and a record that can be measured. These are what
System already owns (Charter: the gate and the ledger). Some of System, though, makes up for today's models.

The test for a part of System: **if a model twice as capable arrived tomorrow, would this part be deleted, or be worth
more?**

## Decision

1. **The durable core is named.** The parts that are worth more with a smarter model are System's investment: the
   Work and Artifact ledger and its replay (ADR-0003), verification bound to the exact Artifact, the effect record and
   its reconciliation, Approvals and the Sandbox, the operator-settled Intent and the headline measure (verified Items
   merged per operator act), and the provider-neutral Worker registry (ADR-0018).
2. **Capability is not authority.** A smarter model takes over work, not the right to accept it. ADR-0012 (the Host
   never picks an Item) and ADR-0013 (a model chooses, a check accepts) stand. Authority widens only on a measured
   result, as a model check runs in shadow until its precision is measured.
3. **Scaffolding says what it makes up for.** Guidance or structure that makes up for a model's weakness (a rule in a
   Worker prompt, a prose Guardrail, a multi-model Workflow, a context pack) names, where it is written, the weakness
   and what would show it is no longer needed. Today's known scaffolding:
   - the procedure in `packages/workflows/prompts/implement.md`, beyond the contract of its outputs and the
     Preflight checks;
   - the context pack a caller writes into a Task (PLAN, FL 2026-11-15), which stays optional;
   - Q37, "one Item fits one Worker attempt", which follows today's task length; a limit belongs in a budget of time
     and cost, not in the size of an Item;
   - the Workflows that run several Workers on one question and merge their answers (`review`, `research-lanes`,
     `maintain`, `brainstorm`);
   - the caller's judgement rules of the skill `item-line`; the Anchor rule of ADR-0029 is evidence and is durable.
4. **Scaffolding goes on evidence.** When a new model is admitted to the registry, its scaffolding is switched off and
   compared on recorded Works; what no longer helps is deleted (the third rule of "unused code" in AGENTS.md). A
   multi-model Workflow is kept only while it beats one Worker of the best tier on the same Tasks.
5. **The ledger becomes the evaluation set.** Recorded Works (a Task, its base commit, its checks and its outcome) are
   the operator's own evaluation data, which no provider has. Using them to compare models, Workers and Workflows
   before a change is the first investment after the stable release; the method starts from RES-0035.
6. **What is not built.** No deterministic planner, multi-agent graph, memory layer or tool wrapper for a model. Of
   the three graphs of the [Vision](../requirements/vision.md), the evidence graph comes first; a decomposition is an
   Artifact a model proposes (`plan.yaml`), and the execution graph stays as thin as `(after:)`.
7. **The web Runtime is a durable channel, not scaffolding** (operator, 2026-12-12). `runtime-web` (ADR-0026) does
   not make up for a model's weakness: it reaches what the providers' websites offer, which grows (new models and
   features such as deep research often reach the Site first) and is a source of quota the operator already pays
   for. Today it is the only Runtime that declares `web.search`. It grows by data, a UI map per Site, not by code
   per Site; a Site that changed is repaired by the map check and the `site-map` skill, a repair a smarter model
   does better. A Site's feature enters as a capability in its map and is compared with other Workers on recorded
   Works like any Worker.

## Considered

- **Keep building structure for today's models.** It raises today's success rate and is removed within months; the
  cost is paid twice.
- **Let a smarter model accept its own results.** A model that writes more output makes checking more necessary, not
  less; it breaks ADR-0013 and the Charter non-goal "a model that accepts a result".
- **A registry of scaffolding in its own file.** It would restate what the prompt, Workflow or PLAN line already says;
  the mark stays where the scaffolding is written.

## Consequences

- Each new ADR and Item that adds Worker-facing guidance or structure says in one line whether it is durable or
  scaffolding.
- Items carry out decisions 3 and 4; decision 5 begins as an Intent for a `plan` Work. None of them blocks the
  stable release gate (Charter philosophy 14).
