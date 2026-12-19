---
description: "Test-only fixtures and system-level acceptance checks."
kind: "package-reference"
---

# System Tests and Fixtures

## Summary

Status: Planned.

Test-only fixtures and system-level acceptance checks.

**Design placement:** Test-only placement, outside the runtime composition.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

## Use this package

Contributors exercise observable behavior with disposable fixtures and distinguish synthetic proof from real integration evidence.

## Understand the implementation

### Design concept

- Provide deterministic Worker, Verifier and Effect test substitutes and reusable fixtures.
- Exercise the whole Work path through an isolated Host and public caller interface, including interruption and recovery.
- Cover failure as well as success without requiring provider accounts, credentials or a network connection.

### Boundary

Substitutes are enabled only by test configuration. They can prove the Work and evidence contracts in a controlled run, not readiness of a real provider, device or deployment.

### First acceptance check

Submit a fixture Task, interrupt its Attempt and restart the Host. Reopen the same Work through the caller interface and confirm its earlier Attempt is retained. Complete the retry and verify the Verdict identifies the new, exact Artifact and criteria; the fixture makes no real external change.

## Further Exploration

[Component boundaries](../../docs/architecture/component-boundaries.md#proposed-placement)
and the [System architecture](../../docs/architecture/system-architecture.md).

## Model Experience

A fixture reports exactly which claim it exercises; it is not a real provider qualification.

## Known Limitations and Deferred Work

Keep fixtures out of shipped composition. Add real integration checks without weakening isolation.
