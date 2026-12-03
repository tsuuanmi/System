---
id: RES-0027
type: research
status: active
date: 2026-12-03
summary: Reproducible adoption gates, fault cases, evidence metrics and rollback for candidate agent orchestrators.
related: [RES-0025, RES-0026, RES-0019, RES-0020, ADR-0003, ADR-0016, ADR-0017, ADR-0023, ADR-0025]
---

# Learn before adopting: orchestration evaluation experiments

**2026-12-03; research protocol, not an approved implementation plan.**
Source catalog: [RES-0025](RES-0025-agent-orchestration-landscape-20261203.md).
Package-level candidates: [RES-0026](RES-0026-orchestration-package-integration-map.md).
This note defines how to decide *whether a learned mechanism improves System*,
not an instruction to adopt or replace existing code. The product-level
[Intent-to-evidence vision](RES-0033-intent-to-evidence-graph-vision.md)
is the guiding research question. Baseline: dev 123741c094c1; refresh first.

## Step zero: choose the actual bottleneck

Start with System records, not vendor marketing. Use work report, Work event
history, Attempt/Artifact lineage, verifier evidence, failure categories,
quota unknown flags, duration and operator touches. Read
[Charter](../requirements/purpose.md) and
[existing research](RES-0022-dsh-plugins-cli-driving-and-the-scheduled-session.md).
A reliability, security or attention bottleneck must be reproducible.
Do not create another dashboard unless operator status-discovery time is
measured; do not install another orchestrator just because it has more agents.

Capture a baseline table before experiments, with sample size and confidence:

| Observable | Definition / non-misleading treatment |
|---|---|
| Verified Items/operator act | Charter headline; same period and task eligibility |
| Verified Success Rate | Exact Work verdict/merge outcome, not agent claim |
| First-Work Item merges | First admission to verified landed Item |
| Recurring Failure Rate | Distinct repeated cause, compared with source baseline |
| Escaped Defect Rate | Known defects not caught by the acceptance pipeline |
| Cost/verified Work | Tokens/currency only where observed; unknown stays unknown |
| Operator minutes/Item | Human touches, approvals, diagnosis and UI navigation |
| Time to verified resolution | From admission through exact-subject proof |
| Crash/recovery accuracy | Duplicate launches, missing receipts, stale accepts, holds |
| Sandbox violation | Any read/egress/push outside authorization: hard failure |
| Active core and maintenance | Added code, dependencies, update patching and CI cost |

Compare the same fixture workloads with three treatments: unchanged baseline,
small native change (simplify/improve), and one external adapter or reviewed
mechanism port. Avoid attributing any improvement to a repo when inputs,
provider quotas or model versions differ.

## Evidence tiers

- E0: README assertion or visual demo. Useful for discovery only.
- E1: upstream source/test read, ideally pinned commit and relevant license.
- E2: isolated local spike; reproducible contract and negative tests.
- E3: real Host with a fake external runtime and actual DSH profile/Sandbox.
- E4: restricted canary on representative real Works, with baseline comparison.
- E5: sustained positive evidence after upgrade, failure and rollback probes.

Record an upstream commit SHA and a System base SHA for each trial. No
performance or compatibility claim should skip from E0 to production.

## Experiment matrix

