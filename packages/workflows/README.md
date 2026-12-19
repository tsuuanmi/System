# Workflow Definitions

**Status: Planned.**

## Responsibilities

- Maintain reusable, versioned Workflow definitions as data.
- Describe steps, dependencies, inputs, outputs and required checks without embedding a runtime or provider choice.
- Make the definition and referenced instructions available for the Work controller to resolve and pin at admission.

## Boundary

This package supplies definitions. The Work controller validates and runs them; policy determines authorization. A definition does not grant capabilities, choose an Item or change a Work already admitted.

## First acceptance check

Admit Work against a small definition with a verifier, then change the definition before resuming the run. The same Work uses the pinned definition, while a new admission uses the change. Verify that a definition with an unresolved dependency is rejected before an Attempt starts.

[Component boundaries](../../docs/architecture/component-boundaries.md)
