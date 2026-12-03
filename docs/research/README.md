# Research

This area contains evidence, comparisons and rejected alternatives, **not**
binding requirements or current implementation claims. Findings can be
promoted through proposals and decisions, or retired with retained summaries.

The generated index below is the authoritative list of current research.

<!-- docs:begin index:research -->
- [RES-0015 — What System can take from Orca](RES-0015-orca-study.md) — active — What System can port or learn from Orca
  (stablyai/orca, MIT) at commit 196cf89 - nine Research Works and read-only subagent studies checked against System's
  dev at b0162e4; the operator's grilling of 2026-11-26 settled Antigravity Workers and Work-lifecycle Items (ag-1 to
  st-1).
- [RES-0016 — What System can take from Orca, round 2](RES-0016-orca-study-round-2.md) — active — Second round of the
  Orca study (2026-11-26), aimed at the day's own records - merge conflicts, docs-impact failures, an empty Worker
  output, unknown costs, a model comparison - with six Research Works, seven subagent studies and a scan of the stored
  Artifacts; Items redact-1 to runbook-1.
- [RES-0017 — What System can take from Paseo and Paradev](RES-0017-paseo-paradev-study.md) — active — What System can
  take from Paseo (getpaseo/paseo, Apache-2.0) and Paradev (paradevai/paradev, MIT), read on 2026-11-26 by eleven
  subagent studies and one probe of agyhome-1's design; candidates only, none settled.
- [RES-0018 — Review, verification and source control at Anthropic, against
  System](RES-0018-anthropic-review-verification-source-control.md) — active — Three Anthropic posts of 2026-10 and
  2026-11 on code review, verification and source control at agent scale, read against System's records of 2026-11-26;
  what they change in the decisions on smoke, the merge queue, gates that need a person and model review.
- [RES-0019 — Model review replay (rev-1)](RES-0019-model-review-replay.md) — active — Protocol and record of replaying
  a frontier model review (review-replay.yaml, removed 2026-12-01) on the diffs of two Escaped defects of 2026-11-26
  (st-1, ag-2) and ten clean merged Works, to measure recall and false alarms before any adoption; nothing is gated on
  it.
- [RES-0020 — Review eval set (evalset-1)](RES-0020-review-eval-set.md) — active — The review eval set (evalset-1) - one
  case per Escaped defect with a known change (diff, one-sentence answer key, defect ID), seeded with st-1, ag-2 and
  finish-1 of 2026-11-26; rev-1's replay reports recall on it; nothing gates on it.
- [RES-0021 — The packages against the DSH plugin standard
  (plug-2)](RES-0021-packages-against-the-dsh-plugin-standard.md) — active — The `packages/*` plugins measured on
  2026-11-27 against the DSH plugin standard of the pinned DSH 0.2.2-rc.5 (the `dsh-doc` skill and DSH's own seam
  packages) - export form, Config, services, inject, and the 40 value imports between packages, edge by edge (Item
  plug-2).
- [RES-0022 — DSH plugins, how others drive the agent CLIs, and the Scheduled
  session](RES-0022-dsh-plugins-cli-driving-and-the-scheduled-session.md) — active — What System can use from the DSH
  bundles dsh-base and dsh-web-app, how Orca, Paradev and dsh-oh-my-claude drive Claude Code, Codex and Antigravity
  (also over ACP and DSH headless), what System records about tokens and Attempt logs, what resuming a Worker's session
  would save, and how the Scheduled session did over 11 starts; settled on 2026-11-28 as ADR-0020 and Items sch-1 to
  sch-7, alog-1, alog-2, sum-1, fin-1, trace-1 and cite-1.
- [RES-0025 — Agent orchestration landscape: repositories and reusable
  mechanisms](RES-0025-agent-orchestration-landscape-20261203.md) — active — Dated inventory of agent orchestration
  projects and reusable mechanisms.
- [RES-0026 — System integration and learning opportunities (not a replacement
  plan)](RES-0026-orchestration-package-integration-map.md) — active — Evaluate orchestration lessons against current
  System packages without assuming replacement.
- [RES-0027 — Learn before adopting: orchestration evaluation
  experiments](RES-0027-orchestration-adoption-experiments.md) — active — Reproducible adoption gates, fault cases,
  evidence metrics and rollback for candidate agent orchestrators.
- [RES-0028 — Beads vs System: what is the work and who owns it?](RES-0028-beads-vs-system-work.md) — active — Compare
  Beads issue graph, Dolt and Item/Claim/Work ownership with System.
- [RES-0029 — Inside one Work: a typed graph, not an assumed sequential
  pipeline](RES-0029-typed-graph-work-execution.md) — active — Compare System's existing step DAG with Zeroshot typed
  graph control, Gas City formula v2 and Beads molecules.
- [RES-0030 — Actively maintained orchestration projects: Orchestration Atlas
  screening](RES-0030-active-orchestrator-maintenance-screen.md) — active — Activity-filtered project discovery from
  Orchestration Atlas, with signals and maintenance risk.
- [RES-0031 — Verification first: define Done before executing](RES-0031-definition-of-done-evidence-assurance.md) —
  active — Definition-of-Done assurance and evidence-oriented autonomous verification without weakening System
  acceptance.
- [RES-0032 — Intent, Artifacts and Status: should System still manage Items in
  Markdown?](RES-0032-intent-artifact-status-ownership-alternatives.md) — active — Structured Intent, Item, Work and
  Artifact views beyond PLAN.md and STATUS.md.
- [RES-0033 — Intent to evidence: the long-term System product vision](RES-0033-intent-to-evidence-graph-vision.md) —
  active — Explore an Intent-led, graph-coordinated, evidence-gated System across projects, with milestone-level human
  oversight.
- [RES-0034 — Verification audit: what a pass proves today](RES-0034-verification-production-readiness-audit.md) —
  active — What a pass proves in System today - the enforced guarantees with the tests that pin them, seven probes that
  show where a pass says less than it seems, the 25 recorded Escaped defects by missing oracle, and upstream mechanisms
  at pinned commits.
- [RES-0035 — Verification evaluation: Software Development and Scientific
  Research](RES-0035-verification-evaluation-protocol.md) — active — Evaluation protocol for verification in Software
  Development and Scientific Research - the observed baseline from the Host's records, labelled seeds, fixtures,
  measures, and a first step with acceptance and rejection criteria.
<!-- docs:end index:research -->
