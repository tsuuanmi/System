---
id: ADR-0001
status: accepted
date: 2026-12-20
summary: "System builds on DSH, Cordis and the MCP SDK; Work, evidence and authority stay its own."
related: ["[[docs/architecture/system-architecture]]", "[[docs/architecture/component-boundaries]]", "[[docs/requirements/philosophy]]"]
---

# Build on DSH and Cordis; keep Work independent of them

## Context

System needs composition, storage, process lifecycle, credentials and a way to isolate Attempts. It also needs an official MCP client boundary. The [Philosophy](../requirements/philosophy.md) favors composing maintained tools over building a parallel framework.

| Course | Benefit | Cost |
| --- | --- | --- |
| Plain Node process with a custom SQLite ledger and no framework | Fewer framework dependencies | System would own composition, configuration, process supervision and isolation integration. |
| DSH and Cordis with the official MCP SDK | Reuse the existing composition and service boundaries | System must qualify the combined versions, maintain any necessary patches and keep a rollback path. |

## Decision

Build on DSH and Cordis, and on the official MCP SDK. The operator decided this on 2026-12-19.

- **Composition** is a DSH Profile on Cordis: a list of Plugin rows, each enabled or disabled. System adds no plugin framework, no discovery beyond the Profile and no agent loop of its own.
- **Storage, process supervision, credentials and the Sandbox** come from DSH packages. Of these the Sandbox is not in use: its row is disabled, and [other means isolate an Attempt](../architecture/component-boundaries.md#proposed-placement). **Clients** reach System through MCP, using the official SDK.
- **Work, evidence and operator authority are System's own.** A DSH session or a Cordis context never owns Work. Clients share the application contract; adapters do not import each other; Workflow definitions are data. Add a package only for a clear ownership or dependency boundary.
- **Version candidates.** Qualify the published versions of the [stack](../architecture/system-architecture.md#stack-and-reuse) together before pinning them. Reassess each patch against the selected revision: application is not evidence that a patch is necessary or that its behavior is correct.
- **Reuse order.** Prefer supported existing tools as supplied; adapt a proven implementation only where needed, recording its source, revision and license. Build only missing Work-spine behavior. One end-to-end run demonstrates the tested path, not readiness for every client, provider or recovery case.

Before replacing a tool, compare leaving it, configuring it and replacing it, with working examples, licenses, trust boundaries and exit costs. A replacement needs a safe drain, reconciliation and a way back; hot reload proves neither.

## Consequences

Patches are a standing cost, reviewed at every DSH upgrade. A fault in DSH is System's fault to the operator.

Work records must stay readable without DSH's session model, or the framework cannot be replaced: before replacing an adapter, show that outstanding Work can drain or resume and that going back preserves its records. Judge changeability by first-Work success, recurring failures and time to a verified resolution.

The [package index](../../packages/README.md) holds the target layout.
