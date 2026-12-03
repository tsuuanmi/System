---
id: RES-0029
type: research
status: active
date: 2026-12-03
summary: Compare System's existing step DAG with Zeroshot typed graph control, Gas City formula v2 and Beads molecules.
related: [RES-0025, RES-0026, RES-0027, RES-0028, ADR-0002, ADR-0003, ADR-0012, ADR-0013, ADR-0025]
---

# Inside one Work: a typed graph, not an assumed sequential pipeline

**Scope:** step-level execution *inside one admitted System Work*, not a
new cross-repository Item scheduler. Research only; no replacement of the
Work Controller or new Workflow schema approved.

Source of truth for System:
[Workflow composition](../architecture/workflow-composition.md),
[Work package](../../packages/work/README.md),
[Workflow compiler](../../packages/work/src/workflow.ts),
[Controller](../../packages/work/src/controller.ts),
[record and fold](../../packages/work/src/record.ts).
Baseline: dev 123741c094c1.

Upstream evidence:
[Zeroshot graph contract](https://github.com/the-open-engine/zeroshot/blob/main/docs/reference/cluster/graph.md),
[execution rules](https://github.com/the-open-engine/zeroshot/blob/main/docs/concepts/execution.md),
[worked review loop](https://github.com/the-open-engine/zeroshot/blob/main/docs/guides/review-loop.md),
[Gas City formula v2](https://github.com/gastownhall/gascity/blob/main/docs/reference/specs/formula-spec-v2.md),
[control-bead execution](https://github.com/gastownhall/gascity/blob/main/engdocs/architecture/nine-concepts.md),
[Beads molecules](https://github.com/gastownhall/beads/blob/main/docs/workflows/molecules.md).
All vendor behavior here is documented upstream and needs local source/test
verification before it is treated as implementation evidence.

## Correct the premise: System already runs a DAG

System's `system.workflow/v1` is **not only sequential**:
- 1–32 steps with `dependsOn`, compiled to a stable topological order;
- all ready steps can execute concurrently, within Worker Account quota slots;
- worker, verify, effect, accept, and expanded `uses` Sub-workflow steps;
- conditional `when`/`unless` based on declared optional output slots;
- bounded per-Worker retry driven by named failing verifier steps;
- immutable Artifact references for step inputs/outputs, pinned verifier
  criteria at admission, exact-subject effect/accept gating;
- deterministic controller event replay; retry/reopen invalidates downstream
  verdicts so stale evidence cannot be accepted.

This already covers independent research branches, several review workers
in parallel, checks after synthesis and dependency fan-in. A more complex
graph engine is **not automatically better**.

The open questions are *expressiveness and verification of control flow*,
not whether to adopt graph execution at all.

## Semantic comparison

| Feature | System Workflow v1 | Beads molecule / Gas City v2 | Zeroshot full graph | Possible System benefit |
|---|---|---|---|---|
| Basic dependency DAG | Yes, explicit dependsOn | Bead dependency graph; formula compiler | Seq/par/choice structural nodes | Keep native |
| Parallel execution | All ready steps with slots | Beads children parallel by default; Gas City fans out | par branches | No new scheduler required |
| Explicit parallel join | Named dependencies (all named prerequisites) | Control beads: check, retry, fan-out, drain, scope-check | all, any, quorum, first joins | Explore **only** justified non-all joins |
| Branching | Limited when/unless on existing optional outputs | Formula conditions and control dispatcher | Typed choice with guarded routes | Structured, auditable routing evidence |
| Bounded loop/repair | Worker retry and Work retry semantics | Graph-level retry control beads | loop with positive maxIterations | Represent multi-stage repair without hidden logic |
| Dynamic fan-out | Static admitted steps; capped at 32 | Formula v2 fan-out control and bead materialization | map over a bounded list | Research tasks with verified list output |
| Dataflow typing | Declared slot references, Artifact schemas | Issue/step metadata, formula variables | Typed state, declared binding/promotion | Detect bad bindings before an Attempt |
| Runtime result channel | Worker result and exact-verifier verdict | Bead status plus control graph | Named signals and closed worker errors | Separate observation from policy decision |
| Preflight structural proof | Cycle/ref/capability checks and pinned spec | Formula compile and validator | ProductionGraphVerifier proves bounds and reachability | Potentially stronger boundedness checks |
| Persistence/recovery | Work events + Artifact IDs in DSH storage | Bead store, durable formula graph | SQLite checkpoints/run history | Reuse current Work ledger |
| Authority & side effects | System EffectPort + operator socket | Depends on formula/operator setup | Depends on graph/runtime/delivery | Must preserve System gate |

Avoid translating an upstream `quorum` join into permission to accept
a code change: the System's required checks remain all required exact
subject verdicts, regardless of how many advisory reviewers agree.

## How the three graph designs differ

### Zeroshot: graph is a typed, bounded program

The normative full-graph profile uses kinds `step`, `verifier`,
`seq`, `choice`, `par`, `loop`, `map`, `profile`,
`succeed` and `fail`. Branches have state types and output bindings;
parallel joins include `all`, `any`, `quorum` and `first`.
Loop iterations and map items have positive limits. Worker errors such
as timeout, crash, malformed response and refusal are distinct signals.

Crucially, **schema parsing is not admission**: the production verifier
resolves worker refs, checks dominance/dataflow, branch reachability,
join semantics and structural bounds before executing. Workers cannot
mutate the graph topology or increase retry limits at run time.
This compiler/admission separation is the most interesting part for System.

### Gas City: compiled graph contains explicit controller-owned nodes

Formula v2 TOML compiles to a flat, topologically ordered recipe. Runtime
materialization creates a workflow root, routable step Beads, and
**control Beads** for check, retry, fan-out, drain, scope-check and
workflow-finalize (`ControlKinds` in `internal/beadmeta/kindsets.go` at
gascity `8d7d6ac6b756`; the formula spec at that commit says `tally` was
removed from the SDK). The dispatcher, not a coding agent, executes
control Beads. Agents execute work Beads.

This makes graph choices and retries *visible and recoverable as state*,
but copying the Bead Store/dispatcher into System would create two durable
controllers. Prefer tests and minimal admission/control ideas at the
existing WorkController seam.

### Beads: Issue dependencies form the ready frontier

A molecule is an issue graph: step Beads are runnable if their blocking
dependencies are complete. Parallel is the default unless dependencies
impose order; human/CI/time gates are Beads that block their dependents.

This concerns materialized work items and project planning, not the same
abstraction as Zeroshot's typed nested graph program. See the
[Beads comparison](RES-0028-beads-vs-system-work.md) for
cross-Item ownership and the caller boundary.

## Worked System-like example: implement, review, repair, accept

~~~mermaid
flowchart TD
    T["Admitted Task + pinned Workflow"] --> I["Implement code (Worker)"]
    I --> R1["Acceptance review (independent)"]
    I --> R2["Code review (independent)"]
    I --> C["Required code checks (Verifier)"]
    R1 --> J{"Review routing"}
    R2 --> J
    J -->|reject, budget remains| F["Repair (new Attempt)"]
    F --> R1
    F --> R2
    F --> C
    J -->|accepted| A{"All required exact-subject checks pass?"}
    C --> A
    A -->|yes, approved effects| P["Publish via System EffectPort"]
    A -->|no| H["Hold / fail with evidence"]
    P --> V["Verify published subject / operator gate"]
    V --> S["Accept Work"]
~~~

This shows *conceptual control flow*, **not** a valid current
`system.workflow/v1` graph: the repair cycle is exactly what a static DAG
parser refuses. Its implementation must compile a bounded state machine
whose iteration is deterministic and persisted, or reuse the existing
bounded Worker retry. Do not insert a literal cyclic dependsOn edge.

What already fits native System:
- independent R1/R2 after I, plus C; each is an explicit step or optional
  reviewer Artifact and proper verifier;
- require named check steps before effect; one pinned subject ID per verdict;
- retry I in the same Work under its already supported bounded policy,
  with downstream outputs and verdicts replaced.

What does **not** fit without extra semantics:
- two reviewer signals producing a generalized `choice` over rich structured
  conditions, beyond `when/unless`;
- an explicit `quorum` join that does not simply depend on all named steps;
- a bounded `map` over a dynamically produced list while preserving
  step identities and replay semantics.

## Four narrowly specified extensions, if measured

**G1 — Better static diagnostics (first):** add a pure graph inspector
over the already resolved System Workflow, reporting critical path,
ready frontier, unreachable optional outcomes and missing evidence paths.
No new schema or Store. Compare with the existing compiler first.

**G2 — Typed conditional signal (conditional):** one bounded, declared
branch predicate over a stored Artifact + criteria/version, replaying the
recorded decision without LLM inference. Conditions may only narrow
execution, never grant approval. A change requires an ADR and migration
tests if it changes accepted Workflow behavior.

**G3 — Bounded repair group (conditional):** express
`implement -> [review A, review B, checks] -> repair <= N` by mapping to
existing Worker retry first. If it cannot preserve evidence and boundaries,
consider a new explicit repeat node with a bounded iteration counter and
per-iteration Artifact IDs recorded durably. No unbounded `while` agent loop.

**G4 — Bounded map/fan-out (defer):** an upstream list Artifact fans out
at most N child steps with deterministic composite IDs and joins in a
declared aggregation Verifier. Validate size, step budgets, permissions
and stable replay across crash. Do not expand a model-chosen arbitrary
graph after admission.

Each candidate should specify why current `uses`, `when`, `retry` or
caller-driven multiple Works are insufficient before becoming an Item.

## Graph safety and deterministic conformance cases

| Fixture | Expected preflight / execution behavior |
|---|---|
| Unknown step, type mismatch, missing slot reference | Reject before running Worker |
| Cycle and unreachable branch | Reject, with path/branch diagnostics |
| Quorum > number of branches, empty join, no exit from loop | Reject before admission |
| Loop iteration budget exhausted | Recorded fail/hold; no silent extra turn |
| Map input list exceeds cap | Fail deterministically without partial unbounded fan-out |
| Two parallel branches produce conflicting workspace edits | Isolate changes; merge through policy, no unsound shared write |
| Any/first returns before other branch finishes | Cancellation/drain observed; no side effect is dropped |
| Reviewer sends wrong commit ID or invented evidence | Never counted as pass |
| Crash between check and graph decision | Replay stored subject/verdict, not new model inference |
| Work reopened after a failure | Downstream verdicts invalidated, old results marked stale |
| Model tries to modify graph/approval/budget | Untrusted output cannot change admitted topology |
| Required check fails but advisory reviewer quorum passes | Work remains unaccepted |

Measure: first-Work success, verified Items/operator act,
operator minutes, escaped defects, graph preflight rejection quality,
duplicate attempts, retries to verified resolution, and total cost.
Test graph features against an unchanged native DAG as the control.

## Decision to put before the operator

- **KEEP** current DAG, dependency readiness and parallel step dispatch.
- **STUDY** Zeroshot structural verifier and typed routing, Gas City
  controller-owned control nodes, Beads ready-frontier diagnostics.
- **PREFER** better graph visualization and preflight diagnostics
  before designing a second orchestration engine.
- **CONSIDER** a bounded richer control-flow representation only after a
  reproducible Work demands a choice, quorum, repair loop or fan-out
  not expressible with present semantics.
- **REJECT** allowing a Graph/Worker's own "done" to bypass pinned
  Verifier and Effect policy. Any schema change needs a proposal and
  the operator's applicable ADR/security decisions.
