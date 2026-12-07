---
id: RES-0041
type: research
status: active
date: 2026-12-07
summary: "Candidate new @system/knowledge, obsidian, recall and curation packages as independently testable capabilities, with DSH layer/port proposals, authority boundaries and explicit acceptance gates."
related: [RES-0038, RES-0039, RES-0040, RES-0042, ADR-0017, ADR-0025, RES-0021, RES-0033]
---

# New package candidates: Knowledge & Obsidian as composable plugins

**The operator explicitly allows proposals for NEW packages under Everything Is A Plugin.** This is a research design, **not** authorization to create them in `packages/`, modify the composition, amend an ADR, or alter stable-release qualification. The [Charter](../requirements/purpose.md) and [ADR-0025](../decisions/ADR-0025-packages-sit-in-layers.md) remain binding until a separate decision changes them.

**ROI clarification (2026-12-07):** [RES-0043](RES-0043-javis-obsidian-roi-reassessment.md) evaluates these four candidates against the **existing official Obsidian CLI, Bases, Web Clipper and Local REST API with MCP**. It supersedes the P1/P2/P3 priority labels below: first measure a no-package, read-only integration baseline; `@system/recall` is the strongest **conditional** new package; the full `@system/obsidian` and auto-curation packages are deferred unless a unique gap is demonstrated.

The question is not "which Javis modules should become packages?" It is: **which independent System capabilities would make verified Software Development and Scientific Research easier, without duplicating the authoritative Work ledger, Artifact store, approval or Verifier?**

## 1. Candidate package catalogue (19 current; up to 4 proposed, not yet built)

| Proposed package | Mechanism | Distinct owner and output | Candidate layer / packaging | Evidence-based decision |
|---|---|---|---|---|
| **`@system/knowledge`** | Reusable NoteRef, SourceRef, ClaimRef and provenance schemas, parsing/validation, link resolution contract | Note metadata **validation and identity**; immutable Artifact is still System's evidence source | **L1 pure library**, no Cordis row at first; no dependency on `work` (same layer) | **P1 candidate** if both vault and recall adapters need stable shared versioned schemas |
| **`@system/obsidian`** | Optional adapter to existing Obsidian vault via Markdown filesystem; optional desktop CLI/URI; optional Headless Sync integration kept separate | **VaultPort** reads note snapshot, lists files, resolves references; optional authorized note-publish EffectPort | **L3 optional DSH row**; default disabled and read-only | **P1 candidate** for a real vault with interoperability tests, user-owned path |
| **`@system/recall`** | Search/retrieval over knowledge notes with keyword index, linked notes and bounded context | **RecallPort** returns source-bound excerpts + completeness/truncation flags; index is rebuildable | **L3 optional DSH row**; own disposable index, no authoritative note store | **P2 candidate** only when raw search/context handling is a measured bottleneck |
| **`@system/curation`** | Proposes source-to-wiki note improvements, contradiction checks, deduplication and memory candidate review | **NoteProposal Artifact**, never an auto-published fact or new Work | **L3 optional DSH row**; activated by a caller/Workflow, no autonomous scheduler | **P3 candidate** after evidence labels, provenance and publication approvals pass |

**If and only if all four are adopted, the package count becomes 23.** Neither this table nor the diagram says any have shipped. A useful plugin boundary may stay a module or Workflow rather than a package (see [Everything Is A Plugin](../architecture/plugin-composition-principles.md)).

### Why these four, and not one giant `brain` package?

The **contract**, the **external vault adapter**, the **rebuildable retrieval index**, and the **AI-assisted curation workflow** change for different reasons and have different failure/security semantics. A monolithic Second Brain implementation would bind System to one note layout and put AI writing privileges next to trusted data parsing. Separate boundaries allow disabling or replacing each component.

**Why no separate `@system/knowledge-graph`, `@system/memory-db`, `@system/obsidian-ui`, or `@system/sync-engine` now?** Link adjacency is a derived projection in recall; Obsidian already renders graphs and Bases; System already has immutable Artifacts and Work; Obsidian Sync/Headless exists. Package duplication needs its own measured reason.

## 2. Proposed capability contract and fail-closed behavior

