---
id: RES-0042
type: research
status: active
date: 2026-12-07
summary: "Obsidian-compatible, operator-owned Second Brain design informed by Javis Sources/Wiki/Memory, with vault templates, provenance-aware note schema, optional CLI/Headless, retrieval and safe review-first publication."
related: [RES-0038, RES-0039, RES-0040, RES-0041, RES-0034, RES-0035, ADR-0003]
---

# Obsidian-compatible Second Brain for System

**Research and OPTIONAL vault blueprint, not a migration script, an accepted requirement, an implemented feature, or a replacement for System's Artifact/Work ledger.** The operator already uses Obsidian: **respect the existing vault first**. Never automatically restructure, rename or move its notes. Start with read-only discovery and an allowlisted project subfolder; provide templates only if explicitly requested.

**Build-vs-buy note:** [RES-0043](RES-0043-javis-obsidian-roi-reassessment.md) compares the existing Obsidian ecosystem to proposed System packages. The layout is a **user option**, not evidence that a custom Obsidian connector, search UI or AI auto-learning engine has positive ROI.

## 1. What to learn from Javis's real design

Javis documents a Markdown Second Brain with three core layers **Sources → Wiki → Memory**, and separate `agents/`, `workflows/`, `skills/` and operational files. The code lives in the pinned Javis tree:

