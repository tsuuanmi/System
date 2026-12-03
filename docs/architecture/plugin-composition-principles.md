---
type: architecture
status: draft
reviewed: 2026-12-03
related: [requirements/vision, ADR-0001, ADR-0002, ADR-0003, ADR-0017, ADR-0025, RES-0033]
---

# Everything Is A Plugin: composable capabilities, tested seams

**Future-facing design guidance for research and proposals.** This is
not a new runtime plugin standard, accepted ADR, permission to add
packages, or claim that every existing feature is already interchangeable.
Current binding seams are [ADR-0017](../decisions/ADR-0017-plugin-boundaries-follow-dsh-seams.md),
[ADR-0025](../decisions/ADR-0025-packages-sit-in-layers.md),
[control-plane ownership](control-plane.md) and the code.

## Definition

**Everything Is A Plugin** means every meaningful capability is designed
as a bounded, replaceable, independently verifiable component, with
explicit input/output contracts, versions, declared dependencies, failure
semantics and a way to test the complete composition.

It **does not mean** every function gets its own package, process or
DSH/Cordis row. A plugin is a *logical capability boundary*.
Choose the smallest implementation mechanism that satisfies the contract:

| Candidate mechanism | Best fit |
|---|---|
| Pure function or library | Deterministic graph checks, parsing, schema validation, projections |
| Registered capability/port | WorkerPort, VerifierPort, EffectPort with alternate implementations |
| Declarative config/data | Workflow specification, DoD rules, allowed adapters and graph templates |
| DSH/Cordis row | Service with independent lifecycle, configuration, injection or resource ownership |
| External sidecar/connector | Remote services/UI requiring a separate operational or trust boundary |

The existing seven package layers constrain dependency direction.
The current Host, Work ledger, Artifacts, authorization and recovery
contracts are **shared system semantics**, not independently competing
sources of authority.

## A capability boundary must answer

1. **Purpose and ownership:** one specific responsibility, one source of
   truth, explicit out-of-scope effects.
2. **Input contract:** typed and validated schema, version, classification,
   stable IDs, eligibility, provenance and invariants.
3. **Output contract:** typed results or Artifact IDs, evidence, error and
   inconclusive states, and deterministic correlation to the input.
4. **Trust and authority:** caller role, allowed effects, secrets and egress,
   preflight, operator-only gates and security boundary.
5. **Lifecycle:** availability, load/unload, upgrade compatibility,
   cancellation, in-flight drain, resume and unknown-outcome reconciliation.
6. **Resource policy:** declared CPU/memory or work slots, concurrency, known
   versus unknown quota, time bounds and cost accounting.
7. **Observability:** stable invocation/Work IDs, meaningful events,
   progress, failure classification and versioned diagnostic evidence.
8. **Tests:** contract conformance, negative cases, reference backend,
   cross-plugin integration, one real-Host path and fault-injection recovery.

A capability is not composable merely because two code files export an
interface: the dependency and authority semantics must be demonstrated.

## Contracts for the intended system

| Capability seam | Candidate input/output | What it must never do |
|---|---|---|
| Intent parser and validator | Strict versioned Intent proposal → canonical identity/criteria | Auto-approve scope or mutate a settled revision |
| Plan proposer | Authorized Intent revision → plan proposal Artifact + rationale | Admit Work directly from model output |
| Plan/graph validator | Plan candidate → bounded/cycle/capability/authority diagnostics | Invent missing approval or declare speculative dependencies satisfied |
| Item readiness/caller | Accepted plan and evidence → eligible Item submission | Become a second Work/Claim ledger |
| Worker/Runtime | Exact step inputs → output Artifacts + observations | Mark an Intent fulfilled or grant itself Effect rights |
| Verifier | Exact subject + pinned criteria → evidence-backed verdict | Treat missing evidence, old subject or model praise as pass |
| Outcome evidence assessor | Intent obligations + verified results → proof coverage report | Redefine criteria or count unproved outcomes as achieved |
| Effect adapter | Authorized intent → applied/failed/unknown, reconciled | Retry an unknown external action blindly |
| Read-only progress view | Authoritative records → milestone, reasons, proof links | Keep a mutable second status source or expose private sockets |

These seams are **candidates**, not a proposal to implement nine packages.
Some are already implemented through existing System ports; others are
new ideas and must be evaluated in the smallest possible vertical slice.

