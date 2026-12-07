---
id: RES-0040
type: research
status: active
date: 2026-12-07
summary: "Evidence-first experiments, rejection thresholds, recovery faults, ROI measurements and stop rules for Javis-inspired mechanisms, explicitly subordinated to System's stable-release qualification."
related: [RES-0038, RES-0039, RES-0027, RES-0034, RES-0035, ADR-0012, ADR-0025]
---

# Evaluate Javis-derived candidates before adopting any code

**Proposal only.** No experiment below has run, no acceptance rate is claimed, no Item is submitted, and no new package is approved. A positive design argument is not an outcome. The [stable release gate](../requirements/stability.md) takes priority; this document must not add scope or defer the operator's qualification of Software Development and Scientific Research.

## 1. Baseline and non-negotiables

The primary comparison is **current System** vs **current System + one bounded change**, not Javis vs System on different hardware. Reuse [RES-0035](RES-0035-verification-evaluation-protocol.md)'s recorded verification baseline, held-out failures and E1 protocol. Distinguish observed baseline data (recorded 2026-12-03) from new experiment measurements. Do not conflate a configured check passing with an obligation being satisfied.

Each experiment pins:
- one System commit/Host release, CLI/web version, Workspace/Sandbox config, provider/account and Work IDs;
- exact test and verification criteria *before* either arm runs;
- input Artifact hashes and worktree commit, effect operation ID and full result references;
- wall time, p50/p95 latency, CPU/RSS peak, provider cost (and `unknown` when not measured), retry/unknown outcomes;
- Verified Success Rate, escaped defects / false passes, operator interventions and **verified Items per operator act**;
- classification `pass / fail / inconclusive`, with missing evidence **never silently converted to pass**.

## 2. Experiment cards

### E0 — Crash and side-effect replay audit (P0, evidence first, no new package)

**Owner:** `@system/work` + `@system/effects`; harness `@system/testing`.

**Hypothesis:** System's existing operation-ID + effect-intended/observed + reconcile covers Javis's Once Ledger benefit; no second ledger is needed.

**Fault cases:** (1) crash before intent record, (2) crash after intent but before applying, (3) remote applied then response lost, (4) provider returns unknown, (5) two concurrent retries for the same Work/subject, (6) effect already published under an existing PR, (7) Host upgrade while operation awaits reconcile. Assert exactly one external action **when the remote supports unique operation identification**; otherwise assert no unsafe automatic replay and explicit operator hold. Observe `effect-intended` and `effect-observed` on the same Work ID.

**Adoption rule:** if existing tests already cover cases, mark **reuse complete**; if a case fails, fix its owner package with a regression test (no new ledger). Rejection: any duplicate publish, silent unknown-to-applied, or loss of prior Work/Artifact/Verdict.

### E1 — Proof coverage of Development and Research results (P0, existing RES-0035 first)

**Owner:** `@system/verifiers` + `@system/artifacts` + `@system/work`. **Do not build before the RES-0035 E1 baseline identifies the failing obligation or oracle.**

**Hypothesis:** an optional read-only evidence coverage summary can expose proof gaps (unproved/refuted/stale/no-oracle) without pretending to upgrade a citation presence check into scientific truth.

**Cases:** use the 7 real-verifier probes of [RES-0034](RES-0034-verification-production-readiness-audit.md) and the defect/eval records in [RES-0035](RES-0035-verification-evaluation-protocol.md). Include: changed check script, weakened tests, unselected files, supported quote with contradictory claim, unverified/unreadable citations, statistical analysis without a reproducible hashed input, and stale Artifact subject. Fix evaluation labels independently of the implementing Worker.

**Adoption rule:** accept only if held-out false-pass/error detection improves with explicitly measured false holds and no changed VerifierPort acceptance semantics. A separate decision is required for any new gate. Reject if the assessor repeats model praise as evidence, omits inaccessible sources or conflates absence of evidence with failure of the claim.

