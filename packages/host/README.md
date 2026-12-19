---
description: "Host readiness, drain, shutdown and initial component assembly."
kind: "package-reference"
---

# Host Lifecycle

## Summary

Status: Planned.

Host readiness, drain, shutdown and initial component assembly.

**Design placement:** Host lifecycle component and composition root in `host`; `work` owns Work state.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

## Use this package

A run environment opens the Host, waits for readiness and drains safely before relinquishing ownership.

## Understand the implementation

### Design concept

- Validate the configured services and report readiness before accepting Work.
- Coordinate startup, drain and shutdown around the Work controller.

### Boundary

The Host lifecycle owns service availability, not Item selection, Work
transitions or the caller protocol. It does not create another Work ledger.

### First acceptance check

Start with a required service missing and observe a named readiness failure.
Start with valid services, drain and restart, then read the same admitted
Work ID without a duplicate admission.

## Further Exploration

[Component boundaries](../../docs/architecture/component-boundaries.md#proposed-placement)
and the [System architecture](../../docs/architecture/system-architecture.md).

## Model Experience

A ready Host has one authority over the store; a second owner must not disturb existing Work.

## Known Limitations and Deferred Work

No managed service or universal cloud/platform support is claimed.
