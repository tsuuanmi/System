---
type: requirement
status: active
decided-by: [ADR-0001, ADR-0009]
related: [requirements/vision, requirements/philosophy, requirements/stability, architecture/system-architecture, governance/documentation]
---

# Purpose

System lets one operator delegate bounded work that stays reviewable across sessions, workers and devices. It owns continuity, authorization and evidence, not the entire AI toolchain.

## Target outcomes

| Kind of work | What an accepted result must demonstrate |
| --- | --- |
| Engineering | A system, integration, workflow or pipeline meets its operational, reliability and data constraints. |
| Development | A request becomes a concrete application, service, tool or change that meets the requested behavior on the exact version delivered, inside the architecture of its repository, with the checks that show it named. |
| Scientific Research | A whole line of research, not one result, names the proposed direction it serves, goes on and changes with its findings and the operator's steering, and ends in a result that can be put to use (a research result, a development pipeline or a workflow) or in a stated reason to stop. A single result, a scoped claim or analysis, has traceable sources or reproducible methods, with counterevidence, uncertainty and limitations stated. Confirming citations is not proof of the claim. |

System plans three bundled Workflows, `engineering`, `development` and `research`, on one control plane: one Work ledger, one Artifact store, one set of contracts. They differ in method and acceptance criteria, not in engine. One Intent can combine them. A line of research as the table describes it is intent: a `research` Work answers one Task, and a Coordinator takes the line from one Work to the next. The first slice in the [Plan](../../PLAN.md) implements only `development`: one Worker carries the whole task, and the merge Check is separate. The bundled text Workflows compose Worker steps; `research` also uses citation Verifiers, and in `engineering` a program, not a Worker's judgement, says whether each limit is kept. No use case is qualified until the relevant checks pass.

## Requirements

- **Use existing clients.** A Coordinator can use a client such as Claude Projects for conversation and coordination. Use MCP as the client boundary; keep the Work record independent of chat context.
- **Recover the same Work.** After an interruption, reopen by ID. Show what is running or waiting, what evidence remains, and who must act next. Do not promise that unrecorded context or partial output can be recovered.
- **Verify before accepting.** Record the subject, criteria and verifier version so a Verdict cannot be applied to a changed result. Distinguish successful execution, passing checks and actual acceptance. In the [Development phase](../architecture/component-boundaries.md#profile-and-the-development-phase), the single Check can pass and make the exact candidate eligible for integration. Any Verdict for that Check applies only to its exact subject and criteria, not to the broader Work outcome. The citation Verifier checks quoted words, not entailment. Without a Verifier for the Work outcome, show it as unverified and record any human acceptance separately.
- **Act within delegated authority.** Require the relevant approval for sensitive or irreversible external changes. Hold unknown effects for reconciliation rather than retrying them blindly.
- **Use the best authorized path.** Prefer one capable executor when it can deliver the whole outcome. Reuse existing tools, providers and compute; match each step to its permissions and data location. Add parallelism or infrastructure only for a demonstrated gap. System builds on DSH, Cordis and the official MCP SDK and reuses existing tools before writing its own ([stack](../architecture/system-architecture.md#stack-and-reuse), [ADR-0001](../decisions/ADR-0001-control-plane-boundaries.md)).

## Non-goals

Do not build a second chat UI, project-memory system, general-purpose coordinator or model runtime to prove the core. Do not assume provider limits, data access or idle compute grant authority. Multi-tenant operation is outside the initial scope.

## Success measures

Two measures decide whether System is worth its cost: **accepted outcomes per operator act** and **cost per accepted outcome**. Compare them with the best authorized whole-task baseline.

Use matched tasks, inputs and acceptance criteria. Record time, cost and operator actions from the first run, distinguishing Check results from human acceptance and Verifier judgments. Compare Verifier-qualified outcomes only within the applicable Verifier criteria.

Also report latency, repeat failures, escaped defects and recovery fidelity. State denominators, and report missing observations as unknown. Do not count messages or completed runs as accepted outcomes.

[Architecture](../architecture/README.md) explains ownership. [Stable release qualification](stability.md) defines the evidence for a release claim.
