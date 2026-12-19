---
description: "Pinned installation, release switching and compatible rollback."
kind: "package-reference"
---

# Install and Release Switching

## Summary

Status: Planned.

Pinned installation, release switching and compatible rollback.

**Design placement:** Deferred `install` lifecycle tool, not a Host plugin or authorization path.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

## Use this package

An operator stages a pinned release and requests a qualified switch or compatible rollback.

## Understand the implementation

### Design concept

- Stage a release pinned to an exact commit, check startup compatibility and
  coordinate release switching with the Host's drain and readiness checks.
- Record the attempted switch and post-install result. Retain the previous
  release and keep installed code separate from durable Work and evidence.

### Boundary

Install neither grants release authority nor owns Work or Artifact state.
Rollback switches code only after compatibility is established; it does not
restore a database, rewrite records, or drop evidence to make a release fit.

### First acceptance check

On a disposable Host with an existing Work and its evidence, fail the
candidate's post-install check. Verify the previous release is active, the
failure is reported, and the original Work, Artifact and Verdict are unchanged
and readable. If rollback is incompatible, report it without mutating state.

## Further Exploration

[Component boundaries](../../docs/architecture/component-boundaries.md#proposed-placement)
and the [System architecture](../../docs/architecture/system-architecture.md).

## Model Experience

A deployment switch is not a restore or an implicit permission to publish.

## Known Limitations and Deferred Work

Defer executable installation and upgrade logic until there is a distributable release.
