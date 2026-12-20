---
id: ADR-0002
type: decision
status: proposed
date: 2026-12-20
summary: "Resume by exact Work and Artifact identity, not by session or model judgment."
related: [architecture/system-architecture, RES-0003, RES-0006]
---

# Pin Work and bind acceptance to immutable evidence

## Context

An Attempt or conversation can end while its Work continues. Durable identity allows another Worker to resume it. Verification must still identify exactly which result was checked.

## Decision

Give Work a durable identity and Attempts separate identities. A one-step Task needs no graph. When a Workflow exists, validate its capabilities, inputs, dependency cycles, outputs and authority before admission, and pin the resolved spec and criteria. Edits affect new Work, not admitted Work. A nested composition cannot remove required approval.

Write a Workflow as a YAML file. Validate its file shape, expand any use of another distributed Workflow by one level, then check the resolved definition against the schema a Work pins ([Workflows](../../packages/work/README.md#workflows)). A step's instructions are prose over several lines, and a file should say in a comment why a step is there; JSON is a part of YAML, so a Coordinator or a tool may hand JSON to the same reader. Pin the resolved definition as JSON. Derive any JSON Schema from the schema of the shape it describes. What a Workflow says of a step travels with the definition, not inside a Worker adapter.

Use typed immutable Artifact references with producer, inputs and data classification. An Artifact ID is not read or export permission; derived data remains subject to its inputs' restrictions. Reconstruct execution from recorded observations, without repeating model calls or completed effects.

Record the Verdict for the exact subject, criteria and applicable verifier environment. Missing evidence, stale input or an authorized exception is not a pass. Models may propose checks or diagnose failure; shadow-test model checks before proposing required status.

## Consequences

Research and software share the evidence contract, not a universal verifier. A quote match is not entailment. Test that a replacement Worker can continue from permitted Artifacts and that stale proof cannot accept a changed result.

## Changes

- 2026-12-19: a Workflow is a YAML file checked against the schema a Work pins,
  and it carries what it says of each step. The working rules of the `development`
  step were text inside one Worker adapter, where a second Workflow could neither
  use nor change them.
- 2026-12-20: aligned role and client wording with the glossary; no decision changed.
- 2026-12-20: distinguish Workflow files from the expanded definitions a Work pins;
  reusable steps expand before admission without adding Work records or events.
