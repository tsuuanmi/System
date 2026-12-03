---
id: RES-0026
type: research
status: active
date: 2026-12-03
summary: Evaluate orchestration lessons against current System packages without assuming replacement.
related: [RES-0025, RES-0027, RES-0021, RES-0022, ADR-0001, ADR-0003, ADR-0016, ADR-0017, ADR-0018, ADR-0023, ADR-0025]
---

# System integration and learning opportunities (not a replacement plan)

**Research hypothesis, not an accepted architecture or implementation backlog.**
The operator's direction is to **learn, not replace**: examine concrete
mechanisms, verify gaps and prefer native improvements. Any future
replacement is a separate decision, never the presumed research outcome.
The goal is [Intent-led, graph-coordinated, evidence-gated System](RES-0033-intent-to-evidence-graph-vision.md).
See [full repository catalog](RES-0025-agent-orchestration-landscape-20261203.md)
and [evaluation plan](RES-0027-orchestration-adoption-experiments.md).

Baseline: dev at 123741c094c1 on 2026-12-03. The prior research on Orca,
Paradev and Paseo predates package splits and must not be read as current
implementation truth. Source, tests, PLAN, STATUS and accepted ADRs prevail.

## Boundary to preserve

System owns Task/Work/Attempt/Artifact identity, the pinned Workflow and
Verifier criteria, admission, effect-intent reconciliation, exact-subject
evidence, operator approval and one authoritative Host. External runners own
process/session details, not acceptance. A worktree is not a security boundary;
an external daemon is not automatically confined by the calling Sandbox.
The Host does not choose Items (ADR-0012).

Do not create a second ledger, scheduler, registry, plugin manager, approval
API or automatic merge pathway. A new Cordis row must follow
[ADR-0017](../decisions/ADR-0017-plugin-boundaries-follow-dsh-seams.md) and
[ADR-0025](../decisions/ADR-0025-packages-sit-in-layers.md): typed contract,
Config, declared inject, downward-only dependencies, profile-controlled
enablement and tested disable/drain/recovery.

## Package inventory and decisions to investigate

| Current package | Existing capability | Reuse / improvement candidate | Initial decision |
|---|---|---|---|
| [artifacts](../../packages/artifacts/README.md) L0 | DSH content-addressed immutable Artifact IDs | Gas City/Beads persistence lessons; export only, not second ledger | KEEP |
| [git](../../packages/git/README.md) L0 | Git worktrees, minimal env, no hooks | Worktrunk cleanup, conflict diagnostics, lifecycle tests | IMPROVE only after a failure |
| [workflows](../../packages/workflows/README.md) L0 | Pinned YAML Workflow files | Gas City formula / Symphony WORKFLOW.md restricted translation | OPTIONAL IMPORT, not second engine |
| [work](../../packages/work/README.md) L1 | WorkController, DAG, registry, recovery and hold | Gas City graph checks; Sortie/Symphony replay; Gas Town watchdog | IMPROVE, never outsource Work truth |
| [host-protocol](../../packages/host-protocol/README.md) L2 | JSON-RPC Host client, command IDs and watch | Paseo reconnect, Jean live/read-only observation | OPTIONAL READ ADAPTER |
| [attempt](../../packages/attempt/README.md) L2 | Shared runAttempt, workspace, Sandbox and process identity | OpenHands sandbox assumptions (to be read in its SDK repository, not verified here), Paseo receipt, Orca process supervision | KEEP, harden outside process boundaries |
| [runtime-cli](../../packages/runtime-cli/README.md) L3 | WorkerPort, CLI Accounts and quotas | Paseo session SDK, Orca headless, ACP negotiated protocol | OPTIONAL EXTERNAL BACKEND |
| [runtime-web](../../packages/runtime-web/README.md) L3 | Off-by-default browser Worker | Jean/Paseo session UX | KEEP; separate browser trust |
| [verifiers](../../packages/verifiers/README.md) L3 | Exact subject, pinned criteria, required checks, citation checks | Zeroshot independent reviewer; codeArbiter policy tests | OPTIONAL ADVISORY VERIFIER |
| [effects](../../packages/effects/README.md) L3 | git.publish, idempotent intent/reconcile, leased push | Orchestrator.inc CI/review loop, gh-aw safe outputs | IMPROVE feedback evidence, not merge authority |
| [doctor](../../packages/doctor/README.md) L3 | Active row and storage diagnostics | Gas Town liveness, Jean daemon health | IMPROVE observable health |
| [install](../../packages/install/README.md) L3 | Releases, update and preflight | Jean deployment/rollback study | KEEP |
| [bootstrap](../../packages/bootstrap/README.md) L3 | Read-only project adoption plan | Sortie issue workflow import | NO CHANGE until measured |
| [host](../../packages/host/README.md) L4 | Single long-lived process | Gas Town supervisor failure cases | IMPROVE diagnostic coverage |
| [schedule](../../packages/schedule/README.md) L4 | Deterministic caller and Item carry | Sortie eligible issue, Symphony reconciler, Gas City orders | IMPROVE; issue trigger must be caller |
| [mcp](../../packages/mcp/README.md) L4 | Stdio MCP frontend of Host | Paradev/Orca interaction examples | KEEP, expose least privilege only |
| [cli](../../packages/cli/README.md) L5 | Thin Host CLI | Claude Squad navigation, Jean/Paradev views | OPTIONAL UX |
| [bundle](../../packages/bundle/README.md) L6 | DSH bundle and optional plugin rows | Paseo plugin composition | OPTIONAL ROW only with evidence |
| [testing](../../packages/testing/README.md) L6 | Stubs and real Host smoke | Symphony conformance, Zeroshot graph negatives | IMPROVE regression suite |

