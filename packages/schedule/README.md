# Scheduling

Status: Planned.

## Responsibilities

- Act as a deterministic caller under authorized recurring rules. Pin the selected Item version and reject a stale selection.
- Resolve ambiguous admission against its recorded command ID. Do not overlap active or held work within the same schedule scope.
- Report idle, admitted, held, interrupted and failed firings separately.

## Boundary

Scheduling does not own a second queue or Work store, issue Approvals, or turn a report into a new Item. The Host owns admission, execution and recovery.

## First acceptance check

Overlap two firings and interrupt one after admission but before the reply. After restart, both resolve to the same Work. Refuse a stale Item version and report a no-ready-work firing as idle.

[Component boundaries](../../docs/architecture/component-boundaries.md)
