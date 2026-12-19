---
id: RES-0002
type: research
status: concluded
date: 2026-12-12
summary: A pinned graph and explicit branch results are safer first investments than another orchestration engine
related: [ADR-0002, architecture/control-plane]
---

# Workflow graphs and fan-out

**Archived finding:** System v1 already had a step DAG and replayable, pinned Work; it was not a linear script runner. Do not replace it to gain a DAG. Project planning dependencies, execution order, evidence derivation and authorization are different edges. A task tracker entry such as a Bead is closest to an Item, not a Work or Verdict.

## What to reuse

[Airflow dynamic mapping](https://airflow.apache.org/docs/apache-airflow/stable/authoring-and-scheduling/dynamic-task-mapping.html) exposes an explicit source list; [Dagster](https://dagster.io/docs/guides/build/ops/dynamic-graphs) uses a stable mapping key; [Step Functions Distributed Map](https://docs.aws.amazon.com/step-functions/latest/dg/state-map-distributed.html) separates concurrency, result references and tolerated failures. [Temporal child workflow guidance](https://docs.temporal.io/child-workflows) documents the cost of adding children to the parent's history. These are upstream contract reads from 2026-12-12, not equivalent System implementations or scale measurements.

1. **First candidate: existing Item/Work boundary.** Pin the selected set, join by stable Item key, reference immutable Artifacts and record explicit missing/failed branches. A proposed first trial of 10–20 independent research Works is a scope bound, not proof of production capacity. Keep tolerated failures at zero unless selected in advance and visible in the resulting report.
2. **Only if the Item round-trip is measured as a bottleneck:** try admission-time expansion into one frozen Work DAG. Validate graph shape and bounds before launch. True runtime expansion changes replay; a parent admitting child Works introduces cascading ownership, cancellation and recovery. Neither is supported by this comparison.
3. **Prefer one capable Worker** for a coherent non-parallel job. Compare with that baseline before assuming fan-out enables better outcomes.

Older prototypes identified a practical limit: one context had room for 16 Artifact references and each investigation emitted two, so 15 pairs would not fit. That is a finding about that old shape, not a recommendation to raise a constant or proof of a present limit.

## Reopen only with evidence

Choose one observed bottleneck. Use a deterministic fake before an authorized small real run. A reversed result order, missing branch, changed input and restart must preserve a stable join, evidence identity and declared failure policy. Reject an adapter if it adds a second work owner, leaks capabilities, duplicates an effect, or weakens isolation or exact-subject verification. Score verified outcomes and recovery, not number of live sessions.

## Source snapshots

- [package integration boundaries](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0026-orchestration-package-integration-map.md#L10-L36)
- [adoption protocol](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0027-orchestration-adoption-experiments.md#L10-L33)
- [Beads and Item ownership](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0028-beads-vs-system-work.md#L10-L32)
- [existing step DAG](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0029-typed-graph-work-execution.md#L10-L35)
- [fan-out comparison and proposed order](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0049-fan-out-and-result-handoff.md#L63-L124)