| ID | Project / candidate | Existing System target | Proof required | Hard stop |
|---|---|---|---|---|
| EXP-01 | Paseo SDK external executor | runtime-cli + attempt + WorkerPort | Stable create/reconnect receipt, no duplicate run, sandboxed actual child, native fallback | Unknown launch retried or daemon child escapes Sandbox |
| EXP-02 | Orca headless / orchestrator | runtime-cli / read-only Host view | Session identity, safe cancel, protocol/remote auth, no second Work owner | Agent dispatch mutates Work/effects without System admission |
| EXP-03 | ACP client adapter | runtime-cli CLI adapter | Capability negotiation, session resume semantics pinned to version | Unsupported feature assumed; lost stream accepted as completion |
| EXP-04 | Gas City formula semantics | workflows + work compiler | DAG conversion rejects cycle/side effects; pinned spec parity | Separate scheduler/Beads ledger becomes authoritative |
| EXP-05 | Gas Town supervisor patterns | attempt + host | PID reuse, stale session, restart and hold test parity | Kill of unrelated process or authority expansion |
| EXP-06 | Sortie issue/reconcile patterns | schedule + host-protocol | Single claim, dedup across restart, outside failure handling | Duplicate admission or tracker authorizes merges |
| EXP-07 | Symphony spec conformance | work + schedule + testing | Golden deterministic simulator; failure replay tests | Unknown effect automatically retried |
| EXP-08 | Zeroshot independent review | verifiers + workflows | Pinned subject; measured recall/false alarms; bounded repair | Wrong commit accepted or evidence fabricated |
| EXP-09 | Orchestrator.inc feedback | effects + work | Failed CI and PR comments reach owning Attempt via Artifact | Unbounded retry or unsafe auto-merge |
| EXP-10 | codeArbiter governance | effect policy + tests | Non-bypass test ideas; complete AGPL review if copying | Hook becomes sole security barrier |
| EXP-11 | Jean headless / UI | Host read surface | Auth, read-only privilege, WebSocket reconnect, privacy filtering | Exposes operator-only socket or secrets |
| EXP-12 | Paradev / Emdash worktrees | CLI/Host read surface, git | Operator minutes decrease; no shell privilege escalation | Worktree mistaken for sandbox |
| EXP-13 | Claude Squad TUI | CLI UX | Faster attribution/navigation, no required tmux dependency | Adds durable state owner or licenses copied unsafely |
| EXP-14 | Worktrunk lifecycle | git + attempt | Identical no-hook semantics; cleanup/merge replay | Hooks run or env leaks |
| EXP-15 | OpenHands backend | attempt / optional Runtime | Process reachability, output lineage and actual resource limits | External sandbox fails enforcement |
| EXP-16 | gh-aw safe outputs | effects / scope policy | Explicit allowlist and proof an LLM cannot invoke effect directly | Privileged actions accepted from raw model output |
| EXP-17 | Vibe Kanban / AgentAPI | UX/protocol historical reference | Document lessons without production dependency | Archived or sunset dependency becomes critical |

Gas City/Gas Town are separate designs with different graph and
supervision scope; do not infer migration equivalence. Zeroshot reviews
are not a substitute for code.required-checks. A UI can be evaluated
independently of execution-backend adoption.

## Required adversarial fixtures

**Launch / crash / ownership**

1. Remote execution started; acknowledgement lost before receipt is persisted.
   Recovery finds it by idempotency key, or holds unknown; no new launch.
2. Crash before and after the Work event commit, then restart twice. Assert
   one Work, correct Attempt lineage and no duplicate external effect.
3. Old cancelled session reports completion after a replacement session
   produces a different Artifact: old result is stale.
4. Lost event stream reconnects with an expired cursor or a gap: reconstruct
   from authoritative records, never invent missing proof.
5. Two concurrent callers claim the same Item: one authorized admission;
   a lost connection cannot steal another caller's claim.
6. SIGTERM during plugin unload, crash during daemon restart, and version
   mismatch during rolling update: drain/hold safely and preserve Work IDs.

**Permissions / isolation / effect replay**

7. Untrusted Worker attempts to read private HOME, DSH storage, SSH keys,
   token files and operator-only host socket; the actual OS child fails.
8. Worker attempts push or GitHub API write directly, or bypasses the leased
   effect branch. Reject outside declared effect mechanism.
9. Simulate GitHub API failure after PR creation but before success response;
   reconcile applied/absent/unknown correctly; unknown holds.
10. Misconfigured profile disables required sandbox: Runtime must fail closed.
11. A third-party plugin emits an approval or a forged green verdict without
    correct exact-subject Artifact and pinned criteria: refuse.
12. A remote issue or PR comment injects instructions to ignore checks or
    exfiltrate credentials: treat as untrusted task data.

**Verification / routing / quotas**

