---
description: "Exact Git identity, repository snapshots and isolated worktrees."
kind: "package-reference"
---

# Git

## Summary

Status: Planned.

Exact Git identity, repository snapshots and isolated worktrees.

**Design placement:** Repository tools in `git`; a library, not a plugin or publication authority.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

## Use this package

Workers and checks use the exact repository snapshot they were given; Git capture describes what changed, not whether it passes.

## Understand the implementation

### Design concept

- Resolve exact refs and read repository snapshots without altering them. Distinguish absence from a failed read.
- Allocate distinct worktrees at pinned commits and capture the exact resulting tree and parents.
- Clean up only the worktree allocated to the Attempt; a failed cleanup must not change a different worktree.

### Boundary

Repository operations do not decide what passes or grant merge or publication authority. A Git worktree is not a security sandbox.

### First acceptance check

Create two worktrees from one commit in a disposable repository. Capture and remove one; verify the expected tree, the untouched second worktree and the unchanged integration ref.

## Further Exploration

[Component boundaries](../../docs/architecture/component-boundaries.md#proposed-placement)
and the [System architecture](../../docs/architecture/system-architecture.md).

## Model Experience

A ref resolves to immutable identity before it is used as acceptance evidence.

## Known Limitations and Deferred Work

No forge integration, credentials management or arbitrary Git execution policy is implied.
