---
summary: What System must deliver, for which kinds of work, what it leaves out and how success is measured
related: ["[[docs/decisions/ADR-0001-control-plane-boundaries]]", "[[docs/decisions/ADR-0009-development-phase]]", "[[docs/requirements/vision]]", "[[docs/requirements/philosophy]]", "[[docs/requirements/stability]]", "[[docs/architecture/system-architecture]]"]
---

# Purpose

System lets one operator delegate bounded work that stays reviewable across sessions, workers and devices. It owns continuity, authorization and evidence, not the entire AI toolchain.

## Target outcomes

| Kind of work | What an accepted result must demonstrate |
| --- | --- |
| Engineering | A system, integration, workflow or pipeline meets its operational, reliability and data constraints. |
| Development | A request becomes a concrete application, service, tool or change that meets the requested behavior on the exact version delivered, inside the architecture of its repository, with the checks that show it named. |
| Scientific Research | A whole line of research, not one result, names the proposed direction it serves, goes on and changes with its findings and the operator's steering, and ends in a result that can be put to use (a research result, a development pipeline or a workflow) or in a stated reason to stop. A single result, a scoped claim or analysis, has traceable sources or reproducible methods, with counterevidence, uncertainty and limitations stated. Confirming citations is not proof of the claim. |

Three bundled Workflows serve these kinds of work: `engineering`, `development` and `research`. They share one Work ledger, one Artifact store and one set of contracts, and differ in method and acceptance criteria. One Intent can combine them. A line of research as the table describes it is intent: a `research` Work answers one Task, and a Coordinator takes the line from one Work to the next. No use case is qualified until the relevant checks pass.

## Requirements

- **Use existing clients.** A Coordinator can use a client such as Claude Projects for conversation and coordination. Use MCP as the client boundary; keep the Work record independent of chat context.
- **Recover the same Work.** After an interruption, reopen by ID. Show what is running or waiting, what evidence remains, and who must act next. Do not promise that unrecorded context or partial output can be recovered.
- **Verify before accepting.** Record the subject, criteria and verifier version so a Verdict cannot be applied to a changed result. Distinguish successful execution, passing checks and actual acceptance. A Verdict covers only its exact subject and criteria, not the broader Work outcome ([Development phase](../architecture/development-phase.md)). Without a Verifier for the Work outcome, show it as unverified and record any human acceptance separately. For a Work with a pull request the merge records the acceptance: the operator's own, or a Coordinator's [on the operator's behalf](../decisions/ADR-0010-task-and-pull-request.md#review-and-merge), so it does not show by itself that a person judged the result. Not built: an operation that records the acceptance of a Work without a pull request.
- **Act within delegated authority.** Require the relevant approval for sensitive or irreversible external changes. Hold unknown effects for reconciliation rather than retrying them blindly.
- **Use the best authorized path.** Prefer one capable executor when it can deliver the whole outcome. Reuse existing tools, providers and compute; match each step to its permissions and data location. Add parallelism or infrastructure only for a demonstrated gap. What System reuses is in the [package index](../architecture/built-on.md), and why in [ADR-0001](../decisions/ADR-0001-control-plane-boundaries.md).

## Non-goals

Do not build a second chat UI, project-memory system, general-purpose coordinator or model runtime to prove the core. Do not assume provider limits, data access or idle compute grant authority. Multi-tenant operation is outside the initial scope.

## Success measures

Two measures decide whether System is worth its cost: **accepted outcomes per operator act** and **cost per accepted outcome**. Compare them with the best authorized whole-task baseline. Not built: a record of operator acts, so the [report](../operations/work-and-clients.md#read-the-report) cannot give the first measure, and a Coordinator counts the acts at each release.

Use matched tasks, inputs and acceptance criteria. Record time, cost and operator actions from the first run, distinguishing Check results from human acceptance and Verifier judgments. Compare Verifier-qualified outcomes only within the applicable Verifier criteria.

Also report latency, repeat failures, escaped defects and recovery fidelity. State denominators, and report missing observations as unknown. Do not count messages or completed runs as accepted outcomes.

[Architecture](../architecture/system-architecture.md) explains ownership. [Stable release qualification](stability.md) defines the evidence for a release claim.