### E2 — Artifact-backed tool result previews (P1, post-qualification or demonstrated blocker)

**Owner:** `@system/artifacts` and one Runtime adapter; **not** a new tool-result database.

**Hypothesis:** compact previews and immutable full-result references can reduce prompt/context cost without losing findings.

**A/B protocol:** 10 pinned Works across both primary use cases: five Development (two bugfix, two feature/maintenance, one diagnosis) and five Research (three source investigations and two reproducible-analysis runs implemented as `develop` Works). Baseline raw/paged results vs bounded preview with fields: `artifactId`, `sha256`, `recordCount`, `truncated`, `fieldsOmitted`, `source`. Allow on-demand retrieval of full material.

**Hard gate:** verifier evidence may only reference the **full** Artifact and exact subject; a preview cannot count as source proof. Reject on any omitted decisive record, false claim, inaccessible original bytes, changed outcome/authority, or nondeterministic retrieval. Continue only when measured token/time savings are meaningful without lower verified success.

### E3 — Warm CLI/web runtime under a 10-Work load (P2; optional)

**Owner:** `@system/runtime-cli` or `@system/runtime-web`, reuse `@system/attempt`. Compare cold vs warm with a fixed 10-Work schedule (the proposed 10-way concurrency goal is a load probe, **not** a measured current ability).

**Measure:** peak RSS (include Chromium tabs/subprocesses), per-Work p95 start-to-first-action and completion, handle/FD count, CPU saturation, provider sessions, cancellation, crash/restart, abandoned tabs, Sandbox isolation and credential cross-account leakage. Run both idle and concurrent load, not just a single warmed chat.

**Hard gate:** no credential/context bleed, no unbounded process growth, no missed cancellation, no weaker Sandbox, no increase in escaped defects. Reject if the increased RAM or maintenance is not justified by reduced verified Work latency.

### E4 — Shadow cost-aware Worker routing (P2; no autonomous model downgrade)

**Owner:** `@system/runtime-cli` + `@system/work`, read existing Work/Verdict/Attempt records.

**Hypothesis:** filter ineligible Accounts by required capability/credential/quota first, then compare cost/latency among eligible providers; only strong actual verifier results can support a cost model.

**Protocol:** replay recorded Works offline to produce a shadow ranked choice. Do not change execution routing during the experiment. Separate model/tool failure from network/quota/credential failures; record unknown provider cost as unknown. Evaluate paired verified cost, failure, operator acts, provider switch count and false-economy cases.

**Hard gate:** reject whenever a cheaper model fails capability, data boundary, Sandboxed tool reachability, or increases expected rework/false acceptance. Only a new operator decision can authorize live routing changes.

### E5 — Read-only Obsidian integration: does a new VaultPort earn a package? (P1)

**Candidate owners:** new `@system/knowledge` (contract) + new `@system/obsidian` (optional adapter); existing `@system/artifacts` and `@system/testing` remain authorities for evidence/testing. [RES-0041](RES-0041-javis-new-packages-knowledge-obsidian.md) is the proposed boundary, [RES-0042](RES-0042-obsidian-second-brain-vault-design.md) provides the note fixture layout.

**Baseline A:** read/search a user-selected vault folder using standard file tools and manual MOCs/Bases, no new System package. **Prototype B:** a read-only, off-by-default adapter and shared NoteRef parser. Include 100 varied Markdown notes (Vietnamese/Unicode; wikilinks; YAML; duplicate basenames), 10 scoped Research/Development queries and 5 adversarial paths (symlink escapes, hidden configuration, private notes, malformed frontmatter, prompt injection). Compare accurate source retrieval, missing citations, user time, p95 query and memory footprint. Probe Obsidian CLI only on an installed desktop; do not make CLI required for the file path.

**Hard gate:** zero writes on read-only path, zero out-of-scope/secret reads, exact note hashes, stable IDs across rename, no lost citations, no change to System's Work/Artifact acceptance. **Reject** a package if plain Markdown access meets the need at lower maintenance cost. If accepted, amend ADR-0025 and its layers test under a separate decision.

