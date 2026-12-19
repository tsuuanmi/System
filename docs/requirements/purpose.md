---
type: requirement
status: active
related: [requirements/vision, requirements/stability, architecture/system-architecture, governance/documentation]
---

# Purpose

System lets one operator delegate bounded work that stays reviewable across sessions, workers and devices. It owns continuity, authorization and evidence, not the entire AI toolchain.

## Supported outcomes to pursue

| Direction | What an accepted result must demonstrate |
| --- | --- |
| Engineering | A system, integration, workflow or pipeline meets its operational, reliability and data constraints. |
| Development | An application, service, tool or change meets the requested behavior on the exact version delivered. |
| Scientific Research | A scoped claim or analysis has traceable sources or reproducible methods, with counterevidence, uncertainty and limitations stated. Confirming citations is not proof of the claim. |

These are three kinds of outcome, not separate engines or required phases. One Intent can combine them. No use case is qualified until the relevant checks pass.

## Requirements

- **Use existing callers.** A caller such as Claude Projects can handle the conversation and coordination. Use MCP as the client boundary; keep the Work record independent of chat context.
- **Recover the same Work.** After an interruption, reopen by ID. Show what is running or waiting, what evidence remains, and who must act next. Do not promise that unrecorded context or partial output can be recovered.
- **Verify before accepting.** Record the subject, criteria and verifier version so a Verdict cannot be applied to a changed result. Distinguish successful execution, passing checks and actual acceptance.
- **Act within delegated authority.** Require the relevant approval for sensitive or irreversible external changes. Hold unknown effects for reconciliation rather than retrying them blindly.
- **Use the best authorized path.** Prefer one capable executor when it can deliver the whole outcome. Reuse existing tools, providers and compute; match each step to its permissions and data location. Add parallelism or infrastructure only for a demonstrated gap.

## Non-goals

Do not build a second chat UI, project-memory system, general-purpose coordinator or model runtime to prove the core. Do not assume provider limits, data access or idle compute grant authority. Multi-tenant operation is outside the initial scope.

## Success measures

Compare verified outcomes per operator intervention with the best authorized whole-task baseline. Also report operator time, total cost, latency, repeat failures, escaped defects and recovery fidelity. Use the same acceptance criteria, publish denominators, and report missing observations as unknown. Do not count messages or completed runs as accepted outcomes.

[Architecture](../architecture/README.md) explains ownership. [Stable release qualification](stability.md) defines the evidence for a release claim.