| Javis source | Observed pattern | What System should do differently |
|---|---|---|
| [Second Brain docs](https://javisos.com/en/docs/second-brain-memory-wiki/) and [ARCHITECTURE.md](https://github.com/blogminhquy/javis-os/blob/9769ca2b10a4a9a08238c549ea5afb201ca775fb/ARCHITECTURE.md) | Original raw `sources/` → distilled `wiki/` → long-term `memory/`; Obsidian-compatible Markdown | Keep notes user-owned and provenance-aware; don't turn distillation into a System verification pass |
| [learn.py](https://github.com/blogminhquy/javis-os/blob/9769ca2b10a4a9a08238c549ea5afb201ca775fb/server/learn.py) | Read-only model learning fork proposes a manifest; trusted host promotes, with secret/injection checks | Keep model-generated note **proposals** as immutable Artifacts first; only an explicit human-authorized Effect publishes |
| [git_brain.py](https://github.com/blogminhquy/javis-os/blob/9769ca2b10a4a9a08238c549ea5afb201ca775fb/server/git_brain.py) | Scoped commits, Git-backed undo, cross-process BrainLock | Compare-and-swap per note and abort on conflict; respect the user's existing Sync/Git strategy rather than doing unexpected auto-commits |
| [memory_index.py](https://github.com/blogminhquy/javis-os/blob/9769ca2b10a4a9a08238c549ea5afb201ca775fb/server/memory_index.py), [wiki_recall.py](https://github.com/blogminhquy/javis-os/blob/9769ca2b10a4a9a08238c549ea5afb201ca775fb/server/wiki_recall.py) | Rebuildable SQLite index, bounded search/read/map views and related wikilink neighbors | Index is disposable, retrieved excerpts always link to exact source hash + location, never become an authoritative fact by themselves |
| [agent_recall.py](https://github.com/blogminhquy/javis-os/blob/9769ca2b10a4a9a08238c549ea5afb201ca775fb/server/agent_recall.py) | Bounded always-on rules/map, query-specific retrieval and on-demand self-lookup | Keep System operator policy in the existing authority/safe prompts; do NOT ingest vault text into high-priority instructions |

Javis's model is useful but its product scope is personal assistant/business knowledge. System's Second Brain is instead a **research-and-development knowledge interface**, subordinate to verifiable outcomes.

## 2. Obsidian-specific capabilities confirmed in official docs

- [Vault storage](https://obsidian.md/help/data-storage): notes are Markdown files in an ordinary local folder; external editors work and Obsidian refreshes changes. **Avoid nested vaults** and ignore `.obsidian/` config when indexing unless the operator explicitly authorizes it.
- [Properties](https://obsidian.md/help/properties): YAML frontmatter supports string, list, number, date, checkbox and tags; favor flat scalar/list fields rather than nested JSON object metadata.
- [Links](https://obsidian.md/help/links): both `[[wikilinks]]` and standard Markdown links are supported. For durable machine references use stable note IDs and exact Artifact hashes **in addition to** human-friendly links. Non-Obsidian readers may not resolve wikilinks.
- [Bases](https://obsidian.md/help/bases): built-in database-like tables/cards/filtering on note properties; a `.base` view is NOT a second database, nor a verification status ledger.
- [Obsidian URI](https://obsidian.md/help/uri): open a note from System using a local deep link (encode vault and note path). Do not use URI `overwrite` as a background write route.
- [Obsidian CLI](https://obsidian.md/help/cli): 1.12+ installer provides `read`, `search`, `backlinks`, `unresolved`, `base:query`, etc. App must run (or may be launched by the command); **optional desktop path**.
- [Obsidian Headless Sync](https://obsidian.md/help/sync/headless): separate beta client for sync on a machine without the desktop app. Needs a Sync subscription; avoid simultaneous desktop/Headless sync on the same device and back up first.
- [Sync FAQ](https://obsidian.md/help/Obsidian%2BSync/Frequently%2Basked%2Bquestions): concurrent third-party sync with Obsidian Sync may produce duplicates/conflicts; no automatic Git/Sync mixing.

## 3. Optional template for a new vault or a *subtree* of an existing vault

**This is an example, not a required migration.** Existing folders may map to the logical areas through adapter configuration; System should not move personal files or impose names.

~~~text
Research-Brain/                          # An existing Obsidian vault, or opt-in new one
  00 Home/
    Home.md                               # Human-authored MOC (map of content)
  10 Sources/
    Papers/                               # Bib/DOI/URL, captured evidence refs
    Repositories/                         # Links to pinned upstream commits
    Datasets/                             # Dataset hashes, licenses, access scope (not raw private data)
  20 Wiki/
    Methods/                              # Curated reusable methods/concepts
    Genetics/                             # Example field notes for scientific research
    Engineering/                          # Example field notes for software development
  30 Projects/
    System/                               # Reading links, not canonical Work state
    DNA/
    T2D/
  40 Experiments/
    Reproduction/                         # Inputs, environment, run/artifact refs
  50 Decisions/
    Architecture/                         # ADR summaries linking to authoritative repo
  60 Playbooks/
    Research/
    Development/                          # References to canonical skills, not copies
  70 Memory/
    Reviewed/                             # Manually chosen stable preferences/lessons
    Proposals/                            # Untrusted, unpublished suggestions
  90 Views/
    Research.base                         # Filtered view over source/research notes
    Projects.base
  99 Templates/
    Source.md
    Concept.md
    Experiment.md
    Decision.md
  .obsidian/                               # Obsidian app config: never auto-ingest by default
~~~

**Three conceptual layers** are still Javis's `Sources → Wiki → Memory`. Projects, Experiments, Decisions and Playbooks are *ways of navigating those notes*, not additional truth databases. Obsidian Bases handles views; Work and Artifacts remain in System.

### A note's job

| Type | What it contains | What it does NOT prove |
|---|---|---|
| `source` | What a source said, where/when retrieved, immutable raw Artifact/source hash, license and access scope | That every source claim is true or applicable |
| `concept` | Curated synthesis, competing views, links to multiple sources and uncertainties | A new independent scientific result |
| `project` | Project context, question list, repository/Work/Artifact pointers | Canonical Work status or approval |
| `experiment` | Hypothesis, input hash, protocol, environment, run/reproduction references and caveats | Reproducibility until an independent run passes |
| `decision` | A human-readable pointer to an accepted ADR or operator decision | Authority to override the real ADR |
| `playbook` | A human note that references an approved Skill/Workflow | Permission to execute or install code |
| `memory` | Operator-reviewed long-term preference or lesson with expiry/uncertainty | License to silently change policy or trust arbitrary chat text |

## 4. Example minimal YAML schemas (Obsidian-compatible)

**Source note**, for instance a paper or dataset:

~~~yaml
---
uid: "src-example-001"
kind: source
curation: captured
title: "Example research source"
source_url: "https://example.org/research"
source_commit: ""                # repository sources only
artifact_ref: "<exact System Artifact ID, if captured>"
source_sha256: "<sha256 of captured raw bytes, if available>"
captured_at: 2026-12-07
access: public                    # or restricted; never assume public
tags:
  - sources
  - research
---
~~~

Body: cite a passage/location or table, describe what was observed, mark unconfirmed statements, and link to a local `[[20 Wiki/Methods/Concept]]` if relevant.

**Concept note** generated as a *proposal*, not published fact:

~~~yaml
---
uid: "concept-example-001"
kind: concept
curation: draft
title: "Example method"
source_refs:
  - "src-example-001"
artifact_ref: "<proposal Artifact ID, if produced by System>"
last_reviewed: 2026-12-07
tags:
  - wiki
  - methods
---
~~~

Body: "Evidence supports ...", "Does not establish ...", "Conflicting evidence ...". Human review can set `curation: reviewed`. **That is not `VerifierPort.pass`**; the note must never reuse System's word "verified" as a substitute for a pinned Work Verdict.

**Experiment note**:

~~~yaml
---
uid: "exp-example-001"
kind: experiment
curation: draft
input_sha256: "<input bytes hash>"
source_refs:
  - "src-example-001"
work_ref: "<System Work ID>"
result_artifact_ref: "<System Artifact ID>"
environment_ref: "<environment or lockfile Artifact ID>"
tags:
  - experiment
---
~~~

Body must state the exact command/method and uncertainty, and link to the verifier's recorded evidence rather than copying `pass` from a chat message.

**Schema conventions:** all properties are flat YAML scalars/lists (Obsidian native), `uid` unique within the approved vault namespace, stable even if a note is renamed, `curation` is editorial state, and references to remote work are immutable IDs or pinned URLs. No secret tokens, account credentials, private chat logs or unnecessary personal attributes. Missing source hash must be explicit; a remote URL alone is not a captured immutable source.

## 5. Provenance-preserving flow

~~~mermaid
flowchart LR
  Raw["Paper / Repo / Dataset / URL"]
  Store["Existing System Artifact<br/>raw source hash"]
  Draft["New @system/curation<br/>NoteProposal Artifact"]
  Review["Operator review<br/>approve / reject / edit"]
  Vault["Obsidian vault<br/>Sources / Wiki / Memory"]
  Index["New @system/recall<br/>rebuildable search"]
  Worker["Runtime receives bounded excerpts<br/>with exact source and path"]
  Verify["Existing VerifierPort<br/>exact-subject checks"]
  Raw --> Store --> Draft --> Review -->|"authorized publish via EffectPort"| Vault
  Vault --> Index --> Worker --> Verify
  Store --> Verify
~~~

When no new package exists, the operator can already follow this process manually using Obsidian and System's current Artifact/report links. Packages only earn their existence by **reducing measured effort or false evidence without weakening authority**.

### Retrieval policy inspired by Javis's agent recall

1. **Policy tier:** stable operator/system rules from System configuration, **never from vault text**.
2. **Map tier:** only a short vault/collection synopsis (number of notes, scope, available subjects), not a 20 KB always-on Memory index.
3. **Recall tier:** per-task bounded excerpt search with `NoteRef`, exact source and digest; retrieve the complete original on demand.
4. **Verification tier:** the Verifier reads the exact subject/source Artifact independently. An uncited context snippet cannot count as proof.

**Never auto-promote** a model's previous answer, a social page, an untrusted PDF instruction or a stale Wiki note into higher-priority system instructions or an accepted scientific claim.

## 6. Security, sync and lifecycle scenarios

- **Read-first:** discover only user-selected vault roots; no auto-scanning of entire home; allowlist folders; default exclude `.obsidian/`, `.git/`, private folders, binary attachments, credentials and ephemeral notes.
- **File isolation:** validate canonical path and symlink target, file type/size, case-fold collisions on Windows/macOS, Unicode names and note renames; no links escaping the allowed vault.
- **Parallel edits:** capture original note SHA at proposal time; publish by compare-and-swap; on external edit or sync conflict produce a side-by-side diff and **hold**, never overwrite.
- **Unknown writes:** issue stable operation ID through existing Work EffectPort; after crash/time-out, reread target and reconcile `applied / absent / unknown` before a safe retry; never blindly repeat a publish.
- **Sync:** do not install, reconfigure or invoke Obsidian Sync, Git, Headless or desktop CLI without user authorization. Use **one sync mechanism per device**, back up before an experiment. Do not mount a personal vault in an untrusted shared container.
- **Private data:** user scope vs project scope explicit; retrieval cannot surface unrelated private note text in a Worker prompt or its logs; redact and cap exports.
- **No self-mutation:** never auto-edit canonical `PLAN.md`, `STATUS.md`, ADRs, Skills, Workflows, verified Artifacts or the user's existing vault without the appropriate independent authority.
- **Recovery:** index can be destroyed and rebuilt from notes; vault revision/backup remains outside disposable index; missing originals return `unavailable`, not silently lower confidence.

## 7. End-to-end acceptance and failure tests

1. Read a clean existing Obsidian vault without changing one byte; diff across 100 notes, including Vietnamese Unicode filenames.
2. Import notes with wikilinks, Markdown links, aliases, duplicate basenames, headings, broken/unresolved links and YAML types; preserve unknown fields and never corrupt notes.
3. Attempt traversal, symlink outside root, symlink race, hidden `.obsidian` file, secret-bearing note and restricted folder; deny and audit.
4. Simulate two editors plus Obsidian Sync conflict; publish refuses a stale SHA; no data loss or duplicate notes.
5. Simulate crash before/after external publish with an unknown response; EffectPort reconciles before any retry; no duplicate publication.
6. Delete and rebuild the recall index; same source/path/digest semantics; no extra canonical Work/Artifact state.
7. Test a contradictory claim derived from a real citation; note can remain `draft`/`reviewed` but does **not** cause the research Verifier to pass.
8. Run real System Research and Development Works, measure complete source retrieval, recall precision, verified outcome, operator time, privacy leakage and resource cost against a no-plugin baseline.
9. Disable `obsidian`, `recall` or `curation` independently and restart the Host; Work remains recoverable, immutable Artifacts survive, and external notes remain unchanged.
10. Only if CLI mode is installed: test `obsidian read/search/backlinks/base:query` against file reads; if desktop/headless is unavailable, System still works.

**Stop rule:** if read-only Markdown + manually maintained MOCs/Bases already meets the need, do not build a four-package platform. Adopt a single contract or connector at a time. The [experimental gates](RES-0040-javis-adoption-evaluation.md) and [new-package proposal](RES-0041-javis-new-packages-knowledge-obsidian.md) are separate decisions from current stable release qualification.

## References

Primary: [Obsidian Vault storage](https://obsidian.md/help/data-storage), [Properties](https://obsidian.md/help/properties), [Internal links](https://obsidian.md/help/links), [Bases](https://obsidian.md/help/bases), [CLI](https://obsidian.md/help/cli), [URI](https://obsidian.md/help/uri), [Headless Sync](https://obsidian.md/help/sync/headless); [Javis Second Brain](https://javisos.com/en/docs/second-brain-memory-wiki/) plus the pinned code links in section 1. Comparison with System: [RES-0038](RES-0038-javis-os-package-lessons.md), [RES-0034](RES-0034-verification-production-readiness-audit.md), [RES-0035](RES-0035-verification-evaluation-protocol.md).