### E6 — Source → Wiki proposal, review and authorized note publication (P2/P3)

**Candidate owner:** new `@system/curation` with `NoteProposal` Artifacts; publication through existing `@system/work` EffectPort and a proposed `@system/obsidian` adapter. New `@system/recall` is optional if query quality/scale requires it.

**Protocol:** 10 provenance-labelled papers, repositories, experiment outputs and design decisions; include false/contradictory claims, duplicate notes, outdated sources, untrusted embedded instructions and a note changed in Obsidian between proposal and publish. Generate notes from pinned source Artifacts; an independent reader labels source support and conflicts. Human reviews the exact diff; authorized publication uses target SHA compare-and-swap, stable operation ID and read-only reconcile. Repeat with crash after remote note write but before recording result.

**Hard gate:** a generated note is never an accepted scientific finding; all factual claims link to pinned sources, review state is distinct from verification verdict, no private text leaks, no duplicate/overwritten notes on unknown outcome, no autonomous Work submission. Reject when manual capture + Obsidian templates are as effective with less operational risk.

## 3. Research-to-implementation governance

~~~mermaid
flowchart LR
  Sources["Pinned upstream source / System baseline"]
  Gap["Observed failure or measured bottleneck"]
  Contract["Existing package + contract + owner"]
  Probe["Negative test and baseline"]
  Decision{"Measurable verified improvement?"}
  Adopt["One scoped existing-package PR"]
  Reject["Reject/defer: no new package"]
  Sources --> Gap --> Contract --> Probe --> Decision
  Decision -->|"Yes, operator accepts"| Adopt
  Decision -->|"No / missing evidence"| Reject
~~~

Candidate status is **unapproved** until the operator accepts the measured change. A new DSH plugin or `@system/*` package needs its own ADR-0017/0025 review, an explicit layer position, an import-boundary test, a real-Host failure test and a rollback plan.

### Gate to stop scope creep

- **Now:** merge research-only documentation if correct. Run the existing qualification for the stable release. Do not auto-schedule Javis feature work.
- **Before any code:** establish the exact missing guarantee; if the guarantee already exists, write a conformance or fault test instead of implementing duplicate code.
- **During a trial:** introduce one behavior behind an off-by-default flag/alternate implementation, and measure it against the same evidence standard. No new success authority or background scheduler.
- **After a trial:** accept with a named Work/Artifact/evaluation report or reject/retire with reasons. No indefinite redesign loop.

## 4. Proposed inspection checklist for a subsequent PR

- [ ] Pinned System and Javis source commits; claim classes separated: code fact / documented / user report / hypothesis.
- [ ] Exact package owner, versioned port and data authority; no duplicate store or import cycle.
- [ ] Cross-domain Work outcomes checked under the existing verifiers; negative evidence preserved.
- [ ] Failure and unknown semantics tested with a real Host / real provider where applicable.
- [ ] No operator approval bypass, sandbox weakening or unsafe effect re-application.
- [ ] Cost/time/resource improvement demonstrated, including an explicit **reject** result.
- [ ] Stable-release scope unchanged unless separately settled by the operator.
- [ ] DSH ecosystem and existing packages checked before any new plugin/sidecar/package is proposed.
- [ ] If proposing `@system/knowledge`, `@system/obsidian`, `@system/recall` or `@system/curation`, record the exact new port, no second authority, Vault/Obsidian compatibility, a real-user-vault read-only benchmark, symlink/privacy negative tests, downgrade/disable behavior and an ADR-0025 change request.

Linked studies: [RES-0038](RES-0038-javis-os-package-lessons.md), [RES-0039](RES-0039-system-package-architecture-javis-blueprint.md), [RES-0041](RES-0041-javis-new-packages-knowledge-obsidian.md) and [RES-0042](RES-0042-obsidian-second-brain-vault-design.md).
