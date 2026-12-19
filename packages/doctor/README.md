---
description: "Redacted Host, storage and composition diagnostics."
kind: "package-reference"
---

# Host Diagnostics

## Summary

Status: Planned.

Redacted Host, storage and composition diagnostics.

**Design placement:** Diagnostics component inside `host`; a probe does not repair business state.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

## Use this package

An operator requests a redacted diagnosis of readiness, transport or storage, with a next action rather than an automatic repair.

## Understand the implementation

### Design concept

- Report required and optional components, effective configuration and
  transport readiness without exposing credentials.
- Distinguish an unavailable probe, a failed probe and a passed probe. An
  authorized integrity scan reports missing or unreadable evidence separately.

### Boundary

Doctor diagnoses; it does not change profiles, repair records, authorize
policy or report a Work as verified. A storage write/read probe uses a
disposable record in an isolated diagnostics namespace and reports cleanup
failure.

### First acceptance check

Use a disposable Host with a disabled optional component and a storage
backend that returns the wrong probe value. Report the component as disabled
and storage as failed; prove no Work or Artifact record changed.

## Further Exploration

[Component boundaries](../../docs/architecture/component-boundaries.md#proposed-placement)
and the [System architecture](../../docs/architecture/system-architecture.md).

## Model Experience

Diagnostic output identifies an actionable problem without exposing credentials or changing business records.

## Known Limitations and Deferred Work

Start with Host-owned probes. Extract separate diagnostics only when independent reuse is demonstrated.
