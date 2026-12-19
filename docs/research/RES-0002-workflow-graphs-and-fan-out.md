---
id: RES-0002
type: research
status: active
summary: "Compare one Worker with independent Works and bounded graph expansion."
related: [ADR-0002, architecture/system-architecture]
---

# Workflow Graphs and Fan-Out

## Question

When is parallel execution worth its coordination and recovery cost?

## Approach

Start with one capable Worker for a coherent job. For independent jobs, compare caller-selected Works over the same pinned set. Join by stable key and immutable Artifact; report failed, missing and incomplete branches separately. Bound fan-out before admission. A planning dependency, execution dependency and provenance link are distinct.

[Airflow task mapping](https://airflow.apache.org/docs/apache-airflow/stable/authoring-and-scheduling/dynamic-task-mapping.html), [Dagster dynamic graphs](https://dagster.io/docs/guides/build/ops/dynamic-graphs), [AWS Step Functions Distributed Map](https://docs.aws.amazon.com/step-functions/latest/dg/state-map-distributed.html) and [Temporal child workflows](https://docs.temporal.io/child-workflows) illustrate different mapping and lifecycle contracts; none is an adoption decision.

## Evaluation

Use identical questions, budgets and acceptance rules. Test reversed completion order, missing output, changed inputs, cancellation and restart. Compare accepted outcomes, wall time, evidence size and recovery effort. Consider runtime graph expansion or child Work only if a demonstrated coordination bottleneck outweighs its recovery and authority cost.
