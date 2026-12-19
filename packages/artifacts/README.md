# Artifact Store

Status: Planned.

## Responsibilities

- Validate versioned Artifact kinds and preserve immutable content,
  stable content-addressed IDs, subject and input references.
- Keep producer and Attempt provenance attributable, even when identical
  evidence is stored twice. Report missing required bytes as unavailable.

## Boundary

An ID does not grant read or export permission. The store records evidence;
it does not decide whether evidence is sufficient to pass a check.

## First acceptance check

Store the same typed content and input references from two fixture Attempts.
Both writes return the same ID; reading that ID returns the unchanged
content and both producer records.

[Component boundaries](../../docs/architecture/component-boundaries.md)
