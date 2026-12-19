---
id: RES-0003
type: research
status: active
summary: "Test whether someone can trace a goal to evidence and remaining decisions."
related: [ADR-0007, architecture/system-architecture]
---

# Intent-to-Evidence Traceability

## Question

Can an operator delegate a goal and later tell exactly what was proved and what needs a decision?

## Approach

Make one read-only view from the Intent, admitted scope, Work, stage, decision owner and exact evidence. Show why it stopped or held. A passing Work is not acceptance of the Intent. A producer reference is provenance, not consent. Compare a repository-owned Item, an immutable record and a composed read view by visibility, editing cost and clarity at admission. Pin the authorized version.

For reflection, use one approved goal. Suggest a next step only when it follows from an observed result, remaining budget and a stop condition. Keep negative and inconclusive findings visible. A new objective or authority is not implied.

## Evaluation

Exercise duplicate submission, concurrent edits, a changed brief after confirmation and restart. Ask a reviewer to recover the exact subject, outcome, limits and decision owner using only the view. Measure time to evidence, missing evidence and erroneous acceptance.
