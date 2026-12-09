---
id: RES-0028
type: research
status: active
date: 2026-12-03
summary: Compare Beads issue graph, Dolt and Item/Claim/Work ownership with System.
related: [RES-0025, RES-0026, RES-0027, RES-0029, ADR-0002, ADR-0003, ADR-0012, ADR-0020, ADR-0025]
---

# Beads vs System: what is the work and who owns it?

**Evidence snapshot: 2026-12-03; research, not a proposal to replace System state.**
Upstream: [gastownhall/beads](https://github.com/gastownhall/beads) (MIT);
[core concepts](https://github.com/gastownhall/beads/blob/main/docs/core-concepts/index.md),
[architecture](https://github.com/gastownhall/beads/blob/main/docs/architecture/index.md),
[molecules](https://github.com/gastownhall/beads/blob/main/docs/workflows/molecules.md),
[gates](https://github.com/gastownhall/beads/blob/main/docs/workflows/gates.md),
[quickstart](https://github.com/gastownhall/beads/blob/main/docs/getting-started/quickstart.md).
Related [Gas City](https://github.com/gastownhall/gascity) uses a Bead Store to materialize
formula runs. Beads is a library/tool and issue store; Gas City is the controller
that orchestrates on top. Do not equate their responsibilities.

System baseline: [Work](../../packages/work/README.md),
[Workflow](../architecture/workflow-composition.md),
[Work record](../architecture/work-record.md),
[Schedule](../../packages/schedule/README.md),
[Artifact](../../packages/artifacts/README.md) and
[Items](../../.system/items/), dev 123741c094c1.
These are actual documented boundaries, but benchmark claims below are still hypotheses.

## The key distinction: Bead is closest to Item, not a Work

| Concept | Beads | System today | Semantic mismatch |
|---|---|---|---|
| Work requested | Bead / issue with title, description, type, status and acceptance text | Item in STATUS.md, or caller's Task | Item is an intention/eligible unit; not every Bead is admissible |
| Machine scheduling | Dependency-aware ready frontier: open, unblocked, unclaimed | Item eligibility in Work gate, readyCount and Scheduled Pass | System caller may choose Item; Host does not choose Items |
| Claim | Atomic claim through bd; Bead in progress | Item Claim ledger separate from admitted Work | Mapping two claims can cause split ownership |
| Execution history | Issue events, comments, optional molecule step beads | Durable Work events, step observations and Attempts | Beads issue close alone is not verified execution |
| Output evidence | Description, comments, issue attachments/metadata; user-defined | Immutable content-addressed Artifact IDs and provenance | No automatic equivalence or artifact hash transfer |
| Acceptance | Issue closed or gate condition met | Versioned exact-subject Verifier verdict, then effect/accept steps | Bead close never means System accepted |
| Dependencies | Typed edges: blocks, parent-child, discovered-from, related; other graph edges | STATUS (after/released) and Workflow dependsOn | Beads graph is cross-Item planning; System Workflow graph is per-Work execution |
| Workflow definition | Formula TOML/JSON -> instantiated molecule | Versioned YAML Workflow pinned as an Artifact | Definition and run identity differ |
| Coordination | Dolt history with native push/pull and branch/merge | DSH SQLite Work/Claim store; Git STATUS and repo history | Adding Dolt would create a second source of truth |
| Human gates | Gate Beads for human, timer, GitHub PR/CI | Approval, hold, verifier and effect records | Never map arbitrary gate closure to operator approval |

**Consequent insight:** The most transferable mechanism is the typed,
dependency-aware *Item graph with a ready frontier and provenance links*, not
the Dolt backend as a wholesale replacement for System Work.

## Beads mechanisms worth inspecting

### 1. Typed dependencies and provenance

- The default dependency types include blocking `blocks`, hierarchy
  `parent-child`, provenance `discovered-from`, and non-blocking `related`.
- `conditional-blocks` and `waits-for` are also blocking types of the core
  (`internal/types/types.go` at beads `c9d5848a9f84`), not of molecules only.
- More descriptive graph links include `duplicates`, `supersedes`,
  `replies-to` and `relates-to`.
- `bd ready --json` returns the unblocked frontier; the `--claim` form
  combines selection and claiming. Provenance can preserve a new issue found
  by an agent without silently making it admitted System work.
- System currently has explicit Item `(after: ...)` / `(released: ...)`
  semantics and an atomic Claim gate. This is **not a missing dependency
  feature**; the research question is whether additional typed edges
  improve explanation and prioritization without multiplying states.

### 2. Formula -> molecule -> ready steps

A formula is the HOW, a Bead is the WHAT. Instantiating a formula produces
a molecule (epic root + dependent child issues). The children are parallel
by default; explicit blockers impose ordering. A `bd ready --mol` query
returns runnable children; closed steps unblock their dependents. Beads
can bond two molecules, and gates can park work awaiting human/time/CI.

System **already** compiles one pinned Workflow DAG and dispatches all ready
steps concurrently subject to account availability. Beads molecules are not
evidence that System needs a new graph scheduler. Compare graph and control
semantics in [RES-0029](RES-0029-typed-graph-work-execution.md).

### 3. Multi-writer persistence

Dolt is version-controlled SQL (branch/merge/diff/push/pull). Beads defaults
to embedded mode and supports a server mode for multiple concurrent writers;
its issue IDs are hash-based to avoid coordination across branches. Data
includes issues, edges, comments, labels and events, with JSONL export.

What System lacks is not necessarily durable state: DSH SQLite already stores
append-only Work events and atomic Claim updates; Artifact references are
content-addressed. Dolt adds *distributed issue graph collaboration*, but
costs an additional process/data model, migrations, replication, merge rules,
backup/restore, cache invalidation and reconciliation.

Neither a hash issue ID nor Dolt's native merge is an idempotency proof for
an external GitHub push, Work admission, operator approval or verifier result.
Beads' own docs caution that synchronization and schema migration need care.

## Three integration alternatives (ranked by blast radius, not popularity)

### A. Read-only Beads source, as a caller (first experiment)

Add an optional external caller or a restricted bridge near
[Schedule](../../packages/schedule/README.md); use `bd ready --json`
and `bd show --json` to propose eligible Items. Do not replace STATUS.md
by default and do not mount Beads as a privileged DSH core row.

Proposed correlation envelope (illustrative, *not* a committed schema):

~~~json
{
  "source": "beads",
  "beadId": "bd-example",
  "sourceRevision": "dolt-commit-or-export-digest",
  "systemItemId": "optional-existing-item",
  "proposedTaskArtifactId": "after-system-admission",
  "sourcePolicyVersion": "optional"
}
~~~

An explicit caller selection/authorization creates an Item/Task, then
System's normal admission checks, Work identity, pinned Workflow, Artifact
handoff and Verifier still apply. Beads records are **untrusted inputs**.
A stored correlation key plus source revision deduplicates repeated polling.
Store correlation where the existing contract permits; **do not** casually
add a new durable table or Artifact kind.

**Boundary test:** a malicious Bead description cannot grant a Worker
credentials, approve effects or suppress checks. A second bd claim must not
steal the System Claim. If the source is unavailable, Work must continue.

### B. Port the ready/typed-edge algorithms into existing Item code

Consider only if measured STATUS.md limitations justify it: build an
acyclic Item dependency graph with edge-specific semantics (blocks,
provenance, informational links), `ready --explain` diagnostics and
deterministic selection. Keep STATUS.md and one claim authority. Extend the
current parser/readiness pure functions rather than import Dolt/Beads.

Test cycles, transitive blockers, duplicate IDs, discovered follow-up,
cross-repository references and authorization of a new Item. Be explicit
about which edges change eligibility versus merely enrich context.

### C. Replace the Item source with Beads (high-impact, defer)

If the *operator* chooses Beads as canonical Item store, propose a new ADR
and a migration protocol: snapshots, bidirectional ID/correlation, conflict
resolution, one-way cutover, exact status parity, disabled fallback and
ability to replay existing Works independently of Beads availability.

**Not recommended as a first PR:** dual ownership for claims, adoption
complexity and changed governance are unjustified without evidence.
**Never** replace the existing Work/Artifact/Effect ledger with Dolt merely
because both systems call their records "work".

## Concrete falsifiable comparison

| Scenario | Expected System invariant | What Beads may improve |
|---|---|---|
| Two agents discover a bug simultaneously | No duplicate authorized Item/Work | Hash IDs and discovered-from provenance |
| Cross-branch task edits merge | No contradictory new eligible task | Versioned issue graph merge (measure conflicts) |
| Blocker closes while scheduler asleep | Exactly one eligible later dispatch | Ready frontier refresh |
| One Issue says closed but verifier failed | Work remains unaccepted | No equivalent; needs System verdict |
| Host crashes after an external launch | Reconcile/hold unknown, never duplicate | No implied protection from bd status |
| Cross-project dependency changes | No accidental authority crossing | Typed metadata; needs human decision |
| Beads/Dolt offline | Existing Works/Artifacts remain retrievable | Must not become a fatal core dependency |
| Two actors claim same item in separate stores | Exactly one claim owner | Prove idempotent bridge or reject |

Measurement: correctness under fault injection, ready-frontier consistency,
first-Work merge rate, operator minutes navigating blocked Items, schema
migration burden, dependency count and recovery time. Compare read-only
bridge against improving the current STATUS reader without any dependency.

## Recommendation for review

1. **KEEP** WorkController, Work/Artifact/Verifier records and DSH SQLite.
2. **LEARN** dependency types, discovered-work provenance, `ready --explain`,
   molecule and gate concepts, native graph visualization and conformance tests.
3. **SPIKE** a read-only Beads -> candidate Item adapter only for a real need;
   preserve the existing Scheduled caller and approval boundary.
4. **DEFER** canonical Item store migration until measured benefit and explicit
   ADR, including data/conflict/migration tests.
5. Check upstream releases/commit, API output and license before porting.
   The upstream README is feature evidence, **not** a verified System adapter.
