---
id: ADR-0002
type: decision
status: accepted
date: 2026-12-25
summary: "Resume by exact Work and Artifact identity, not by session or model judgment."
related: [architecture/system-architecture]
---

# Pin Work and bind acceptance to immutable evidence

## Context

An Attempt or conversation can end while its Work continues. Durable identity allows another Worker to resume it. Verification must still identify exactly which result was checked.

## Decision

Give Work a durable identity and Attempts separate identities. A one-step Task needs no graph. When a Workflow exists, validate its capabilities, inputs, dependency cycles, outputs and authority before admission, and pin the resolved spec and criteria. Edits affect new Work, not admitted Work.

A Workflow is a YAML file of worker, check, pool and review steps, checked against the schema a Work pins; the Work pins the definition as JSON. Derive any JSON Schema from the schema of the shape it describes. What a Workflow says of a step travels with the definition, not inside a Worker adapter. The file format is in [Workflows](../../packages/work/README.md#workflows).

A pool step is expanded at admission into lanes, whose steps and count the Work pins. `min` counts reports, not providers: a lane that fails drops out, and the pool goes on while `min` reports can still come, from any providers. A pool's `lanes` is apart from it: the fewest reports a Work asks for when it gives no number. Different providers are preferred, not required, and regular Accounts come before stand-bys. The routing rules are in [Lanes](../../packages/work/README.md#lanes).

Use typed immutable Artifact references with producer, inputs and data classification. Not built: the inputs and the classification; the [record of an Artifact](../../packages/artifacts/README.md) names its kind, the Work that produced it and, where one did, the Attempt. An Artifact ID is not read or export permission; derived data remains subject to its inputs' restrictions. Reconstruct execution from recorded observations, without repeating model calls or completed effects.

Record the Verdict for the exact subject, criteria and applicable verifier environment. Missing evidence, stale input or an authorized exception is not a pass. Models may propose checks or diagnose failure; shadow-test model checks before proposing required status.

## Consequences

Research and software share the evidence contract, not a universal verifier. A quote match is not entailment. Test that a replacement Worker can continue from permitted Artifacts and that stale proof cannot accept a changed result.

## Changes

- 2026-12-19: a Workflow is a YAML file that carries what it says of each step, because text inside one Worker adapter could be neither used nor changed by a second Workflow.
- 2026-12-20: research declares its steps in its file, and each Work pins its definition.
- 2026-12-21: a Workflow may hold a pool over the providers that offer its capability, instead of a fixed set of lanes; a pool goes on without a failed lane while `min` are left, on the operator's word.
- 2026-12-22: `min` counts reports, not providers, on the operator's word: separate sessions of one provider are independent enough. A result with reports of one provider only says so.
- 2026-12-22: lanes wait for another provider only below `min` providers, and regular Accounts always precede stand-bys, so a busy unused provider cannot hold up an able lane.
- 2026-12-24: the operator accepted this record.
- 2026-12-25: a research may ask for one report and goes on with one, because of 70 stored reports of 20 questions 62 led alone to the decision of their synthesis; without a number it asks for at least two. Lanes wait for another provider while fewer than two write, whatever `min` is.
- 2026-12-25: the inputs and the data classification of an Artifact are marked not built, because its record holds neither.
- 2026-12-25: a Workflow may end in a review step, whose reviews and repairs the Work pins, so that a change goes on through its review in one durable Work.
