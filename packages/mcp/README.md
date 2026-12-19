---
description: "MCP views and calls over the shared Work API."
kind: "package-reference"
---

# Model Context Protocol Adapter

## Summary

Status: Planned.

MCP views and calls over the shared Work API.

**Design placement:** Caller adapter in `mcp`; no plugin is required for fixed SDK wiring.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

## Use this package

A caller uses the official MCP SDK boundary to submit inside scope, reopen the same Work and read its evidence.

## Understand the implementation

### Design concept

- Present the shared caller operations as typed tools using the official MCP SDK.
- Expose Work and Item reads, complete event pages, and Work-backed Tasks when
  the client supports them.

### Boundary

MCP presents Work, not a separate task store or source of authority.
Privileged actions require an authorized operator decision bound to the
exact subject. The adapter never handles provider secrets in model context.

### First acceptance check

From a supported MCP client, reconnect and read the same Work ID, its held
reason, and a complete event page. Continue from the returned sequence
without losing an event or submitting new Work.

## Further Exploration

[Component boundaries](../../docs/architecture/component-boundaries.md#proposed-placement)
and the [System architecture](../../docs/architecture/system-architecture.md).

## Model Experience

Client capabilities are not operator authority; missing features must not weaken confirmation.

## Known Limitations and Deferred Work

Client/tool parity and optional protocol features need real client qualification.
