---
id: RES-0025
type: research
status: active
date: 2026-12-03
summary: Dated inventory of agent orchestration projects and reusable mechanisms.
related: [RES-0015, RES-0016, RES-0017, RES-0021, RES-0022, ADR-0017, ADR-0018, ADR-0025]
---

# Agent orchestration landscape: repositories and reusable mechanisms

**Snapshot: 2026-12-03. Research, not accepted architecture, a benchmark, or an implementation claim.**
This inventory expands the earlier [Orca studies](RES-0015-orca-study.md),
[Paseo/Paradev study](RES-0017-paseo-paradev-study.md), and
[DSH/runtime study](RES-0022-dsh-plugins-cli-driving-and-the-scheduled-session.md).
It is specifically about **learning mechanisms and testing ideas against System**, not
endorsing replacement of existing packages. The long-term goal is described in
[Intent-to-evidence vision](RES-0033-intent-to-evidence-graph-vision.md).
Companion notes: [package map](RES-0026-orchestration-package-integration-map.md)
and [evaluation protocol](RES-0027-orchestration-adoption-experiments.md).

## Evidence discipline

- "Upstream documents" below means the project's public README or linked design.
  These are maintainer descriptions, **not** our reproduced tests or performance results.
- "Candidate" is a hypothesis, never a statement that two APIs already interoperate.
  A Git worktree isolates files, **not** OS credentials, network, child processes, or authority.
- GitHub metadata (active/archived and license identifier) was inspected on 2026-12-03;
  it can change. Check source license, dependencies, transitive licenses and release pin
  before distributing or incorporating code. An unknown license blocks copying.
- The baseline for System is the **dev** branch at 123741c094c1, not the historical
  pre-split app/agents packages. Validate against a newer commit before coding.
- This inventory is not a star-count ranking. No controlled workload, crash, quota,
  permission or security comparison has been run. "No evidence found" is not "absent".
- System's product boundary is the [Charter](../requirements/purpose.md):
  Work/Attempt/Artifact identity, operator authority and exact-subject Verifier acceptance
  must never be delegated to an external agent's completion message.

## A. Work orchestration, scheduling and durable state

### Gas City — graph/formula orchestration

