# Architecture

This area owns the **selected architectural direction** and its evolving
boundary contracts. Each page says what is implemented; source and tests are the authority.

- [Control-plane architecture](control-plane.md) — accepted logical ownership,
  DSH/Cordis host composition, plugin lifecycle and cross-workflow invariants.
- [Everything Is A Plugin](plugin-composition-principles.md) — **draft
  capability-composition guidance**, testable seams and plugin granularity,
  subject to the accepted DSH/layer decisions.
- [Work and Workflow composition](workflow-composition.md) — Task as primitive,
  declarative config with dependencies and capability-based steps.
- [Work record](work-record.md) — events, derived facts and the optional fields of an observed event.
- [Artifact IDs and verification](artifact-verification.md) — immutable
  handoff, replay boundaries and configurable verifier capabilities.
- [Context views and evidence coverage](context-and-proof-coverage.md) — draft, unmounted Artifact-backed context library and read-only proof-gap projection, no new acceptance semantics.
- [Brainstorm composition](brainstorm-composition.md) — three Worker attempts and Artifact ID handoff.
- [Host](host.md) — milestone H: one long-lived process owning every Work (implemented; see its status), with the
  crash and recovery invariants.

Architectural rationale: [ADR-0001](../decisions/ADR-0001-control-plane-on-dsh.md),
[ADR-0002](../decisions/ADR-0002-work-primitive-configured-workflows.md) and
[ADR-0003](../decisions/ADR-0003-artifact-ids-and-verification-contracts.md).
The product's why and scope live in the
[Product Charter](../requirements/purpose.md).
DSH capability references and alternatives are in
[ADR-0001](../decisions/ADR-0001-control-plane-on-dsh.md#evidence-and-follow-up); open
experiments belong in [research](../research/README.md).
