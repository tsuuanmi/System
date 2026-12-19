---
description: "Immutable Artifact identity, content and provenance."
kind: "package-reference"
---

# Artifact Store

## Summary

Status: Planned.

Immutable Artifact identity, content and provenance.

**Design placement:** Artifact Store in `artifacts`; a selected storage implementation is not access policy.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

## Use this package

A Worker or Verifier hands off a typed Artifact ID; a permitted reader can resolve the content and provenance it denotes.

## Understand the implementation

### Design concept

- Validate versioned Artifact kinds and preserve immutable content,
  stable content-addressed IDs, subject and input references.
- Keep producer and Attempt provenance attributable, even when identical
  evidence is stored twice. Report missing required bytes as unavailable.

### Boundary

An ID does not grant read or export permission. The store records evidence;
it does not decide whether evidence is sufficient to pass a check.

### First acceptance check

Store the same typed content and input references from two fixture Attempts.
Both writes return the same ID; reading that ID returns the unchanged
content and both producer records.

## Further Exploration

[Component boundaries](../../docs/architecture/component-boundaries.md#proposed-placement)
and the [System architecture](../../docs/architecture/system-architecture.md).

## Model Experience

Missing bytes, denied access and an unknown schema version must remain distinct.

## Known Limitations and Deferred Work

No storage backend, schema implementation or public package export has been chosen.