Layer ownership is not negotiable through a research document. Before
implementation, inspect the latest source, source-local READMEs, contract
exports, row configuration, dependency test and outstanding STATUS Items.

## Candidate A — Reuse a session backend for one Worker

**Motivation:** native CLI upkeep or session recovery must prove costly first.

Primary references:
[Paseo](https://github.com/getpaseo/paseo),
[Orca](https://github.com/stablyai/orca),
[ACP](https://github.com/agentclientprotocol/agent-client-protocol).

System WorkController selects a WorkerPort from the existing Capabilities
registry. The shared Attempt lifecycle owns workspace, cancellation, log,
redaction and captured Artifacts. An external turn may create an opaque
session reference and stream progress. External session IDs never become
System Work IDs and remote completion is never an accepted verdict.

**Smallest research adapter contract:** submit(operationId, pinned prompt
Artifact ID, workspace ID, account ref) -> launch receipt; inspect(session ID)
-> running/finished/missing/unknown; cancel(session ID, expected process
identity) -> stopped/unknown. This is a conceptual interface, not an approved
new abstraction; prefer an adapter inside the existing WorkerPort/Turn if it
is sufficient.

**Critical failing cases:** launch succeeds but acknowledgement lost;
Host restarts during session; duplicate retry; old session returns after new
attempt; cancellation races process exit; provider quota unreadable; daemon
upgrade incompatibility; daemon child bypasses Sandbox and reads operator
home; plugin disabled with live work. Unknown must hold rather than retry.

**Scope:** one optional Account only, direct CLI fallback, offline fake
daemon, no new required bundle row. Only add an optional runtime plugin if
tests prove an interface and a measured bottleneck. Pin runtime and dependency
licenses; no credential sharing between Workers and effect provider.

## Candidate B — Import limited declarative graphs

Primary references:
[Gas City](https://github.com/gastownhall/gascity),
[Symphony](https://github.com/openai/symphony).

Before building, identify a real Workflow that existing System YAML and
Sub-workflows cannot represent. If justified, implement a **read-only**
translator to a candidate System Workflow: external nodes become steps,
dependencies become an acyclic DAG, worker tags become capabilities, review
steps become separately configured verifier capabilities, retry edges become
bounded retry policies. Unsupported loops, approval nodes, side effects and
unknown capability types are explicit errors; no silent loss of semantics.

A translated file is reviewed and pinned through normal Work admission.
Never run a separate Gas City formula supervisor inside the Host. Evaluate
round-trip interpretation of dependency edges and rejection of cycles.

## Candidate C — Optional review and correction feedback

Primary references:
[Zeroshot](https://github.com/the-open-engine/zeroshot),
[Orchestrator.inc](https://github.com/OrchestratorInc/agent-orchestrator),
[codeArbiter](https://github.com/arbiterForge/codeArbiter).

Existing verifier contract checks the exact Artifact ID against admission
pinned criteria/version and requires evidence; it already detects stale
verdicts, missing evidence and wrong subject. Thus:

1. Prefer an independent **advisory Worker step** that produces a review
   report Artifact, not an automatic universal gate.
2. Trial an optional review VerifierPort only if there is a meaningful
   verified decision criterion with explicit version, subject and reproducible
   evidence. Malformed, conflicting or unsupported review must be
   inconclusive/error, never automatic pass.
3. Route failed CI, review comments and merge conflicts back into the
   originating Work via a structured feedback Artifact and bounded Attempt.
   Keep effect reconciliation and approved merge boundaries unchanged.

Use existing
[model review replay](RES-0019-model-review-replay.md) and
[review evaluation set](RES-0020-review-eval-set.md). Report escaped-defect
recall, false positive alarms, cost per verified Work, review latency, and
whether the reviewer changes acceptance of the wrong commit. No change is
authorized by positive feedback alone.

## Candidate D — Read-only remote operator interface

Primary references:
[Jean](https://github.com/coollabsio/jean),
[Paseo](https://github.com/getpaseo/paseo),
[Paradev](https://github.com/ParadevAI/Paradev),
[Emdash](https://github.com/generalaction/emdash).

First prototype an unprivileged sidecar that displays Work/Attempt IDs,
progress, worker health and quota validity, verifier status, hold reasons and
PR/evidence links. All data comes from narrowly authorized Host reads,
not direct SQLite reads or a copied state store.

No caller may reach the operator-only socket, private Artifacts, credentials,
approval, or publish methods. Tests cover authentication, classification
redaction, reconnect with event gaps, host offline, hostile WebSocket origins
and protocol skew. If an upstream UI demands privileged write access,
prefer a small System-owned read-only UI over an unbounded proxy.

Before any UI work, measure whether operator attention time is actually
dominated by status discovery. A separate web/desktop IDE is not the
product's competitive requirement.

## Candidate E — Issue / external trigger plugin

Primary references:
[Sortie](https://github.com/sortie-ai/sortie),
[Symphony](https://github.com/openai/symphony).

Use an optional **caller adapter** attached to schedule/Host client, not a
second Host scheduler: issue -> normalized event + deterministic dedup key ->
candidate Item/Task -> explicit policy/caller decision -> System admission ->
Work/Artifact/Verifier/effect evidence -> optional separately authorized
writeback. Source issue descriptions and comments are untrusted inputs.

Do not give tracker webhooks unilateral authority to create approvals,
publish PRs, overwrite the operator's STATUS, or decide acceptance criteria.
Tracker writeback is an external effect with idempotent intent and
read-only reconcile, not an ad hoc HTTP request in a Worker.

## Candidate F — Improve existing primitives instead of adding packages

This is the default control arm for every experiment:

- Gas Town: test PID+start-time supervision, stalled process identity and
  provenance before kill; System attempt/process already has this identity.
- Sortie: run deterministic restart/claim/retry/one-at-a-time tests against
  System schedule; do not transplant its SQLite.
- Worktrunk: test cleanup and conflict scenarios through System git
  with hooks disabled and minimal environment.
- Gas City: test dependency readiness and unsupported graph topologies
  against System workflow parser.
- gh-aw: study least-authority outputs through System effect intent/gates.
- OpenHands: test real sandbox enforcement, not a self-reported isolation
  setting.
- Claude Squad: use its TUI workflow as a UX benchmark rather than
  requiring tmux.
- Vibe Kanban/AgentAPI: study archived/sunset interfaces only; avoid new
  runtime dependencies.

## New DSH plugin acceptance checklist

Any optional plugin must have: one purpose/owner; explicit Cordis Config and
inject; no plugin-to-plugin implementation imports; allowed layer direction;
schema-validated Account config; WorkerPort registration through the existing
registry; safe unavailable/restart states; no direct storage or approval
socket access; sandbox enforcement on the *actual* child; structured logs
redacted into Artifacts; quota validity not invented; full drain/unload
behavior; real-Host smoke; no mainline runtime change when disabled.

The plugin must be switched on **only** after the
[adoption experiments](RES-0027-orchestration-adoption-experiments.md).
A partial plan or nice README does not promote research into accepted code.

## Local implementation review handoff

1. Re-read current PLAN/STATUS/ADRs and current package code/tests.
2. Select *one* observed bottleneck; record its baseline and affected Work IDs.
3. Compare keep/simplify, patch native, use upstream tool via adapter, adapt
   source with attribution/license check, and build focused plugin.
4. Specify the contract and counterexamples **before** code; add a failing test.
5. Prototype a vertical slice, keep direct CLI and existing effect semantics.
6. Run real Host smoke, security tests, docs check, package layers, build and
   benchmark; record cost, regression and maintenance delta.
7. Request operator authorization/ADR if changing authority, security,
   verifier acceptance or deployment. Then canary, rollback and retire only
   after migration; no speculative STATUS Items in a docs research PR.
