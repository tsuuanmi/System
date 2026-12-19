---
description: "Check implementations and evidence for exact subjects and criteria."
kind: "package-reference"
---

# Verifiers

## Summary

Status: Planned.

Check implementations and evidence for exact subjects and criteria.

**Design placement:** Verifier implementations in `verifiers`, selected at a Verifier port without gaining approval authority.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

## Use this package

The Host passes an exact subject and criteria; a check supplies evidence and a typed outcome, not permission to publish.

## Understand the implementation

### Design concept

- Evaluate exact subject Artifacts against pinned, versioned criteria.
- Return a structured outcome with subject, criteria and evidence references,
  including check conditions needed to interpret the result. Missing or
  unusable evidence cannot pass.

### Boundary

Verifiers assess evidence; the Work controller binds the authoritative
Verdict. Verifiers neither modify the candidate nor authorize delivery.
Citation verification is not acceptance of a scientific claim.

### First acceptance check

Check a passing fixture tree, then change the tree so the same required test
fails. The second check reports failure against the new subject ID and does
not reuse the first tree's pass.

## Further Exploration

[Component boundaries](../../docs/architecture/component-boundaries.md#proposed-placement)
and the [System architecture](../../docs/architecture/system-architecture.md).

## Model Experience

Missing evidence or a different subject cannot reuse a passing Verdict.

## Known Limitations and Deferred Work

Introduce only the criterion families required by the first qualified Work.