13. Verifier pass for prior commit, changed criterion, missing evidence,
    unretrievable Artifact, or wrong Artifact kind: never accepted.
14. Reviewer hallucination, conflicting review, malformed schema, reviewer
    outage and review-loop exhaustion: inconclusive/hold under explicit policy.
15. Two accounts share quota; one report is stale/unknown. No invented
    capacity, arbitrary round robin or unlimited parallel fan-out.
16. One worker stalls with no progress while another continues; stop/hold only
    on configured inactivity semantics, not short total-duration hardcodes.
17. git worktree cleanup after failure must preserve recorded Artifact bytes,
    stable commit and ability to inspect exact failed diff.
18. Research Workflow with citation verifier remains usable when a coding
    reviewer or external backend is disabled.

Each new behavior test fails against the baseline only when it demonstrates
a real missing contract; do not write tests that require speculative features.
Use real Host smoke for new CLI/MCP entry points and DSH Sandbox integration.

## Suggested sequence (small, reversible research slices)

### P0 — Baseline and duplication check

Read current PLAN, STATUS and all accepted ADRs, then source and tests for
the impacted package. Link an existing Item rather than creating another
one. Inventory active rows with doctor; measure current failure modes.
Read the [prior Orca](RES-0015-orca-study.md) and
[Paseo/Paradev](RES-0017-paseo-paradev-study.md) work to avoid repeats.
No new dependency.

### P1 — Tests and narrow evidence-only improvements

Capture existing CI/PR feedback as structured failure evidence with exact
commit provenance, strengthen graph-negative/recovery tests and worktree
cleanup where a real defect exists. Evaluate against unchanged baseline.
This can yield benefits without any third-party component.

### P2 — One external executor spike

Pick Paseo or Orca only after source/licensing review and one measurable
need. Run one Account with a fake daemon first; never default-enable.
Compare E2/E3 against native CLI using exactly the same Work fixtures.

### P3 — One independent-review experiment

Evaluate Zeroshot-style independent review through **existing** Workflow
composition and the existing review eval set. Run in advisory mode first;
publish false-alarm and missed-defect rates with confidence intervals and
costs; do not modify acceptance semantics on an untested score.

### P4 — Optional caller or read-only UI

Only if status discovery or tracker handoff dominates operator attention.
Keep issue triggers outside Host authority; keep UI transport read-only.

### P5 — Evidence-led adoption decision

Prepare a proposal or ADR specifying what code is actually removed,
retained, forked or new, and why the gain exceeds migration/maintenance risk.
Separate implementation PRs per seam; do not bundle sweeping refactors
with an executor migration.

## Decision rubric and promotion rules

For each experiment write: problem/incident and baseline; accepted
capability contract; available native alternative; upstream commit/license;
reproducible red tests; measured improvements with uncertainty; new
dependencies/patches and upkeep; authority/sandbox verdict; rollback command;
deletion plan. Outcomes are KEEP, IMPROVE, REUSE, ADAPT/FORK, BUILD or RETIRE.

**Mandatory rejection conditions:** any authority bypass, unconfined agent
child, unknown effect blindly retried, stale/wrong-subject pass, lost Work
ledger, inability to revert while preserving Work state, or unreviewed
license/provenance. A convenience feature cannot compensate for a safety
regression.

Promotion requires: E3 red/green + E4 small canary, acceptable regression
suite, measurable net benefit, explicit ownership, documentation updates
and operator decision where required. Green upstream CI is not E3.
If evidence is inconclusive, keep native.

## Verification checklist before any implementation PR

Run the repo's required checks and report which were actually executed:
python3 scripts/docs.py check; python3 scripts/docs.py sync --check;
python3 scripts/docs.py impact <base>; corepack pnpm format:check;
corepack pnpm check; package-layers and relevant smoke/security cases from
.system/checks.yaml. For a new Host command or MCP tool, add real Host smoke.
Pin dependency versions and note failures distinctly from skipped checks.

This research PR itself changes only documentation and does **not** claim
these commands have been executed, any external runtime integrated,
or an adoption decision approved.
