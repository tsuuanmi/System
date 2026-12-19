---
description: "Isolated Attempt execution, cancellation and bounded partial output."
kind: "package-reference"
---

# Attempt Execution

## Summary

Status: Planned.

Isolated Attempt execution, cancellation and bounded partial output.

**Design placement:** Attempt execution inside proposed `runtime`; `work` owns the record and retry policy.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

## Use this package

The runtime uses this boundary to start, observe or stop one isolated execution. The Work record remains the caller’s way to follow it.

## Understand the implementation

### Design concept

- Run one Attempt in an isolated workspace from pinned inputs.
- Enforce cancellation and time limits, bound and redact diagnostics, and capture recoverable outputs.

### Boundary

Owns shared execution mechanics, not provider sign-in, Work scheduling, or acceptance. Adapters supply invocation details; the Work controller owns retry decisions.

### First acceptance check

Cancel a fixture process with a running child after it writes a declared output. Check that both processes stop, the captured output remains attributed to the Attempt, the base checkout is unchanged, and diagnostic output omits secret values.

## Further Exploration

[Component boundaries](../../docs/architecture/component-boundaries.md#proposed-placement)
and the [System architecture](../../docs/architecture/system-architecture.md).

## Model Experience

Unknown process termination is not a safe retry signal.

## Known Limitations and Deferred Work

The first supported process mode must prove isolation and cancellation before extending to remote execution.