## Composition topology (illustrative)

~~~text
    User Intent + policy
           |
       validator   [pure contract]
           |
      plan proposer [optional, untrusted output]
           |
     graph validator [deterministic]
           |
   authorized caller [no model authority]
           |
      Work Controller [authoritative ledger]
         /     |       \
      Worker Verifier  Effect  [registered capabilities]
         \      |       /
        Artifact/provenance ledger
                 |
          read-only projections
           /           \
      proof gaps    milestones
~~~

Not every link needs a process. The contract graph is explicitly
different from a user-request graph or an execution DAG.
Plugins communicate through narrow services and typed Artifacts,
not by reaching into each other's internal databases or conversation
histories.

## Levels of test isolation

1. **Unit and schema:** pure contracts reject invalid, overbudget or
   unauthorized inputs and produce deterministic diagnostics.
2. **Contract conformance:** every implementation passes common
   behavioral tests for the declared port, including failure, unknown,
   timeout and compatibility semantics.
3. **Composition:** plug two implementations together, verify schemas,
   provenance, required dependencies, Artifact lineage and test doubles.
4. **Real Host integration:** test DSH injection, actual Sandbox behavior,
   effective config, real CLI/MCP path, persisted state, disable/re-enable,
   crash, restart and replay. A mocked service test is not sufficient.
5. **Adversarial and outcome tests:** wrong subject, fake success, lost
   receipt, injection from untrusted issue/plan text, unauthorized Effect,
   stale proof and double execution.
6. **Benchmark:** compare new capability with native implementation and
   no change; use verified outcomes/operator act, escaped defects,
   operator minutes, maintenance cost and performance. Do not score by
   "number of plugins".

A plugin should be testable with its dependencies replaced by strict
fakes, but the final integrated system must still be tested with real
dependencies and deliberate failure paths.

## Trust is not automatically modular

An in-process DSH plugin can execute with the Host's permissions; a
plugin API is not a sandbox. Third-party code must be version-pinned,
reviewed and granted only the capabilities actually required. Untrusted
model output must remain data, not plugin configuration, source code or
approval. A process spawned by an executor must be confined itself;
the confinement of its launcher may be insufficient.

No plugin can override global acceptance semantics, operator-only
authority, Work identity, Artifact content addressing or effect
idempotency. A verifier outcome must always bind to the exact pinned
criteria and subject and be backed by accessible evidence. Unknown
effects must be reconciled or held, not automatically repeated.

## Capability granularity rule

**Split by independent contract, lifecycle and verified change—not by
the desire to increase package count.**

A new package/row is justified only when it provides at least one
observed benefit that cannot be obtained cleanly from the existing
seam: independent lifecycle/configuration, distinct trust boundary,
separable dependency, versioned external contract, independent
deployment or materially better testing/maintenance.

Keep a pure utility in the nearest owning package if splitting it
adds indirection, repeats the same schema or makes testing harder.
Avoid "manager of managers", multiple plugin registries, circular
dependencies, duplicate caches and an orchestration engine inside
every feature plugin.

## Learning from other projects

Use [Beads](https://github.com/gastownhall/beads) for typed dependency
edges and ready-work explainability,
[Gas City](https://github.com/gastownhall/gascity) for control-only nodes
and graph compilation,
[Zeroshot](https://github.com/the-open-engine/zeroshot) for typed
validation and bounded reviewer loops,
[Paperclip](https://github.com/paperclipai/paperclip) for goal hierarchies
and operator attention queues, and
[Paseo](https://github.com/getpaseo/paseo) for provider session adapters.
The goals are *understanding and testing*, not replacing these parts
by default. See [RES-0033](../research/RES-0033-intent-to-evidence-graph-vision.md)
and [RES-0030](../research/RES-0030-active-orchestrator-maintenance-screen.md)
for the source-aware research process.

## Review gate for proposed implementation

Before accepting a new capability, demand one documented example of
the Work/Intent failure it fixes, a source-local owner, its port and
version, exact activation/dependency rules, a failing contract test,
a real-Host integration test, in-flight rollback and a measurement
against improving existing code. If it cannot satisfy these, keep
the capability as research or a pure library.

**Accepted system rules still win.** Any change to the seven layer
table, DSH plugin behavior or caller/Host authority needs the
appropriate operator-reviewed ADR/test changes.
