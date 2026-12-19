---
description: "Thin terminal access to the shared caller API."
kind: "package-reference"
---

# Command-Line Interface

## Summary

Status: Planned.

Thin terminal access to the shared caller API.

**Design placement:** Caller adapter through `api`; general CLI parity is deferred, but a trusted operator route is required.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

## Use this package

A human uses a thin terminal entry point for trusted operations and receives typed results or a clear blocker.

## Understand the implementation

### Design concept

- Map terminal input to the shared caller operations.
- Present Work state, evidence references and actionable errors as readable
  output, with structured results for scripts where needed.

### Boundary

The CLI is a thin client. It does not execute Work, own state, grant
authority from terminal presence or define a separate caller contract.

### First acceptance check

Read an existing Work from a terminal and compare its ID, state and
Artifact and Verdict references with the Host response. When the Host is
unavailable, report a clear error and leave the Work record unchanged.
With MCP disabled but the Host healthy, exercise the authenticated operator
route on an exact held Work and refuse the same request from an ordinary caller.

## Further Exploration

[Component boundaries](../../docs/architecture/component-boundaries.md#proposed-placement)
and the [System architecture](../../docs/architecture/system-architecture.md).

## Model Experience

The CLI displays the recorded result or reason for refusal; it cannot invent a passing status.

## Known Limitations and Deferred Work

A general-purpose CLI is deferred. Retain the trusted operator path needed for recovery and approval.
