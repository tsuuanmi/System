---
id: ADR-0044
type: decision
status: proposed
date: 2026-12-12
summary: "Proposed: System invests in what grows in value as models get smarter (the Work and Artifact ledger, exact-subject verification, effects, the operator's authority, the Intent and the headline measure, a provider-neutral Worker registry) and marks what makes up for a model's weakness as scaffolding, tried without on the next 20 real Works when a model changes and deleted when nothing is worse; authority has three levels and never grows with capability alone; an Item is clear, not small; no replay machine is built; the web Runtime is a durable channel with three stop conditions."
related: [ADR-0003, ADR-0012, ADR-0013, ADR-0018, ADR-0019, ADR-0020, ADR-0026, ADR-0029, ADR-0031, RES-0033]
---

# Build for a smarter model

Proposed. The operator set the principle on 2026-12-12 (Charter philosophy 15) and settled the decisions below the
same day in a grilling session; the analysis is the product-direction report of that day.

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

1. **A discipline against wasted work, not a market strategy.** System serves one operator (Charter), so there is no
   competitor to hold off. The principle is applied to avoid building what will be thrown away; it asks for no work
   on onboarding, several operators or an experience for other people.
2. **The durable core is named.** The parts that are worth more with a smarter model are System's investment: the
   Work and Artifact ledger and the controller's replay of it (ADR-0003), verification bound to the exact Artifact,
   the effect record and its reconciliation, Approvals and the Sandbox, the operator-settled Intent and the headline
   measure (verified Items merged per operator act), and the provider-neutral Worker registry (ADR-0018).
3. **Capability is not authority; authority has three levels.**
   - *Never a model's:* settling an Intent, accepting a result in a Verifier's place, changing a Gate path (checks,
     verifiers, authority), confirming a statement about the world. The operator's authority is the point here, not
     a model's weakness, so the operator's experience is built here first: settling an Intent and reading evidence
     as fast as possible.
   - *Delegated on a measure:* procedural decisions the operator only repeats, as the release a caller carries out
     (ADR-0019, ADR-0020). A kind of decision may be delegated when the operator changed nothing in 20 of them in a
     row and it can be undone; each delegation is its own recorded decision.
   - *A model may block, never accept* (ADR-0013, unchanged): a Model check runs in shadow until its precision is
     measured.

   ADR-0012 (the Host never picks an Item) stands.
4. **Scaffolding says what it makes up for.** Guidance or structure that makes up for a model's weakness names, where
   it is written, the weakness and what would show it is no longer needed. Today's known scaffolding:
   - the procedure in `packages/workflows/prompts/implement.md`, beyond the contract of its outputs and the
     Preflight checks;
   - the context pack a caller writes into a Task (PLAN, FL 2026-11-15), which stays optional;
   - the Workflows `review` and `maintain`, which run several Workers where one of the best tier may do;
   - the caller's judgement rules of the skill `item-line`; the Anchor rule of ADR-0029 is evidence and is durable.

   `research-lanes` and `brainstorm` are not scaffolding: two Providers give two independent views, which one model
   does not give itself however capable.
5. **New scaffolding pays when it is added.** A prose Guardrail or a prompt rule is added only when it cannot be a
   deterministic check, and it carries its removal condition.
6. **Scaffolding is tried without, on real Works.** When a new model is admitted to the registry, the scaffolding is
   switched off for the next real Works and judged by the measures System already has (Items merged on their first
   Work, Escaped defects). No worse after 20 Works: it is deleted (the third rule of "unused code" in AGENTS.md).
   Worse: it is switched on again and the reason is written where it lives. `review` and `maintain` are tried this
   way now, with one Worker of the best tier. Recorded Works are the data for every such comparison; **no machine
   that replays recorded Works on a candidate is built**.
7. **An Item is clear, not small.** Q37 ("one Item fits one Worker attempt, about an hour") goes: a model does long
   work, and splitting small is where defects entered (since 2026-12-07 almost every Escaped defect began in an Item
   line a caller wrote). An Item is split only where its parts are independent, and a good Item is one whose
   requirement is clear. The Item stays the unit a caller submits. Making the Intent the unit (one Work takes an
   Intent, and the Worker records its parts as Items with their evidence) changes ADR-0012 and needs its own ADR;
   it is opened when 20 Items in a row with a budget of four hours or more merge on their first Work.
8. **What is not built.** No deterministic planner, multi-agent graph, memory layer or tool wrapper for a model. Of
   the three graphs of the [Vision](../requirements/vision.md), the evidence graph comes first; a decomposition is an
   Artifact a model proposes (`plan.yaml`), and the execution graph stays as thin as `(after:)`.
9. **The web Runtime is a durable channel, with stop conditions.** `runtime-web` (ADR-0026) does not make up for a
   model's weakness: it reaches what the providers' websites offer, which grows (new models and features often reach
   the Site first), and quota the operator already pays for. It grows by data, a UI map per Site, not by code per
   Site. Three conditions bound it:
   - no Workflow runs on the web Runtime alone: today only it declares `web.search`, so `research` depends on it;
     at least one CLI Runtime declares `web.search` too;
   - when more than 1 in 10 web attempts of a release window fail as a Process failure of a stale UI map (ADR-0031),
     no new Site is added until the rate is back under it;
   - an Account a provider locks for automation ends the channel for that provider; System does not work around it.

## Considered

- **Keep building structure for today's models.** It raises today's success rate and is removed within months; the
  cost is paid twice.
- **Let a smarter model accept its own results.** A model that writes more output makes checking more necessary, not
  less; it breaks ADR-0013 and the Charter non-goal "a model that accepts a result".
- **A replay machine over recorded Works as an evaluation set.** A rerun of a model differs each time and one
  operator's Works are few, so a comparison would need many repeats to mean anything; the next real Works and the
  existing measures answer the same question at no cost.
- **The Intent as the unit of delegation now.** There is no measure yet that a Worker carries a long Item, and
  Charter 14 puts use before a new mechanism; decision 7 names what opens it.
- **A registry of scaffolding in its own file.** It would restate what the prompt, Workflow or PLAN line already says;
  the mark stays where the scaffolding is written.

## Consequences

- Each new ADR and Item that adds Worker-facing guidance or structure says in one line whether it is durable or
  scaffolding.
- Items carry out decisions 4, 6 and 7 (marks, the trial of `review` and `maintain`, the Item rule in PLAN, the
  workflows README and the skill `item-line`) and the first condition of decision 9. None of them blocks the stable
  release gate (Charter philosophy 14).
