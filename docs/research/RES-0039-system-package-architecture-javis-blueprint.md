---
id: RES-0039
type: research
status: active
date: 2026-12-07
summary: "Illustrated as-is 19-package System topology, seven accepted dependency layers, package ownership for Javis-inspired candidates and a separate conditional future overlay without automatic package proliferation."
related: [RES-0038, RES-0040, ADR-0017, ADR-0024, ADR-0025, RES-0026, RES-0033]
---

# System package architecture: as-is map and evidence-gated Javis overlay

**A package-level diagram of System's actual dev baseline, plus a clearly separate candidate overlay.** This is a research visualization. It does not rename/create packages, modify Cordis rows, alter the binding [ADR-0025](../decisions/ADR-0025-packages-sit-in-layers.md) layering, or approve a new direction. Names below are checked against [packages/README.md](../../packages/README.md) and the `packages/*/package.json` entries at [dev 4eb0f8016c63](https://github.com/tsuuanmi/System/commit/4eb0f8016c63914caceb281de53b754b63de8c9b).

## 1. Current source packages: **19 packages / 7 dependency layers**

| Layer (accepted) | Current packages | Responsibility, not direct import edges |
|---|---|---|
| **L0** foundation | `@system/artifacts`, `@system/git`, `@system/workflows` | Immutable Artifact store, git operations, bundled Workflow data and reader |
| **L1** Work authority | `@system/work` | Work/event ledger, Workflow compiler, controller, capability ports and Effect/Verifier contracts |
| **L2** lower-level execution | `@system/host-protocol`, `@system/attempt` | Socket protocol/client and one process Attempt/Workspace/Sandbox lifecycle |
| **L3** concrete capabilities | `@system/runtime-cli`, `@system/runtime-web`, `@system/verifiers`, `@system/effects`, `@system/doctor`, `@system/bootstrap`, `@system/install` | Worker adapters, checks, external effects, diagnostics, setup and release/update helpers |
| **L4** host/front services | `@system/host`, `@system/mcp`, `@system/schedule` | Long-lived Host, MCP Host-client front and deterministic Scheduled caller |
| **L5** operator client | `@system/cli` | Thin CLI client using Host socket |
| **L6** composition/test | `@system/bundle`, `@system/testing` | Active DSH/Cordis tree and shared fakes/integration tests |

The **only accepted same-layer dependency exception** is `bundle` importing `testing`. Layer compliance is enforced by [scripts/tests/package-layers.test.ts](../../scripts/tests/package-layers.test.ts). System packages may depend only on lower layers; the layer chart below shows **ownership and permitted layering**, not an exhaustive module import graph.

~~~mermaid
flowchart TB
  subgraph L6["L6: composition and test"]
    bundle["@system/bundle"]
    testing["@system/testing"]
  end
  subgraph L5["L5: operator"]
    cli["@system/cli"]
  end
  subgraph L4["L4: services"]
    host["@system/host"]
    mcp["@system/mcp"]
    schedule["@system/schedule"]
  end
  subgraph L3["L3: capability implementations"]
    rcli["@system/runtime-cli"]
    rweb["@system/runtime-web (optional/off)"]
    ver["@system/verifiers"]
    eff["@system/effects"]
    doctor["@system/doctor"]
    bootstrap["@system/bootstrap"]
    install["@system/install"]
  end
  subgraph L2["L2: execution substrate"]
    protocol["@system/host-protocol"]
    attempt["@system/attempt"]
  end
  subgraph L1["L1: authoritative domain"]
    work["@system/work"]
  end
  subgraph L0["L0: shared foundations"]
    artifacts["@system/artifacts"]
    git["@system/git"]
    workflows["@system/workflows"]
  end
  L6 --> L5 --> L4 --> L3 --> L2 --> L1 --> L0
~~~

