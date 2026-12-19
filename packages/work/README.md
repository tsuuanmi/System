# Work Controller

Status: Planned.

## Responsibilities

- Validate Task scope and pin the resolved Workflow, input Artifact IDs,
  verification criteria and applicable policy before admitting Work.
- Own durable Work state, Attempt identities and command receipts.
  Recover admitted Work from its recorded transitions within policy.

## Boundary

The caller selects Items. Runtime adapters execute Attempts, verifiers
check results, and effect adapters apply separately authorized changes.
The controller coordinates those ports without owning their credentials.

## First acceptance check

Admit a one-step fixture, drop the submit reply, restart the Host and retry
with the same command ID and arguments. The caller gets the same Work ID;
the ledger shows one admission and one dispatch for the completed step.

[Component boundaries](../../docs/architecture/component-boundaries.md)
