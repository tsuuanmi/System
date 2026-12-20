---
id: ADR-0003
type: decision
status: proposed
date: 2026-12-20
summary: "Keep Work recovery in the Host and Item selection in the Coordinator."
related: [architecture/system-architecture, operations/recovery-and-releases, RES-0005]
---

# Resume admitted Work without letting the Host invent it

## Context

Clients can disconnect while Work is active. A schedule can fire without finding eligible work. Neither event should create another writer or leave the operator guessing what happened.

## Decision

Keep one authoritative Work ledger with serialized admission, transitions and durable command receipts. Resume admitted Work only within pinned authority, attempt budgets and recovery policy. A client that loses the Host must not create a competing store writer. Any storage topology must prove that concurrent clients cannot create divergent Work state.

Use one client application contract (MCP and a thin CLI where useful). Selection belongs to a Coordinator; deterministic schedules choose only within authorized rules, deduplicate overlaps, and report no-op, failure or result explicitly. An approved discovery loop can propose tasks but has no implicit authority to start or publish them.

Recover through the same exact Work and its Artifacts. Keep an uncertain Worker slot occupied until the earlier Attempt is positively known to have stopped. Test a second restart as well as the first.

### Bounded schedules and reflection

For recurring research, use a declared Workflow, scope, cadence, budget and ordered questions. Admit at most one Work per firing under an idempotent firing ID. Keep the cursor and previous Work ID durably; do not rotate on a failed admission or while the previous Work is active or held. Produce a report Artifact, not an automatic new Item. The Coordinator may propose follow-up against evidence but cannot expand Intent, accept a finding, or authorize effects.

Before a trial that removes model scaffolding, set a sample size and acceptance thresholds. Compare first-Work completion, escaped defects and operator effort on matched authorized Work. Split Work only when dependencies, independent judgment or measurable value justify it.

## Consequences

Reuse existing clients and timers. Do not add a separate planner, queue or task ledger merely for scheduled execution.

## Changes

- 2026-12-20: aligned role and client wording with the glossary; no decision changed.
