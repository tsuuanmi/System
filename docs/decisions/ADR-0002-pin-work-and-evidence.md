---
id: ADR-0002
type: decision
status: proposed
summary: "Resume by exact Work and Artifact identity, not by session or model judgment."
related: [architecture/system-architecture, RES-0003, RES-0006]
---

# Pin Work and bind acceptance to immutable evidence

## Context

An Attempt or conversation can end while its Work continues. Durable identity allows another Worker to resume it. Verification must still identify exactly which result was checked.

## Decision

Give Work a durable identity and Attempts separate identities. A one-step Task needs no graph. When a Workflow exists, validate its capabilities, inputs, dependency cycles, outputs and authority before admission, and pin the resolved spec and criteria. Edits affect new Work, not admitted Work. A nested composition cannot remove required approval.

Use typed immutable Artifact references with producer, inputs and data classification. An Artifact ID is not read or export permission; derived data remains subject to its inputs' restrictions. Reconstruct execution from recorded observations, without repeating model calls or completed effects.

Record the Verdict for the exact subject, criteria and applicable verifier environment. Missing evidence, stale input or an authorized exception is not a pass. Models may propose checks or diagnose failure; shadow-test model checks before proposing required status.

## Consequences

Research and software share the evidence contract, not a universal verifier. A quote match is not entailment. Test that a replacement Worker can continue from permitted Artifacts and that stale proof cannot accept a changed result.
