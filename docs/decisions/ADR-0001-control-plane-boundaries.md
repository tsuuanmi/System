---
id: ADR-0001
type: decision
status: proposed
summary: "System owns Work, evidence and authority; reuse composition without locking into a package layout."
related: [architecture/modules, RES-0004]
---

# Keep the control plane independent of the execution framework

## Context

v1 chose DSH/Cordis for boot and composition, then split responsibilities that a catch-all application mixed. Its package-split proposal was not accepted as written; later v1 ADRs captured the changes that actually took effect.

## Proposed decision

System owns durable Work, evidence and operator authority. Reuse a suitable framework for boot and adapter lifecycle; its sessions do not own Work. Do not add a second agent loop or plugin framework.

Separate stable contracts from implementations. Clients use protocol contracts; adapters do not import each other; Workflow definitions are data. Add packages only for clear ownership or dependency boundaries. Enforce dependency direction once source exists, use public entry points, and keep integration tests above the components they compose.

Compare no-change, configuration and replacement options with working examples, licenses, trust boundaries and exit costs. Replacement requires safe drain, reconciliation and a rollback path; hot reload is not proof of either.

## Consequences

No v1 framework or package count is mandated. Judge changeability by first-Work success, recurring failures and time to verified resolution, not a line-count budget.

## v1 sources

- [v1 ADR-0001](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0001-control-plane-on-dsh.md)
- [v1 ADR-0015](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0015-changeability-is-measured-not-budgeted.md)
- [v1 ADR-0017](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0017-plugin-boundaries-follow-dsh-seams.md)
- [v1 ADR-0022](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0022-system-app-splits-into-purpose-named-packages.md)
- [v1 ADR-0024](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0024-no-system-app.md)
- [v1 ADR-0025](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0025-packages-sit-in-layers.md)
