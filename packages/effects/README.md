---
description: "Authorized external changes and reconciliation of uncertain outcomes."
kind: "package-reference"
---

# Effects

## Summary

Status: Planned.

Authorized external changes and reconciliation of uncertain outcomes.

**Design placement:** Effect-port implementations in deferred `effects`; each write needs separate authority.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

## Use this package

An authorized Work requests a change bound to its exact subject and reads the recorded outcome before retrying.

## Understand the implementation

### Design concept

- Apply only authorized external changes with a stable operation ID and exact subject.
- Reconcile uncertain outcomes by reading the destination. Retry a proven absent effect only while it remains authorized.
- Update an integration target only to the exact checked candidate and only while its expected base still matches.

### Boundary

The Work controller records intent and outcome. Policy grants authority; verifiers issue Verdicts. An effect receipt is not a Verdict, and Workers do not need general publication credentials.

### First acceptance check

Use a disposable remote that applies an update but drops its reply. Recover the outcome and confirm exactly one mutation under the same operation ID. Refuse an update when the base changes or the Approval names another subject.

## Further Exploration

[Component boundaries](../../docs/architecture/component-boundaries.md#proposed-placement)
and the [System architecture](../../docs/architecture/system-architecture.md).

## Model Experience

A dropped response cannot be reported as success or cause a duplicate external mutation.

## Known Limitations and Deferred Work

No external effect adapter is enabled before subject-bound approval and uncertain-outcome tests pass.
