---
type: requirement
status: active
decided-by: [ADR-0001, ADR-0009]
related: [requirements/vision, requirements/philosophy, requirements/stability, architecture/system-architecture, governance/documentation]
---

# Purpose

System is a durable Work control plane for one operator. It records authorized Work, immutable Artifacts, exact-subject evidence and unresolved decisions. Callers handle conversations; replaceable Workers handle execution.

## Target outcomes

| Direction | What an accepted result must demonstrate |
| --- | --- |
| Engineering | A system, integration, workflow or pipeline meets its operational, reliability and data constraints. |
| Development | An application, service, tool or change meets the requested behavior on the exact version delivered. |
| Scientific Research | A scoped claim or analysis has traceable sources or reproducible methods, with counterevidence, uncertainty and limitations stated. Confirming citations is not proof of the claim. |

These are target outcomes, not three shipped Workflows. They use one Work ledger, one Artifact store and one set of contracts. The current slice and its limits are in [Architecture](../architecture/system-architecture.md#current-development-slice); rollout order is in the [Plan](../../PLAN.md).

## Requirements

- **Use existing callers.** Reuse existing conversation and coordination tools, such as Claude Projects or Claude Code. Keep the Work record independent of chat history and use the shared caller contract through MCP or the CLI.
- **Recover the same Work.** After an interruption, reopen by ID. Show what is running or waiting, what evidence remains, and who must act next. Do not promise that unrecorded context or partial output can be recovered.
- **Verify before accepting.** Record the subject, criteria and verifier version so a Verdict cannot be applied to a changed result. Distinguish successful execution, passing checks and actual acceptance. While the Verifiers are disabled in the [Development phase](../architecture/component-boundaries.md#profile-and-the-development-phase), the single build-and-test Check can pass and make the exact candidate eligible for integration. Any Verdict for that Check applies only to its exact subject and criteria, not to the broader Work outcome. Without a Verifier for the Work outcome, show it as unverified and record any human acceptance separately.
- **Act within delegated authority.** Require the relevant approval for sensitive or irreversible external changes. Hold unknown effects for reconciliation rather than retrying them blindly.
- **Use the best authorized path.** Prefer one capable executor when it can deliver the whole outcome. Reuse existing tools, providers and compute; match each step to its permissions and data location. Add parallelism or infrastructure only for a demonstrated gap. System builds on DSH, Cordis and the official MCP SDK and reuses existing tools before writing its own ([stack](../architecture/system-architecture.md#stack-and-reuse), [ADR-0001](../decisions/ADR-0001-control-plane-boundaries.md)).

## Non-goals

Do not build a second chat UI, project-memory system, general-purpose coordinator or model runtime to prove the core. Do not assume provider limits, data access or idle compute grant authority. Multi-tenant operation is outside the initial scope.

## Success measures

Two measures decide whether System is worth its cost: **accepted outcomes per operator act** and **cost per accepted outcome**. Compare them with the best authorized whole-task baseline.

Match tasks, inputs, budgets and acceptance criteria with the direct whole-task baseline. Count an accepted deliverable once; include failed and repeated runs in total cost. Record operator time and interventions separately. Distinguish a Check pass, human acceptance and a Verifier judgment; compare Verifier-qualified outcomes once that evidence is available.

Also report latency, repeat failures, escaped defects and recovery fidelity. State denominators, mark zero-denominator rates undefined, and report missing observations as unknown. Do not count messages or completed runs as accepted outcomes.

[Architecture](../architecture/README.md) explains ownership. [Stable release qualification](stability.md) defines the evidence for a release claim.
