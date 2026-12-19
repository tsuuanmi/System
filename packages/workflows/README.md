---
description: "Versioned Workflow definitions resolved and pinned at admission."
kind: "package-reference"
---

# Workflow Definitions

## Summary

Status: Planned.

Versioned Workflow definitions resolved and pinned at admission.

**Design placement:** Declarative composition data validated by `work`; not executable plugins or a mandatory package.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

## Use this package

A caller selects versioned workflow data; the Work controller validates the definition and pins the resolved inputs.

## Understand the implementation

### Design concept

- Maintain reusable, versioned Workflow definitions as data.
- Describe steps, dependencies, inputs, outputs and required checks without embedding a runtime or provider choice.
- Make the definition and referenced instructions available for the Work controller to resolve and pin at admission.

### Boundary

This package supplies definitions. The Work controller validates and runs them; policy determines authorization. A definition does not grant capabilities, choose an Item or change a Work already admitted.

### First acceptance check

Admit Work against a small definition with a verifier, then change the definition before resuming the run. The same Work uses the pinned definition, while a new admission uses the change. Verify that a definition with an unresolved dependency is rejected before an Attempt starts.

## Further Exploration

[Component boundaries](../../docs/architecture/component-boundaries.md#proposed-placement)
and the [System architecture](../../docs/architecture/system-architecture.md).

## Model Experience

A definition change applies to new admission; it cannot silently change an admitted plan.

## Known Limitations and Deferred Work

Start with minimal versioned definitions. Separate packaging and dynamic graph expansion are deferred.