**Important:** the arrows above mean downward **permitted dependency direction by layer**, **not** a claim each displayed package imports every package in the next layer. Actual import edges and the one exception are owned by ADR-0025 and its test; DSH/third-party rows are not `@system/*` packages.

## 2. Current control/data flow (logical, not package import graph)

~~~mermaid
flowchart TD
  Operator["Operator / caller"]
  Front["CLI @system/cli or MCP @system/mcp"]
  Schedule["Scheduled caller @system/schedule"]
  Host["Long-lived Host @system/host<br/>socket @system/host-protocol"]
  Work["Work Controller @system/work<br/>authoritative events, admission and pinned contracts"]
  Spec["Workflow definitions @system/workflows"]
  Process["Attempt / workspace @system/attempt"]
  CLI["CLI Workers @system/runtime-cli"]
  WEB["Web Workers @system/runtime-web<br/>optional, off by default"]
  Verify["VerifierPort @system/verifiers<br/>exact-subject verdict"]
  Effects["EffectPort @system/effects<br/>reconcile before replay"]
  Artifacts["Immutable @system/artifacts"]
  Git["Git @system/git"]
  View["Doctor @system/doctor<br/>read-only diagnosis"]
  Operator --> Front --> Host --> Work
  Schedule --> Host
  Spec --> Work
  Work --> CLI --> Process
  Work --> WEB --> Process
  Process --> Artifacts
  Work --> Verify --> Artifacts
  Work --> Effects --> Git
  Work --> Artifacts
  Host --> View
~~~

Unlike Javis's generic chat-first orchestration, **System's Work identity, acceptance, approvals and Effect decisions stay in the Host/Work core**. A Worker is disposable. A research report and a merged software change share the same Work/Artifact/Verifier semantics, but **not** an invented common scientific oracle.

## 3. Which existing package should own each Javis lesson?

| Capability pattern | Existing owning package(s) | Smallest compatible candidate; current status |
|---|---|---|
| Durable task, lease/restart/attempts | `work`, `host` | **Already covered in concept**; add fault-injection tests for missing paths, not a Kanban store |
| Exactly-once *intent*, at-most-once uncertain replay | `work`, `effects` | Already uses `effect-intended`, stable operation ID, reconcile and unknown hold; compare to Javis Once Ledger |
| Independent request/UI disconnect | `host`, `runtime-web` | Probe tab close, reconnect, Host restart; Work must not depend on a tab subscriber |
| Provider model/identity metadata | `runtime-cli`, `runtime-web` | Capability-filtered selection from declared Accounts, not a new model registry |
| Cost/quality feedback | `runtime-cli`, `work` | Shadow, read-only scorecard from existing Verdict/Attempt records; no separate success authority |
| Tool result preview + fetch | `artifacts` + runtime adapter | Optional versioned preview pointing to **full** Artifact hash; raw evidence remains authoritative |
| Approval / tool permissions | `work` / EffectPort, `attempt` / Sandbox | Check real provider-side tool reachability; no Javis trust-mode clone |
| Research source and proof coverage | `verifiers` + `artifacts` + `work` | Verifier report of `evidenced / unproved / refuted / inconclusive`; subject+criteria pinned, no new ledger |
| Browser execution efficiency | `runtime-web` | Driver/session pooling measured under own lifecycle, no browser-wide global state |
| CLI warm starts | `runtime-cli` / `attempt` | Limit process/credential lifetime; preserve cancel, sandbox, quota and output reproducibility |
| Incident summaries | `doctor` + `host` | Read-only projection of existing failures, not a second task board |
| Optional connector/tool integration | DSH Cordis plugin row, `bundle` config, `mcp` front | Use DSH plugin standard; add a package **only** on evidence of independent lifecycle |
| Declarative multi-step workflow | `workflows` + `work` | Existing step graph and pinned Workflow Artifact, no new graph engine |
| Integration/evaluation test harness | `testing` | Negative tests and real-Host smoke with changed dependency/provider, not merely unit mocks |
| Installation and rollback | `install` + `bootstrap` + `doctor` | Recovery and upgrade evidence, no automatic updater replacement |

