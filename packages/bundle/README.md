---
description: "Explicit wiring of selected implementations and lifetime boundaries."
kind: "package-reference"
---

# System Bundle

## Summary

Status: Planned.

Explicit wiring of selected implementations and lifetime boundaries.

**Design placement:** Composition root inside `host`, not a separate controller or a plugin.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

## Use this package

The Host composition selects explicit implementations and checks required services before making an entry point ready.

## Understand the implementation

### Design concept

- Wire the configured storage, Work controller and adapters to their declared interfaces.
- Declare which components are required, which are optional, and what each one depends on.
- Make the effective composition inspectable. An optional adapter starts only when enabled and its dependencies are available.

### Boundary

Composition selects implementations. Each component owns its behavior; the bundle does not admit Work, evaluate evidence, grant permissions or register test substitutes in a production configuration.

### First acceptance check

Start an isolated Host with the minimal configuration. Confirm that only the declared components load and an optional adapter stays inactive. Remove a required dependency and verify that startup names it and refuses to admit Work.

## Further Exploration

[Component boundaries](../../docs/architecture/component-boundaries.md#proposed-placement)
and the [System architecture](../../docs/architecture/system-architecture.md).

## Model Experience

Missing required capabilities block readiness; absent optional capabilities stay explicit.

## Known Limitations and Deferred Work

Keep composition within the initial Host unless independent distribution or lifecycle requires a separate entry.