- GitHub: https://github.com/gastownhall/gascity (MIT).
- Primary evidence: [README](https://github.com/gastownhall/gascity),
  [How Gas City Works](https://github.com/gastownhall/gascity/blob/main/docs/getting-started/how-gas-city-works.md).
- Documented mechanism: formula-driven work DAG; ready-node fan-out, dependencies,
  retries, versioned task state (Beads/Dolt), order triggers, fleet
  supervisor and dashboard. Roles are supplied by packs rather than hardcoded.
  The README's "review gates" are an agent step of a formula, not a primitive
  in the code (gascity `8d7d6ac6b756`); the controller-owned check is `[steps.check]`.
- Learn: represent worker-local parallelism and review as declarative graph nodes,
  use explicit readiness dependencies, and separate orchestration primitives from roles.
- System candidate: **study/port the formula validation and readiness rules** into
  existing [workflow compilation](../../packages/work/README.md), only for gaps
  actually observed. A read-only formula import tool could convert a restricted
  graph into a System Workflow after an admission review.
- Do **not** replace the Work ledger with Beads/Dolt or start a second scheduler;
  complexity and dependency footprint are meaningful costs. A Gas City pass cannot
  become a System Verifier verdict without exact Artifact-ID evidence.

### Gas Town — supervised roles and persistent work

- GitHub: https://github.com/gastownhall/gastown (MIT).
- Evidence: [README](https://github.com/gastownhall/gastown), architecture and scheduler
  descriptions linked there.
- Mechanisms: Mayor, Crew/Polecats, persistent Beads/hooks, Convoys, Witness/Deacon
  patrol, Refinery/merge, escalation and capacity governor.
- Learn: typed worker-role lifecycle, watchdog observation, handoff and escalation
  evidence, queue capacity under provider limits.
- Candidate: extract **failure taxonomy and supervisor test scenarios**, compare to
  [Work recovery](../../docs/architecture/host.md) and quota-aware routing.
- Reject: creating a second Mayor/Deacon/Refinery control plane or trusting a worker's
  own queue state to settle a System Work. Gas City is the more modular orchestration
  reference; Gas Town is useful for operational failure patterns.

### Sortie — persistent issue-to-agent execution

- GitHub: https://github.com/sortie-ai/sortie (Apache-2.0).
- Evidence: [README](https://github.com/sortie-ai/sortie), linked product docs.
- Mechanisms: tracker polling, repository WORKFLOW.md, workspaces, bounded worker
  concurrency, retry, CI/review feedback, SQLite persistence, pluggable trackers
  and coding-agent adapters. README explicitly identifies Symphony as prior art.
- Learn: reconciliation after restart, tracker handoff state, observable retries,
  issue eligibility, at-most-one active dispatch for a claim.
- Candidate: **use as a reference implementation of a deterministic caller** for
  [schedule](../../packages/schedule/README.md) and Host client; spike a read-only
  adapter from issue events to proposed Items (not automatic admission).
- Reject: installing Sortie as another source of Work truth or importing its
  tracker statuses as System verdicts. Compare native scheduled-session fixes first.

### OpenAI Symphony — spec-first tracker runner

- GitHub: https://github.com/openai/symphony (Apache-2.0).
- Evidence: [README](https://github.com/openai/symphony),
  [SPEC.md](https://github.com/openai/symphony/blob/main/SPEC.md).
- Mechanisms: implementation-neutral orchestrator specification, issue-tracker
  reconciliation, deterministic workspace creation, bounded concurrency,
  retry/backoff, repository WORKFLOW.md, explicit operation/recovery invariants.
- Learn: write executable, adversarial conformance cases **before** selecting a
  backend; separate tracker observation from actual work ownership.
- Candidate: **reuse spec/test ideas**, not the reference app, to tighten Host
  recovery and a proposed external-execution adapter.
- Important: engineering preview, trusted-environment warning, and deliberately
  different non-goals. A Symphony issue is not a System Work or verifier.

### Orchestrator.inc — task through PR/CI feedback

- GitHub: https://github.com/OrchestratorInc/agent-orchestrator (Apache-2.0).
- Evidence: [README](https://github.com/OrchestratorInc/agent-orchestrator).
- Mechanisms: parent orchestrator dispatching per-task agents into worktrees,
  PR creation, CI/review feedback routed back to the owning agent.
- Learn: preserve owner identity through failed CI, review comments and repair,
  so an error becomes an attributed follow-up rather than a new anonymous run.
- Candidate: **augment failure evidence and delivery feedback** in
  [effects](../../packages/effects/README.md) + [work](../../packages/work/README.md),
  surfaced as Artifact references to a fresh Attempt or a permitted retry.
- Reject: auto-merging from agent self-report or unbounded correction loops.

### Zeroshot — independent verification graph

- GitHub: https://github.com/the-open-engine/zeroshot (MIT).
- Evidence: [README](https://github.com/the-open-engine/zeroshot),
  [graph reference](https://github.com/the-open-engine/zeroshot/blob/main/docs/reference/cluster/graph.md),
  [execution](https://github.com/the-open-engine/zeroshot/blob/main/docs/concepts/execution.md).
- Mechanisms: JSON graphs, independent reviewer nodes, fixed verdict routing,
  bounded repairs, validation of unreachable branches/loops and local SQLite run
  record. The writer need not also be the accepting reviewer.
- Learn: independent context, bounded repair, topology validation, negative
  tests where review is bypassed, and explicit failure routes.
- Candidate: **optional advisory reviewer** / Workflow step in
  [verifiers](../../packages/verifiers/README.md), enabled by pinned workflow
  criteria. Treat model feedback as a stored Artifact, not a universal pass.
- Reject: replacing deterministic required checks or letting a reviewer approve
  a different Artifact/commit than the one verified.

### codeArbiter — repository-owned governance gates

- GitHub: https://github.com/arbiterForge/codeArbiter (AGPL-3.0).
- Evidence: [README](https://github.com/arbiterForge/codeArbiter).
- Mechanisms: shared governance core with Claude/Codex/Pi host plugins,
  repository-owned decision/audit state, route-specific TDD/commit gates,
  confirmation holds, opt-in previews and evidence-based promotion.
- Learn: small gates per task kind, explicit stop reasons, generated host parity,
  non-silent overrides, adversarial tests of hook enforcement.
- Candidate: **borrow test ideas and policy vocabulary**, compare with
  [System effect authorization](../../packages/effects/README.md).
- Reject: copying AGPL source casually or making agent hooks the only
  enforcement boundary. A host-local hook cannot replace System's policy gate.

## B. Workspace, runtime, human observation, remote sessions

### Orca — agent workspace and supervised orchestration

- GitHub: https://github.com/stablyai/orca (MIT).
- Evidence: [README](https://github.com/stablyai/orca),
  [orchestration CLI](https://github.com/stablyai/orca/blob/main/docs/site/content/docs/cli/orchestration.mdx).
- Mechanisms: agent/terminal workspace, remote server, bots, worktrees, diff
  feedback, Run/Task/Dispatch and decision gates; orchestration documentation
  labels some commands experimental and requires an active Orca runtime.
- Learn: launch receipts, ownership and attention UI, remote session recovery,
  CI/review-to-worker routing.
- Candidate: **external execution or read-only operator surface** behind the
  existing WorkerPort; defer a new DSH row until daemon isolation is proven.
- Reject: reusing Orca Runs as System Work IDs or exposing privileged Orca CLI
  actions to a sandboxed Worker. See [RES-0015](RES-0015-orca-study.md).

### Paseo — daemon/SDK and multi-device client

- GitHub: https://github.com/getpaseo/paseo (GitHub license metadata:
  NOASSERTION at this snapshot; **inspect source license before code reuse**).
- Evidence: [README](https://github.com/getpaseo/paseo),
  [SDK](https://github.com/getpaseo/paseo/blob/main/public-docs/sdk/index.md),
  [orchestration](https://github.com/getpaseo/paseo/blob/main/public-docs/orchestration.md).
- Mechanisms: headless daemon, TypeScript client SDK, provider sessions,
  agent-to-agent prompts, local/remote clients and optional plugin extensions.
- Learn: client/daemon separation, async create + wait/reconnect semantics,
  remote observation, provider-agnostic session APIs.
- Candidate: **first narrow external-backend spike** mapping one Paseo
  session to one System Attempt with durable launch receipt and native fallback.
- Reject: treating a timed-out wait as cancellation or trusting daemon
  permissions/isolation without a child-process proof. See [RES-0017](RES-0017-paseo-paradev-study.md).

### Paradev (formerly Superset) — parallel worktree UX

- GitHub: https://github.com/ParadevAI/Paradev (MIT).
- Evidence: [README](https://github.com/ParadevAI/Paradev); CLI/MCP and remote
  workflows linked there.
- Mechanisms: per-task worktree/terminal, CLI and MCP app control, diff/PR
  review, local/remote/mobile interfaces. **Superset is its previous name**,
  not an independent tool in this catalog.
- Learn: worktree attention, review UX, explicit session handoff.
- Candidate: external *viewer* or restricted UI integration; no need to replace
  [git](../../packages/git/README.md) for visual worktree management alone.
- Reject: confusing filesystem isolation with sandbox security.

### Emdash Classic — local/SSH worktree IDE

- GitHub: https://github.com/generalaction/emdash (Apache-2.0).
- Evidence: [README](https://github.com/generalaction/emdash).
- Mechanisms: agent CLI discovery, local/SSH worktrees, SQLite app state,
  diff/PR/CI UI, provider-specific lifecycle hooks and issue integrations.
- Learn: remote-process status and review affordances; hooks as observations.
- Candidate: separate, unprivileged operator UI; evaluate only if native
  CLI/MCP operator minutes are a bottleneck.
- Reject: lifting its local SQLite into System state or treating hooks as a gate.

### Jean — Linux headless server and web client

- GitHub: https://github.com/coollabsio/jean (Apache-2.0).
- Evidence: [README](https://github.com/coollabsio/jean),
  [headless architecture](https://github.com/coollabsio/jean/blob/main/docs/headless-server.md).
- Mechanisms: Rust/Axum jean-server without desktop/WebView, common backend,
  HTTP/WebSocket, remote projects, token auth, optional browser-agent control.
- Learn: headless Linux deployment, shared desktop/server state boundary,
  authentication, reconnect and operator UI on a private mesh.
- Candidate: **read-only sidecar or UX benchmark**, never a second System Host.
- Reject: mounting Jean's browser/session daemon within the trusted Host;
  secure network bind/token and process confinement need independent audit.

### Claude Squad — terminal fleet with tmux

- GitHub: https://github.com/smtg-ai/claude-squad (AGPL-3.0).
- Evidence: [README](https://github.com/smtg-ai/claude-squad).
- Mechanisms: tmux agent sessions, worktree isolation, pause/resume, diff preview.
- Learn: efficient human navigation and session status for a small fleet.
- Candidate: TUI usability reference only; do not add tmux as a mandatory
  runtime dependency. Check AGPL obligations before copying.

### Worktrunk — git lifecycle primitive

- GitHub: https://github.com/max-sixty/worktrunk (Apache-2.0).
- Evidence: [README](https://github.com/max-sixty/worktrunk),
  [hooks](https://github.com/max-sixty/worktrunk/blob/main/skills/worktrunk/reference/hook.md).
- Mechanisms: worktree create/switch/merge/remove, hooks, activity markers.
- Learn: lifecycle cleanup, transactional merge checks and reproducible hooks.
- Candidate: **benchmark as an optional local worktree utility**, only behind
  [git](../../packages/git/README.md), never permit hook execution to bypass
  the no-hooks/minimal-environment guarantee.

### OpenHands — agent backend and execution infrastructure

- GitHub: https://github.com/OpenHands/OpenHands (MIT at repo level).
- Evidence: [README](https://github.com/OpenHands/OpenHands) and linked runtime docs.
  At `2a1ad897a372` (2026-12-03) this repository is the "Agent Canvas" control
  center (a web front end); the agent loop, critics, stuck detection and
  confirmation policy are in
  [software-agent-sdk](https://github.com/OpenHands/software-agent-sdk) and the
  evaluation harness in [benchmarks](https://github.com/OpenHands/benchmarks).
- Mechanisms: self-hosted control center and provider integration here; the
  coding agent and its sandboxed execution in the SDK repository.
- Learn: execution backend boundaries, tool/action streams, sandbox trust
  assumptions, deployment and instrumented evaluations.
- Candidate: only a **separately confined execution-backend experiment**;
  not a replacement for System policy, artifacts, or verifiers.

## C. Adjacent protocols, primitives and lifecycle warnings

| Repository (GitHub) | Dated finding / useful concept | Reuse stance |
|---|---|---|
| [Vibe Kanban](https://github.com/BloopAI/vibe-kanban) | README says **sunsetting** despite repository commits; worktrees, kanban and review UI remain instructive | UX reference only; no critical dependency |
| [AgentAPI](https://github.com/coder/agentapi) | README says deprecated; GitHub repository archived; HTTP/SSE adapter for CLI agents | Historical protocol reference; **do not adopt** |
| [Agent Client Protocol](https://github.com/agentclientprotocol/agent-client-protocol) | Standardized agent/client sessions, capability negotiation; version support varies | Prefer protocol spike to bespoke parser when compatible; no System verdict semantics |
| [A2A](https://github.com/a2aproject/A2A) | Cross-agent discovery/messaging/task interoperability | Only at a remote agent boundary with a proven need; not Work authority |
| [GitHub Agentic Workflows](https://github.com/github/gh-aw) | Markdown-to-Action compile; agent read-only by default, scoped safe outputs | Copy **safe-output design principles**, not unrestricted agent GitHub tokens |
| [awesome-agent-orchestrators](https://github.com/erson/awesome-agent-orchestrators) | Dated searchable catalog; many entries and fast-changing counts | Discovery only, never performance evidence |
| [awesome-ao](https://github.com/gsxdsm/awesome-ao) | Additional catalog with limited independent verification | Discovery only |

Note that [RES-0022](RES-0022-dsh-plugins-cli-driving-and-the-scheduled-session.md)
already covers DSH and CLI-driving mechanisms; there is no reason to mount
another generic model loop or plugin host.

## Mechanism-to-ownership map

| Learn from | Candidate System owner | Preserve |
|---|---|---|
| Gas City formula validation | [work](../../packages/work/README.md) Workflow compiler | pinned Workflow Artifact; one Host scheduler |
| Gas Town watchdog | [work](../../packages/work/README.md) + [host](../../packages/host/README.md) | recorded attempts; no unverified kill |
| Sortie/Symphony reconciliation | [schedule](../../packages/schedule/README.md) / [host-protocol](../../packages/host-protocol/README.md) | Host admission and command IDs |
| Zeroshot reviewers | [verifiers](../../packages/verifiers/README.md) | pinned criteria/subject/evidence; optional capability |
| AO review feedback | [effects](../../packages/effects/README.md) + [work](../../packages/work/README.md) | stable effect intent, exact commit, approval |
| Paseo/Orca executor | [runtime-cli](../../packages/runtime-cli/README.md) or optional new Runtime row | WorkerPort, runAttempt, sandbox, quota |
| Jean/Paradev/Emdash UI | [host-protocol](../../packages/host-protocol/README.md) read-only surface | operator-only socket and least authority |
| Worktrunk worktrees | [git](../../packages/git/README.md) | minimal env, hook denial, path confinement |
| gh-aw safe outputs | [effects](../../packages/effects/README.md) | model cannot self-authorize writes |

See [package map](RES-0026-orchestration-package-integration-map.md) for
candidate replacement boundaries and [experiments](RES-0027-orchestration-adoption-experiments.md)
for conditions under which any candidate should advance.