## 4. Conditional future overlay: no new package required for existing Work guarantees

The first intervention is **inside today's 19 packages**. Dashed elements are candidate behaviors, **not additional packages or deployed capabilities**.

~~~mermaid
flowchart TD
  Input["Operator-approved Intent / Task<br/>existing records and callers"]
  Work["@system/work<br/>Work, pinned workflow and decisions"]
  Run["@system/runtime-cli / runtime-web<br/>Worker selection and bounded run"]
  Attempt["@system/attempt<br/>isolation and lifecycle"]
  Art["@system/artifacts<br/>immutable, full evidence"]
  Check["@system/verifiers<br/>exact-subject checks"]
  Effect["@system/effects<br/>authorized, reconciled writes"]
  Gap["Candidate: proof-coverage projection<br/>(inside existing verifiers/work)"]
  Preview["Candidate: loss-aware context view<br/>(inside runtime/artifacts)"]
  Score["Candidate: shadow model scorecard<br/>(inside runtime/work)"]
  Input --> Work --> Run --> Attempt --> Art
  Work --> Check --> Art
  Work --> Effect
  Art -.-> Gap
  Art -.-> Preview
  Work -.-> Score
  Check -.-> Gap
  Check -.-> Score
  Preview -.-> Run
~~~

A candidate package does **not** emerge solely because Javis has one. Examples that must **remain uncreated** unless separately justified: `@system/evidence` (duplicates immutable Artifacts/VerifierPort), `@system/agent-memory` (duplicates canonical Work state), `@system/job-queue` (duplicates Host/Work), `@system/tool-hub` (MCP front is not the Tool authority), `@system/model-router` (routing may fit a Worker adapter), `@system/code-mode` (could be a configured sandboxed capability). **These names are hypothetical anti-proposals, not work items.**

### 4.1. New Knowledge & Obsidian packages **may** be appropriate

The existing packages still own authoritative execution and verification; that does **not** mean all future capabilities must fit inside them. The operator permits new package proposals under Everything Is A Plugin when the capability has a distinct contract, lifecycle, testability and deployment boundary. Four **unimplemented** candidates are described in [RES-0041](RES-0041-javis-new-packages-knowledge-obsidian.md).

| New candidate | Proposed layer | Boundary | Why it could earn a package |
|---|---|---|---|
| `@system/knowledge` | L1 pure library | Versioned Note/Source/ClaimRefs and provenance metadata; **no new Work/Artifact ledger** | Stable contract shared by independent vault adapters and retrieval |
| `@system/obsidian` | L3 off-by-default DSH row | Read-only local Markdown vault adapter; optional CLI, URI and Headless sync bridges; operator-authorized write EffectPort | External filesystem lifecycle and scope/permission boundary |
| `@system/recall` | L3 off-by-default DSH row | Disposable searchable index, bounded excerpts, source-path/hash citation | Independently rebuildable performance and retrieval lifecycle |
| `@system/curation` | L3 off-by-default DSH row | Source→Wiki/Memory **proposal Artifact** under review; no auto-publish | Separate untrusted model evaluation and proposal lifecycle |

**Potential total = 23 packages only if all four are separately justified and implemented.** These are *candidate package names* rather than current imports or declared DSH rows. The three proposed L3 rows communicate through lower-layer contracts or DSH injection and **must not import one another**.

