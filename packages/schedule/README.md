---
description: "Bounded recurring Work submission through the caller API."
kind: "package-reference"
---

# Scheduling

## Summary

Status: Planned.

Bounded recurring Work submission through the caller API.

**Design placement:** Deferred caller using `api`; not a Host plugin, a second scheduler layer or a second ledger.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

## Use this package

An authorized schedule selects eligible Work as a caller and reports what it actually admitted or why it skipped.

## Understand the implementation

### Design concept

- Act as a deterministic caller under authorized recurring rules. Pin the selected Item version and reject a stale selection.
- Resolve ambiguous admission against its recorded command ID. Do not overlap active or held work within the same schedule scope.
- Report idle, admitted, held, interrupted and failed firings separately.

### Boundary

Scheduling does not own a second queue or Work store, issue Approvals, or turn a report into a new Item. The Host owns admission, execution and recovery.

### First acceptance check

Overlap two firings and interrupt one after admission but before the reply. After restart, both resolve to the same Work. Refuse a stale Item version and report a no-ready-work firing as idle.

## Further Exploration

[Component boundaries](../../docs/architecture/component-boundaries.md#proposed-placement)
and the [System architecture](../../docs/architecture/system-architecture.md).

## Model Experience

A timer firing, an admitted Work and verified completion are three different observations.

## Known Limitations and Deferred Work

No scheduling daemon or default recurring execution is included in the first deployment.
