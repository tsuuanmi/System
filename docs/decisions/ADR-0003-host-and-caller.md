---
id: ADR-0003
type: decision
status: proposed
summary: "Keep Work recovery in the Host and Item selection in the caller."
related: [architecture/control-plane, operations/recovery-and-releases, RES-0005]
---

# Resume admitted Work without letting the Host invent it

## Context

v1 moved from one process per command to a long-lived Host after shared-state races. Its first unattended selection loop sometimes did no work without clearly saying so.

## Proposed decision

Keep one authoritative Work ledger with serialized admission, transitions and durable command receipts. Resume admitted Work only within pinned authority, attempt budgets and recovery policy. A client that loses the Host must not create a competing store writer. One local writer was a v1 choice; any v2 topology must prove the equivalent invariant.

Use one caller application contract (MCP and a thin CLI where useful). Selection belongs to a caller; deterministic schedules choose only within authorized rules, deduplicate overlaps, and report no-op, failure or result explicitly. An approved discovery loop can propose tasks but has no implicit authority to start or publish them.

Recover through the same exact Work and its Artifacts. Keep an uncertain Worker slot occupied until the earlier Attempt is positively known to have stopped. Test a second restart as well as the first.

### Bounded schedules and reflection

For recurring research, use a declared Workflow, scope, cadence, budget and ordered questions. Admit at most one Work per firing under an idempotent firing ID. Keep the cursor and previous Work ID durably; do not rotate on a failed admission or while the previous Work is active or held. Produce a report Artifact, not an automatic new Item. The caller may propose follow-up against evidence but cannot expand Intent, accept a finding, or authorize effects.

Measure scaffolding on matched authorized Work: first-Work completion, escaped defects and operator effort. Split Work only when dependencies, independent judgment or measurable value justify it. v1 used a 20-Work comparison as precedent, not a v2 threshold.

## Consequences

Reuse existing callers and timers. Do not add a separate planner, queue or task ledger merely for scheduled execution.

## v1 sources

- [v1 ADR-0007](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0007-one-long-lived-host.md)
- [v1 ADR-0012](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0012-host-carries-works-on-never-picks-items.md)
- [v1 ADR-0020](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0020-the-scheduled-session-is-a-deterministic-caller.md)

- [ADR-0044 v1](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0044-build-for-a-smarter-model.md)
- [ADR-0046 v1](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0046-a-schedule-of-kind-work-runs-a-workflow-on-a-rotating-list-of-questions.md)
