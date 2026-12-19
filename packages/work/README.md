---
description: "Admission, policy enforcement and recovery through one durable Work ledger."
kind: "package-reference"
---

# Work Controller

## Summary

Status: Planned.

Admission, policy enforcement and recovery through one durable Work ledger.

**Design placement:** Work Controller, policy and Work Ledger in `work`; separate logical responsibilities within one package.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

## Use this package

An authorized caller supplies a Task or a versioned Workflow and receives a durable Work reference it can follow.

## Understand the implementation

### Design concept

- Validate Task scope and pin the resolved Workflow, input Artifact IDs,
  verification criteria and applicable policy before admitting Work.
- Own durable Work state, Attempt identities and command receipts.
  Recover admitted Work from its recorded transitions within policy.

### Boundary

The caller selects Items. Runtime adapters execute Attempts, verifiers
check results, and effect adapters apply separately authorized changes.
The controller coordinates those ports without owning their credentials.

### First acceptance check

Admit a one-step fixture, drop the submit reply, restart the Host and retry
with the same command ID and arguments. The caller gets the same Work ID;
the ledger shows one admission and one dispatch for the completed step.

## Further Exploration

[Component boundaries](../../docs/architecture/component-boundaries.md#proposed-placement)
and the [System architecture](../../docs/architecture/system-architecture.md).

## Model Experience

A caller can recover the same Work and the exact evidence it was admitted with.

## Known Limitations and Deferred Work

The actual persistence adapter and restart behavior need qualification on a real Host.
