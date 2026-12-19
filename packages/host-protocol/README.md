---
description: "Typed caller operations, errors and request receipts."
kind: "package-reference"
---

# Host Protocol

## Summary

Status: Planned.

Typed caller operations, errors and request receipts.

**Design placement:** Shared caller contract in proposed `api`; no fixed transport or extension lifecycle.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

## Use this package

MCP and other callers use one typed contract and receipt identity. None depends on a specific local transport.

## Understand the implementation

### Design concept

- Define typed caller requests, results and errors shared by the CLI and MCP.
- Carry request identity and recovery information across connections.

### Boundary

The protocol defines how callers reach the Host, not the Host's lifecycle,
Work state or authorization policy. A caller's identity claim is not proof
of authority.

### First acceptance check

Round-trip a Work read through a client and server using the same schema.
An invalid request returns a typed error; an unprivileged approval request
is denied without adding an Approval to the Work record.

## Further Exploration

[Component boundaries](../../docs/architecture/component-boundaries.md#proposed-placement)
and the [System architecture](../../docs/architecture/system-architecture.md).

## Model Experience

Reconnect uses the same Work identity; rejected requests remain typed and observable.

## Known Limitations and Deferred Work

The application contract is planned; a required versioned wire transport is not selected.
