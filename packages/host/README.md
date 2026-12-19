# Host Lifecycle

Status: Planned.

## Responsibilities

- Validate the configured services and report readiness before accepting Work.
- Coordinate startup, drain and shutdown around the Work controller.

## Boundary

The Host lifecycle owns service availability, not Item selection, Work
transitions or the caller protocol. It does not create another Work ledger.

## First acceptance check

Start with a required service missing and observe a named readiness failure.
Start with valid services, drain and restart, then read the same admitted
Work ID without a duplicate admission.

[Component boundaries](../../docs/architecture/component-boundaries.md)
