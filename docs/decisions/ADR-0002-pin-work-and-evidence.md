---
id: ADR-0002
type: decision
status: proposed
summary: "Resume by exact Work and Artifact identity, not by session or model judgment."
related: [architecture/control-plane, RES-0003, RES-0006]
---

# Pin Work and bind acceptance to immutable evidence

## Context

An Attempt or conversation can end while its Work continues. v1 chose declarative composition and exact-subject verification over a mandatory graph and model discretion as sole acceptance authority.

## Proposed decision

Give Work a durable identity and Attempts separate identities. A one-step Task needs no graph. When a Workflow exists, validate its capabilities, inputs, dependency cycles, outputs and authority before admission, and pin the resolved spec and criteria. Edits affect new Work, not admitted Work. A nested composition cannot remove required approval.

Use typed immutable Artifact references with producer, inputs and data classification. An Artifact ID is not read or export permission; derived data remains subject to its inputs' restrictions. Reconstruct execution from recorded observations, without repeating model calls or completed effects.

Record the Verdict for the exact subject, criteria and applicable verifier environment. Missing evidence, stale input or an authorized exception is not a pass. Models may propose checks or diagnose failure; shadow-test model checks before proposing required status.

## Consequences

Research and software share the evidence contract, not a universal verifier. A quote match is not entailment. Test that a replacement Worker can continue from permitted Artifacts and that stale proof cannot accept a changed result.

## v1 sources

- [v1 ADR-0002](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0002-work-primitive-configured-workflows.md)
- [v1 ADR-0003](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0003-artifact-ids-and-verification-contracts.md)
- [v1 ADR-0006](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0006-workflow-vocabulary-for-mvp-0.md)
- [v1 ADR-0013](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0013-models-decide-what-to-try.md)