| Port | Inputs | Outputs / provenance | Invariants and negative tests |
|---|---|---|---|
| `KnowledgeNote.parse@1` | Markdown + optional YAML, explicit namespace/vault scope | `NoteRef@1 {vaultId,noteId,path,contentHash,kind,originRefs,curationState}`, validation diagnostics | Invalid YAML, duplicate note IDs, ambiguous links, unsupported metadata, missing raw source must not silently become verified facts |
| `VaultPort.read@1` (`obsidian`) | Approved vault root, relative path, allowed folders | Immutable snapshot bytes and SHA-256, path and resolved refs | No traversal/symlink escape, no secret/config read, no hidden file side effects; read-only by default |
| `VaultPort.list@1` | Root scope, bounded filters, cursor | Bounded list of note refs and source hashes | Limit count/bytes, stable pagination, no absolute paths revealed in model prompt |
| `RecallPort.query@1` | Task/Work context, allowed scope, query, token/character budget | `Excerpt@1 {noteRef, sourceRef, location, digest, length, truncated, score}` + missing/coverage report | Cross-vault leakage denied; full source retrievable; stale index invalidated; results not treated as verdict |
| `CurationPort.propose@1` | Explicit source Artifact IDs, current note refs and known decisions | `NoteProposal@1` Artifact with exact sources, diff and uncertainty | Prompt injection treated as data; no edit privilege, no fabricated citation/authority; conflict results require review |
| `vault.note.publish` (EffectPort implementation) | Operator-authorized proposal, expected target hash, stable operation ID | applied / absent / unknown plus published note hash | No blind replay on unknown outcome; compare-and-swap; conflicts held; full re-read and reconcile before retry |

Data ownership:
- **System** owns Work IDs, Artifact bytes/hashes, Verifier verdicts and Effect intent/reconciliation. None of the four packages may create a competing acceptance or Work queue.
- **User/Obsidian vault** owns note contents and local folder layout. The user's manual changes are never overwritten based on an AI guess.
- **Recall index** owns only disposable search cache. Deleting it never deletes notes, changes Artifacts or Work state.
- **Curation proposals** are untrusted candidate Artifacts until reviewed; "reviewed note" is not a System "Verified Work".
- Model/Worker **may read only a granted note scope**, and may not use a note or a retrieved snippet as higher-priority instructions.

## 3. Architecture: current System plus NEW optional packages

~~~mermaid
flowchart TB
  Operator["Operator: Obsidian vault (existing)"]
  Vault["Local .md + YAML + wikilinks + .base views"]
  Obs["@system/obsidian (NEW, optional L3)<br/>read-only VaultPort"]
  K["@system/knowledge (NEW, proposed L1)<br/>Note/Source/Provenance contracts"]
  Recall["@system/recall (NEW, optional L3)<br/>rebuildable search/linked-note index"]
  Curate["@system/curation (NEW, optional L3)<br/>NoteProposal Artifact"]
  Art["@system/artifacts (EXISTING L0)<br/>immutable source/evidence"]
  Work["@system/work (EXISTING L1)<br/>authoritative Work/Effect contracts"]
  Verify["@system/verifiers (EXISTING L3)<br/>exact-subject verification"]
  Runtimes["@system/runtime-cli / runtime-web<br/>(EXISTING L3)"]
  Effects["@system/effects (EXISTING L3)<br/>existing effect authority"]
  Operator --> Vault
  Vault -->|"read snapshot"| Obs
  Obs -->|"validated NoteRef"| K
  K -->|"read-only projection"| Recall
  Recall -->|"bounded excerpts; source refs"| Runtimes
  Runtimes --> Work
  Work --> Verify
  Verify --> Art
  Curate -->|"proposal only"| Art
  Art -->|"approved source material"| Curate
  Art -->|"exact-subject evidence"| Work
  Work --> Effects
  Effects -.->|"approved note.publish + reconcile"| Obs
~~~

*Diagram expresses **logical ports and data flow**, not TypeScript imports or proof the proposed packages are installed.* In particular, the three candidate **L3** implementations communicate through ports/service injection owned by a lower contract or an Artifact boundary; **no L3-to-L3 package value import** is permitted by ADR-0025. `@system/work` and `@system/knowledge` are both proposed at L1: neither imports the other. Wiring through the existing DSH/Cordis host and the immutable Artifact service is the integration point.

### DSH composition idea, **not** a runnable patch

~~~yaml
# Illustrative only. No rows are added in this PR.
- id: knowledge-vault
  name: '@system/obsidian'
  disabled: true
  config:
    root: '<operator-selected-vault-path>'
    mode: readonly
    include: ['10 Sources/**', '20 Wiki/**', '30 Projects/**']
    exclude: ['.obsidian/**', '**/.git/**', 'Private/**']
- id: knowledge-recall
  name: '@system/recall'
  disabled: true
  config:
    strategy: keyword-first
    maxContextChars: 6000
- id: knowledge-curation
  name: '@system/curation'
  disabled: true
  config:
    publication: proposal-only
~~~