~~~mermaid
flowchart LR
  Vault["Existing user Obsidian vault<br/>Markdown · YAML · wikilinks · Bases"]
  Obs["@system/obsidian<br/>NEW optional L3"]
  K["@system/knowledge<br/>NEW library L1"]
  Recall["@system/recall<br/>NEW optional L3"]
  Curate["@system/curation<br/>NEW optional L3"]
  Art["@system/artifacts<br/>EXISTING L0"]
  Work["@system/work<br/>EXISTING L1"]
  Verify["@system/verifiers<br/>EXISTING L3"]
  Effects["@system/effects<br/>EXISTING L3"]
  Vault -->|"scoped read"| Obs -->|"notes + hashes"| K
  K -->|"validated refs"| Recall
  Recall -->|"bounded source excerpts"| Work
  Work --> Verify --> Art
  Art -->|"explicit source refs"| Curate
  Curate -->|"NoteProposal Artifact"| Art
  Work --> Effects
  Effects -.->|"authorized, reconciled write"| Obs
~~~

The arrows are **logical flow**, not TypeScript dependencies: an approved publish is under the existing `EffectPort` authority, not a direct grant to a Worker or to `@system/curation`. [RES-0042](RES-0042-obsidian-second-brain-vault-design.md) proposes an *opt-in* vault mapping for Software Development and Scientific Research, without relocating or overwriting existing Obsidian notes.

**Updated ROI:** [RES-0043](RES-0043-javis-obsidian-roi-reassessment.md) makes a crucial build-vs-buy distinction: Obsidian CLI, core Bases/Web Clipper and an existing MCP/REST plugin supply much of the vault interface. The four rows above are **options, not a roadmap**; a no-new-package scoped read-only pilot comes first, and a cross-source bounded-retrieval plugin has the strongest conditional new-package case.

## 5. Conditions for *ever* making a package

The package is justified only if an [Everything Is A Plugin](../architecture/plugin-composition-principles.md) seam exhibits **independent ownership, lifecycle, boundary, or conformance tests** not satisfied by an existing package. Before a package proposal:

1. Name exact consumer and source-of-truth records, its input/output/authority contract and its dependency direction in the 7-layer table.
2. Prove an existing library/port/Workflow/config cannot meet it with lower cost; compare against a DSH upstream capability and existing System implementation.
3. Require typed contracts, failure/unknown semantics, no new source of acceptance, real Host tests, an unload/upgrade/replay test and benchmarked improvement.
4. Adding a package requires a **separate operator-approved ADR-0025 amendment and update to the enforced layer test**, package.json references, bundle composition if mounted, and docs; a research PR cannot do this.
5. Fail the proposal if it increases duplicate state, creates an import cycle, adds unreviewed elevated plugin code or weakens stable-release scope.

## 6. System use cases: same core, distinct verification

| Step | Software Development | Scientific Research |
|---|---|---|
| Input | Scoped repo change or bug | Question with references, or an analysis repository |
| Execution | `develop` with selected coding Runtime | `research` for cited report; `develop` for reproducible analysis |
| Evidence | Pinned checks, negative tests, exact commit | Source quotations, provenance; for analysis, pinned check re-runs hashed input |
| Interpretation | Exact-subject check pass does not prove every unstated requirement | Citation presence does **not** prove claim truth; operator confirmation required for sourced report |
| Effect/outcome | Authorized push/PR/merge | Accepted report Artifact or change with reproducible result |

Refer to the [stable release qualification](../requirements/stability.md) and [verification limitations](RES-0034-verification-production-readiness-audit.md). Do not infer acceptance from a Worker answer, a model self-score, or a Javis-style task state.

## 7. Reading guide

[RES-0038](RES-0038-javis-os-package-lessons.md) gives the source-pinned mechanism analysis; [RES-0040](RES-0040-javis-adoption-evaluation.md) defines experiments; [RES-0041](RES-0041-javis-new-packages-knowledge-obsidian.md) proposes **new packages** and [RES-0042](RES-0042-obsidian-second-brain-vault-design.md) specifies the Obsidian Second Brain layout and safeguards. Current contracts are [packages](../../packages/README.md), [control-plane](../architecture/control-plane.md), [plugin boundaries](../architecture/plugin-composition-principles.md) and [ADR-0025](../decisions/ADR-0025-packages-sit-in-layers.md).
