---
type: architecture
status: draft
reviewed: 2026-12-07
related: [ADR-0003, ADR-0017, ADR-0025, requirements/stability]
---

# Context views and evidence coverage: independent boundaries

**Status: experimental API and read-only prototype.** This draft does **not** change System's stable-release gate, Work Controller decisions, pinned criteria, evidence classification, or research acceptance. Both primary use cases are Software Development and Scientific Research.

## Why this boundary

System already stores immutable Artifacts and binds the accepted Verifier's `pass` to an exact subject and pinned criteria. The remaining gap documented in [RES-0034](../research/RES-0034-verification-production-readiness-audit.md) and [RES-0035](../research/RES-0035-verification-evaluation-protocol.md) is **sufficiency**: a check passed, but an obligation may remain untested, an interpretation unsupported, or an analysis unreproduced. NIST's [agentic evaluation probes](https://www.nist.gov/programs-projects/building-evaluation-probes-agentic-ai) independently distinguish faithfulness, completeness and sufficiency. W3C [PROV](https://www.w3.org/TR/prov-dm/) separates entities and provenance relationships; a source reference is not automatically a proof of its claim.

### Two responsibilities, not one feature

| Boundary | Package | Operates on | Explicit non-goal |
|---|---|---|---|
| **Context view** | new `@system/context`, pure L1 library | Raw tool text already destined for an authorized System-managed bridge | Does not intercept Claude/Codex native tool calls, select a Worker, certify evidence or change System authorization |
| **Proof coverage** | existing `@system/verifiers/src/coverage.ts`, read-only helper | Operator/Work-defined obligations and independently recorded observations with an exact subject/criteria and stored evidence | Does not register a VerifierPort, turn quote presence into scientific entailment, hold Work or override a Verdict |

`@system/context` is kept separate because its Artifact-backed preview/retrieval contract has a different lifecycle and can be tested without any Runtime plugin. Under proposed ADR-0025 amendment it joins `@system/work` in L1 and imports only the L0 `@system/artifacts/contract`. Neither L1 package imports the other. It is **not mounted** in `packages/bundle/cordis.patch.yml`.

## Flow

~~~mermaid
flowchart TD
  Raw["Authorized System-managed tool result"] --> Store["Existing @system/artifacts — full file@1 raw bytes"]
  Store --> Context["NEW @system/context — bounded navigation view"]
  Context --> Worker["Worker / selected tool bridge — preview marked incomplete"]
  Worker -.->|"authorized read with digest check"| Store
  Work["Existing @system/work — canonical Work, subject and pinned criteria"] --> Verifier["Existing VerifierPort — actual pass/fail"]
  Verifier --> Evidence["Stored check-run / citation-check / raw evidence"]
  Evidence --> Coverage["EXPERIMENTAL verifiers/coverage — read-only projection"]
  Work --> Coverage
  Coverage --> Reviewer["Obligation-level evidence gaps for operator review"]
  Coverage -.->|"never determines Work success"| Work
~~~

Arrows represent logical data flow, not TypeScript imports. This initial PR exposes APIs and negative tests only, **without wiring them into live Work execution**.

## Context safety contract

1. `captureContext` saves the exact raw bytes as an existing classified `file@1` Artifact **before** returning a view. A storage failure returns no preview.
2. Views state whether output is `full`, `compact` (same JSON values, different whitespace), or `preview` (incomplete). Whole JSON records and full text lines only; no unmarked middle truncation.
3. Every view holds the original Artifact ID and the **raw** SHA-256; Artifact IDs are hashes over an envelope and therefore are *not* identical to raw byte hashes.
4. `readContextPage` verifies original byte count and digest, decodes strict UTF-8, then pages by code points. It refuses missing/tampered data, invalid offsets, and non-roundtrippable text.
5. There is **no new access-control system**. A future tool bridge must check caller scope, classification and authorization before saving or exposing results. The library currently provides no public MCP endpoint and no automatic access to classified files.

## Coverage semantics

The projection is based on **explicit** obligations with subject, criteria and required oracle. An observation must name an independent assessor, oracle type, exact subject/criteria, outcome and evidence Artifact IDs. It verifies each Artifact through the existing Artifact store (`verify`), with no independent evidence database.

| Coverage state | Meaning | When used |
|---|---|---|
| `evidenced` | Matching oracle explicitly passed with intact stored evidence | Only for the oracle actually required: `check-execution`, `quote-existence`, `claim-support`, `reproduction`, or `human-confirmation` |
| `unproved` | Incomplete, mismatched **oracle**, missing observation, missing/invalid data or inconclusive result | A `quote-existence` pass never proves `claim-support` |
| `refuted` | Independent matching oracle returned failure with valid evidence | A contradictory pass does not erase it |
| `stale` | Observations refer to another exact subject or pinned criteria | Re-running a Worker cannot reuse the old proof |
| `no-oracle` | Operator/Work explicitly marked no oracle available | Absence of observations alone is **not** proof an oracle is unavailable |

`assessCoverage(...)` is a **report projection**, not a claim that observations are independently generated or trustworthy. Its caller must supply observations from trusted verifier/reviewer records. It cannot infer scientific truth or know every unstated obligation. It never changes `verifier.verdict`, `Work.terminal`, approval rules or operator confirmation. A human-reviewed report is still different from a reproducible experiment.

## Adoption measurement / ROI

Current source baseline: [System RES-0034/0035](../research/RES-0035-verification-evaluation-protocol.md), captured 2026-12-03. It documented missing research claim support, citation availability and check-selection blind spots; its outcome counts **must be refreshed** before a new trial. Upstream inspiration: pinned [Javis tool_result_shaper](https://github.com/blogminhquy/javis-os/blob/9769ca2b10a4a9a08238c549ea5afb201ca775fb/server/tool_result_shaper.py) and [result store](https://github.com/blogminhquy/javis-os/blob/9769ca2b10a4a9a08238c549ea5afb201ca775fb/server/tool_result_store.py).

1. **E1, verification first:** run RES-0035 E1 against labeled negative cases before connecting coverage to an operator report. Compare correctly discovered unproved obligations, false warnings/holds and operator time. Do not create a new admission gate from this module without a separate decision.
2. **E2, context prototype:** same 10 pinned Development/Research Works, baseline without the new view vs Artifact-backed views on **System-owned tool paths only**. Measure source accessibility, missing decisive records, token count, verified completion, cost coverage, maintenance and p95 latency. A ≥25% context reduction is a *hypothesis/decision threshold*, **not a measured result**.
3. **Stop/rollback:** no credible ROI, insecure exposure, missing source bytes, wrong-subject report or any semantic change to existing Work acceptance rejects the integration. Removing the library/coverage helper must not destroy Artifacts or affect Work recovery. Full DSH integration/real-Host smoke and operator approval are prerequisites to mounting or exposing a tool API.

## Implementation map

- [`packages/context`](../../packages/context/README.md): optional library with source capture, bounded views, integrity-checked page reads and isolated tests.
- [`packages/verifiers/src/coverage.ts`](../../packages/verifiers/src/coverage.ts): pure report over explicit obligations and stored evidence. **Not** an activated VerifierPort.
- [`packages/work`](../../packages/work/README.md) and [`packages/artifacts`](../../packages/artifacts/README.md): unchanged authoritative semantics.
- [ADR-0025](../decisions/ADR-0025-packages-sit-in-layers.md): proposed L1 package addition and layer test update, operator-gated as a Gate path.
