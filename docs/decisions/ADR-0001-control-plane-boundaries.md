---
id: ADR-0001
type: decision
status: proposed
summary: "System owns Work, evidence and authority; reuse composition without locking into a package layout."
related: [architecture/component-boundaries, RES-0004]
---

# Keep the control plane independent of the execution framework

## Context

Execution frameworks can manage adapters without owning Work. Coupling the Work ledger to their session or package structure would make replacement riskier.

## Decision

System owns durable Work, evidence and operator authority. Reuse a suitable framework for boot and adapter lifecycle; its sessions do not own Work. Do not add a second agent loop or plugin framework.

Separate stable contracts from implementations. Clients use protocol contracts; adapters do not import each other; Workflow definitions are data. Add packages only for clear ownership or dependency boundaries. Enforce dependency direction once source exists, use public entry points, and keep integration tests above the components they compose.

Compare no-change, configuration and replacement options with working examples, licenses, trust boundaries and exit costs. Replacement requires safe drain, reconciliation and a rollback path; hot reload is not proof of either.

## Consequences

No framework or package count is mandated. Judge changeability by first-Work success, recurring failures and time to verified resolution. Before replacing an adapter, prove that outstanding Work can drain or resume and that rollback preserves its records.
