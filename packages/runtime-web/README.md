---
description: "Optional browser execution subject to provider rules and isolation."
kind: "package-reference"
---

# Web Runtime

## Summary

Status: Planned.

Optional browser execution subject to provider rules and isolation.

**Design placement:** Absent from the initial composition. If qualified later, a `browser` plugin is selectable and off by default.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

## Use this package

A separately approved browser execution mode can supply bounded research results under provider and account rules.

## Understand the implementation

### Design concept

- Provide optional browser-backed execution where the service explicitly supports the intended use.
- Keep authorized browser sessions isolated and return typed output or a clear unavailable status.

### Boundary

Owns browser-specific interaction, not Work state, permissions, or durable credentials. Core and CLI execution must not depend on a browser. Unsupported use, missing consent and expired sessions are stop conditions.

### First acceptance check

Use a local fixture site and two authorized test sessions with separate data. Check that neither session can read the other's data, and that an expired session produces no successful output. Run the core path with no browser enabled.

## Further Exploration

[Component boundaries](../../docs/architecture/component-boundaries.md#proposed-placement)
and the [System architecture](../../docs/architecture/system-architecture.md).

## Model Experience

Expired sessions or provider restrictions stop the attempt; unrelated Work keeps its own boundary.

## Known Limitations and Deferred Work

Omit browser dependencies from the initial build. Reconsider only for a permitted, measured capability gap.