**Safety:** The strings are **examples**, not concrete config keys or implemented plugin names. Actual manifests, config schema, DSH injection graph and row IDs would be designed and tested in a future PR. No automatic access to a home directory, broad vault, personal notes, API tokens or attachments.

## 4. Obsidian integration strategies (do not rebuild existing software)

| Transport | What Obsidian provides | Where System fits | Trade-off |
|---|---|---|---|
| **Direct Markdown filesystem** | Obsidian notes are ordinary local files and refresh after external edits ([official data storage](https://obsidian.md/help/data-storage)) | Default portable, app-independent read-only VaultPort; targeted write only through EffectPort | Need consistent path/link resolution and conflict checks |
| **Obsidian CLI** | Official [CLI](https://obsidian.md/help/cli) in Obsidian 1.12 installer: `search`, `read`, `backlinks`, `base:query` etc. | Optional desktop-only adapter when native Obsidian behavior is required | Requires suitable installed version and desktop app process; do not rely on it for VPS unattended Work |
| **Obsidian URI** | Official [deep links](https://obsidian.md/help/uri) open notes and trigger user-facing actions | Convenience "open source in Obsidian" on the operator's machine | Not a safe unguarded remote mutation API; URI encoding/consent matter |
| **Obsidian Headless** | Official [Headless Sync](https://obsidian.md/help/sync/headless) beta syncs a vault without desktop; requires Obsidian Sync subscription | Optional **sync transport** on a dedicated machine/sidecar, not another note database | Do not use desktop Sync and Headless Sync on one device; backup first; conflict and credentials policy required |
| **Obsidian Bases** | Core [Bases](https://obsidian.md/help/bases) shows tables/cards and filters on Markdown properties | Make research/decision/status dashboards from user-owned notes | A view is a projection, never System's source of Work truth |

The CLI and Headless are **not the same thing**. No Obsidian account login is needed for direct local Markdown reads. If sync is ever added, secrets belong to the trusted Host/service scope, never to Workers or vault notes. Official [Sync FAQ](https://obsidian.md/help/Obsidian%2BSync/Frequently%2Basked%2Bquestions) discourages simultaneous third-party sync and Obsidian Sync because of conflict risk.

## 5. Acceptance rules for package creation

Every package must pass **its own plugin contract**, not a count-of-packages goal:

1. **Independent purpose:** owner, lifecycle, failure semantics, stable API/port, data provenance and disable/unload behavior stated; tested against an alternate implementation or strict fake.
2. **Existing alternatives first:** compare with DSH plugins, `@system/artifacts`, `@system/work` and a plain Markdown folder. Reject package if a small library/Workflow resolves the need.
3. **Layer discipline:** amend ADR-0025 and [the enforced test](../../scripts/tests/package-layers.test.ts) in a **separate operator-approved PR**, with layer placement and no up-edge, including build references and bundle docs.
4. **Security:** no implicit vault discovery, no secrets in prompt/cache/commit, scoped path validation and symlink tests, no untrusted note as instructions, write authority separated and reconciled.
5. **Evidence:** contract tests + real-Host integration + Obs CLI smoke only where installed + failure injection; measure retrieved-source precision and cost per **verified** Work.
6. **Reversibility:** disable each plugin independently; no loss of canonical Work/Artifacts; deleting recall cache is harmless; any vault write has a backup/revision and a verifiable unknown outcome.
7. **Stable release:** none of these enter the current stable-release v2 scope automatically. Feature work should wait unless an observed blocker of the two use cases justifies separate authorization.

### Candidate decision order

- **Package proposals A:** `@system/knowledge` + `@system/obsidian`, **read-only, off-by-default**. Establish file/metadata interoperability and scope boundary against an existing vault.
- **Proposal B:** `@system/recall` only if the direct reader/search baseline is measurably inadequate for real Research/Development Works.
- **Proposal C:** `@system/curation` only after source provenance, contradiction handling and human-approved publish are proven in tests; no auto-learning from untrusted chat.

## References and next study

[RES-0042](RES-0042-obsidian-second-brain-vault-design.md) gives an opt-in real vault layout, note schemas, source-to-wiki workflow and operational safety; [RES-0040](RES-0040-javis-adoption-evaluation.md) adds evaluation cards for the new proposals. Javis source comparison: [RES-0038](RES-0038-javis-os-package-lessons.md). System boundaries: [ADR-0017](../decisions/ADR-0017-plugin-boundaries-follow-dsh-seams.md), [ADR-0025](../decisions/ADR-0025-packages-sit-in-layers.md), [Everything Is A Plugin](../architecture/plugin-composition-principles.md).
