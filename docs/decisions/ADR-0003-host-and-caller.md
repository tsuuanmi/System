---
id: ADR-0003
type: decision
status: proposed
date: 2026-12-21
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

For recurring research, the operator declares one Schedule per Topic and Project in the Host's settings, with its Workflow, cadence and ordered Questions. The Host fires it itself and asks `systemd-analyze calendar` when its expression next elapses; it does no calendar arithmetic. Keep the next time, last Question and last Work durably. A Host returning after a stored time fires once for what it missed, then asks for the next time. A first start waits for its first time. Skip a Firing while the last Work, including a retry, runs, without queuing it.

Admit each Question under an idempotent firing key with its request written first. A refused admission leaves the position. A Firing whose Work failed has the same Question asked once more at once, under a retry key, including a failure while the Host was down. A failed retry starts nothing further; the next Firing asks the next Question. Produce a report Artifact, not an automatic new Item. The Coordinator may propose follow-up against evidence but cannot expand Intent, accept a finding, or authorize effects. No planner, queue or ledger is added.

Before a trial that removes model scaffolding, set a sample size and acceptance thresholds. Compare first-Work completion, escaped defects and operator effort on matched authorized Work. Split Work only when dependencies, independent judgment or measurable value justify it.

## Consequences

The Host fires declared Schedules and asks systemd only for the next elapse of their calendar expressions. It retries a failed Work's Question once, without adding a planner, queue or ledger. A Schedule's reason is visible in `host.status`; its trouble leaves the Host serving and other Schedules firing.

## Changes

- 2026-12-21: the operator decided that the Host fires Schedules declared in its settings, uses systemd for their next elapse, catches up once and asks a failed Question once more, without a planner, queue or ledger.
- 2026-12-20: aligned role and client wording with the glossary; no decision changed.
