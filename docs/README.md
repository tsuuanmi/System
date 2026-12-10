# System knowledge router

This index separates **current product intent and accepted architectural
direction** from implementation claims, proposals and exploratory evidence.
System is a fresh product. MVP-0 and Brainstorm are implemented in this
tree ([packages](../packages/README.md), [workflows](../packages/workflows/README.md));
source and tests are the authority for implementation behavior.

| Question | Canonical home | Authority |
|---|---|---|
| Why does System exist, and what must the smallest product prove? | [Product Charter](requirements/purpose.md) | Accepted product intent, with the success criteria |
| What is the longer-term Intent-to-evidence experience? | [Vision](requirements/vision.md) | Draft product direction, not currently implemented |
| When may System be called stable, and which two domains must it actually serve? | [Stable release](requirements/stability.md) | Accepted qualification policy (Intent `701b95cf11b4`); no release has passed it |
| How can every capability be modular and independently testable? | [Everything Is A Plugin](architecture/plugin-composition-principles.md) | Draft principles under accepted ADR-0017/0025 seams |
| Which responsibilities belong to System vs DSH? | [Control-plane architecture](architecture/control-plane.md) | Accepted architecture; implemented, source and tests rule |
| What does each architecture page cover? | [Architecture index](architecture/README.md) | Index of the architecture pages |
| Where does Workflow step order live? | [Workflow composition](architecture/workflow-composition.md) | External config; `system.workflow/v1` implemented |
| How do Workers exchange and verify results? | [Artifact-ID and verifier contracts](architecture/artifact-verification.md) | Accepted semantics; contracts implemented |
| How does one process own every Work, and how does it recover? | [Host](architecture/host.md) | Implemented; the crash and recovery invariants |
| How is a Work's history recorded and folded? | [Work record](architecture/work-record.md) | Implemented; events and derived facts |
| Why was the control-plane/DSH choice made? | [ADR index](decisions/README.md) | Accepted rationale |
| What external evidence or open tests inform the MVP? | [Research](research/README.md) | Exploratory, non-normative |
| What is finished, and what is open? | [`.system/items/`](../.system/items/), [PLAN.md](../PLAN.md) | `.system/items/`: one file per open Item; PLAN.md: finished milestones, standing decisions, future triggers |
| What do System's terms mean? | [GLOSSARY.md](../GLOSSARY.md) | The vocabulary |
| How does Brainstorm reuse Workers? | [Brainstorm architecture](architecture/brainstorm-composition.md) | Implemented; `packages/workflows/brainstorm.yaml` |
| How do I start, stop and diagnose the Host? | [Operations runbook](operations/README.md) | Current procedure |
| What does each MCP client offer `system mcp`? | [MCP clients](operations/mcp-clients.md) | Measured table |
| How is documentation organized and retired? | [Governance](governance/README.md) | Local documentation policy |
| How can another repo bootstrap governance? | [Portable bootstrap](governance/bootstrap.md) | Reusable, product-agnostic |

Rules for changing the docs: the [documentation profile](governance/documentation.md).
