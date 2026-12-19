---
id: ADR-0001
type: decision
status: accepted
date: 2026-12-19
summary: "System builds on DSH, Cordis and the MCP SDK; Work, evidence and authority stay its own."
related: [architecture/system-architecture, architecture/component-boundaries, requirements/philosophy, RES-0004]
---

# Build on DSH and Cordis; keep Work independent of them

## Context

System v1 ran on DSH and Cordis for composition, storage, processes, credentials and the Sandbox, and on the official MCP SDK at the caller boundary. That stack carried 3,221 Works. It also had a cost: four DSH packages needed local patches against a release candidate, and DSH takes feedback through Discussions only.

The [Philosophy](../requirements/philosophy.md) is to reuse before building. Two courses were weighed for the new codebase:

| Course | For | Against |
| --- | --- | --- |
| A plain Node process with its own SQLite ledger and no framework | Smallest dependency surface; no patches to carry | System would rebuild plugin lifecycle, configuration, storage, process supervision and the Sandbox, all of which exist and all of which v1 already exercised |
| DSH and Cordis again | Each of those needs is met by an existing tool; a disabled Plugin is a Profile setting, not code to write | System inherits DSH's faults and release cadence |

## Decision

Build on DSH and Cordis, and on the official MCP SDK. The operator decided this on 2026-12-19.

- **Composition** is a DSH Profile on Cordis: a list of Plugin rows, each enabled or disabled. System adds no plugin framework, no discovery beyond the Profile and no agent loop of its own.
- **Storage, process supervision, credentials and the Sandbox** come from DSH packages. **Callers** reach System through MCP, using the official SDK.
- **Work, evidence and operator authority are System's own.** A DSH session or a Cordis context never owns Work. Clients use protocol contracts; adapters do not import each other; Workflow definitions are data. Add a package only for a clear ownership or dependency boundary.
- **Versions.** The new workspace takes the current releases, not v1's pins. On 2026-12-19 those were DSH 0.3.0-rc.4, Cordis 4.2.1 and MCP SDK 2.6.0; v1 ran DSH 0.2.2-rc.5, Cordis 4.1 and MCP SDK 2.5.0. Each of v1's four DSH patches is judged again against the release taken: dropped where upstream fixed the fault, remade where it did not. Tried that day against 0.3.0-rc.4, the storage patch still applied and the other three did not apply as written.
- **Code is reused in this order:** existing tools as they are; v1 adapters that already work, ported close to verbatim with their source path and commit noted (the CLI Worker adapters, the MCP surface, the DSH wiring); new code only for the Work spine. v1's tests are not ported; one end-to-end run proves each port.

Before replacing a tool, compare leaving it, configuring it and replacing it, with working examples, licenses, trust boundaries and exit costs. A replacement needs a safe drain, reconciliation and a way back; hot reload proves neither.

## Consequences

Patches are a standing cost, reviewed at every DSH upgrade. A fault in DSH is System's fault to the operator.

Work records must stay readable without DSH's session model, or the framework cannot be replaced: before replacing an adapter, show that outstanding Work can drain or resume and that going back preserves its records. Judge changeability by first-Work success, recurring failures and time to a verified resolution.

No package count is mandated. The [package index](../../packages/README.md) holds the target layout.
