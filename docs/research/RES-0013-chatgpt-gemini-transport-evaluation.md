---
id: RES-0013
type: research
status: active
date: 2026-12-20
summary: Qualify an agnostic Research Worker across ChatGPT, Gemini, Dots, and browser automation.
related: [RES-0004, RES-0007, ADR-0004, ADR-0006, ADR-0008, ADR-0009]
---

# Agnostic Research Worker: ChatGPT, Gemini, Dots and Browser Automation

**Recommendation.** Qualify one **provider- and execution-mode-agnostic Research Worker capability** for System, reusing the existing `WorkerPort`, Work/Attempt ledger, Artifact provenance, permissions, and future Verifiers. Let the best currently authorized and proven external research agent perform the **entire multi-step job** where it can, rather than inventing a second research orchestrator or requiring System to divide every task. Prefer reuse over construction, evaluate alternatives on the same outcome, and keep every transport replaceable.

**Question.** For public and authorized private research, which combination of externally hosted agents, APIs, MCP bridges, assisted product workflows or browser automation produces the **most independently verified, actionable research per operator-minute and total cost**, with safe recovery and enough provenance? Can ChatGPT, Gemini and ChatGPT Dots be selected behind one research *capability* without falsely treating their interfaces, account quotas, permissions or modes of work as interchangeable?

**Decision status:** Research/proposal only. Nothing in this document proves production support for any new backend; no new package, controller, workflow engine, scheduler or gateway is authorized. The `research` Workflow is planned in System, not asserted as shipped. A reusable *capability* need not become a package or new TypeScript interface before tests establish a gap.

## 1. What is agnostic here?

System is **agnostic about the worker and its transport**, *not* about the evidentiary quality, authority, data handling, recovery semantics or authorization each backend can actually provide.

`User research goal + scope + acceptance criteria
    → System Work/Attempt (existing authority and provenance)
    → Capability-matched Research WorkerPort
    → [OpenAI API | Gemini API / managed Deep Research | Gemini Web via AGX (gated) | Dots (gated) | permitted browser automation]
    → Report + cited sources + provider receipts / uncertainties
    → System Artifacts + independent verification / operator decision`

A candidate **must declare its *observed* capabilities**, not a marketing-equivalent model name or generic "supports research" flag. Example dimensions: `research.web`, `research.deep`, `research.multisource`, `research.private_sources`, `research.follow_up`, `research.files`, `research.citations`, `research.background`, `research.structured_result`. These are proposed capability descriptions for evaluation, not new enums currently wired in code.

The requested **outcome** is independent of the provider: a report that answers the question, distinguishes findings from speculation, includes accessible primary-source citations with claim-to-evidence mapping, records unresolved questions and recommended next actions, and reports what was actually verified. Not every research task needs every field. Do not impose one universal output format until a real test requires it.

**Whole-agent first.** If the selected provider can conduct multi-step search, inspect sources, synthesize and produce a complete research answer, delegate the whole job. Decompose into smaller steps **only** for a measured capability gap, a permission boundary, separable independent questions, budget or context constraints, or verification. System coordinates Work and evaluates outcomes; it does not need to reproduce the chosen agent's internal planning, search, subagents, progress UX or schedule.

## 2. Source evidence and scope

| Source | Revision / status | Established | Still unknown |
| --- | --- | --- | --- |
| [System WorkerPort](https://github.com/tsuuanmi/System/blob/f972061e3e43f13ec54ede263590043788f751b2/packages/work/src/ports.ts), [runtime](../../packages/runtime/README.md), [architecture](../architecture/component-boundaries.md) | System `dev` `f972061` (2026-12-20 baseline) | `WorkerPort.run`, `WorkerRequest`, `WorkerResult`, `settle`, `quota`; Claude Code/Codex adapters; Work owns Attempt. | A research-capable API, web or Dots adapter does *not* exist on this baseline. |
| [RES-0007](RES-0007-official-research-runtime-benchmark.md), [RES-0004](RES-0004-protocols-and-package-boundaries.md), [ADR-0006](../decisions/ADR-0006-replaceable-worker-runtimes.md) | Current design | Paired, independently graded tasks, supported interfaces first and replaceable Workers. | Any particular worker wins before measurement. |
| System V1 website worker approach | **Historical, V1 SHA not pinned** | Prior discussions describe browser-backed ChatGPT/Gemini sessions, provider drivers and recovery. | Exact source/behavior/test accounts; do **not** state any V1 `path:line` or V1 success rate before obtaining the source. |
| [AGX](https://github.com/xsser/agx/tree/51f8b9a823f64e67af7345398c587b745d1f6dc0): [WebChannel](https://github.com/xsser/agx/blob/51f8b9a823f64e67af7345398c587b745d1f6dc0/src/agx_cli.py#L5701-L5766), [MCP tasks](https://github.com/xsser/agx/blob/51f8b9a823f64e67af7345398c587b745d1f6dc0/src/mcp_server.py#L1019-L1180), [bridge](https://github.com/xsser/agx/blob/51f8b9a823f64e67af7345398c587b745d1f6dc0/src/model_bridge.py#L632-L665) | `51f8b9a`, 2026-12-17 | Gemini Web via private BG3 GraphQL/WebChannel; downstream MCP/OpenAI-compatible interfaces; async task IDs and conversation binding; prompt-tag-synthesized client tools. | ChatGPT Web support, terms permission, "2× quota", latency, correctness, durable tool provenance. |
| [OpenAI Responses API](https://developers.openai.com/api/docs/guides/migrate-to-responses), [web search](https://developers.openai.com/api/docs/guides/tools-web-search), [background mode](https://developers.openai.com/api/docs/guides/background) | Official docs consulted 2026-12-20 | Documented web search with sources, hosted tool capabilities, async request/retrieve/webhook flows. | Parity with paid ChatGPT website features or ChatGPT subscription quota. |
| [Google Gemini Interactions API](https://ai.google.dev/gemini-api/docs/get-started), [Deep Research Max](https://ai.google.dev/gemini-api/docs/models/deep-research-max-preview-04-2026), [agent streaming](https://ai.google.dev/gemini-api/docs/streaming) | Official docs consulted 2026-12-20 | Managed multi-step Deep Research and background interactions with progress events / cited reports for eligible agents. | Particular account access, version stability, equivalence to Gemini Web Agent. |
| [ChatGPT Dots guide](https://help.openai.com/en/articles/20001530-getting-started-with-your-dot), [Dots controls](https://help.openai.com/en/articles/20001529-dots-privacy-security-and-safety-faqs), [Dots task handoff](https://developers.openai.com/training/walkthroughs/dots/work-and-codex) | Official docs consulted 2026-12-20 | A persistent agent with cloud computer, connected apps, research, follow-up and ability to delegate to ChatGPT Work/Codex. | **No confirmed public programmatic third-party Dots task API** for System to submit, poll, resume, cancel and fetch receipts. Do not infer one. |
| [AGX relay bypass PR #21](https://github.com/xsser/agx/pull/21), [Windows issue #20](https://github.com/xsser/agx/issues/20) | Open when investigated | Reported relay subagent locally self-answered without remote task; reported Windows Google sign-in rejection. | Fix merged, accurate result origin or universal portability. |

A claim about Dots *having* a cloud browser does not mean System *has a supported remote control channel* to drive that browser. A ChatGPT Responses API integration is **not** a Dots integration. AGX's downstream OpenAI-compatible endpoint still executes **Gemini** upstream; it does not turn AGX into a ChatGPT Web adapter.

## 3. Candidate backend and execution modes

| Candidate | Transport / how to delegate | Distinctive research strengths | Constraints / qualification | Status |
| --- | --- | --- | --- | --- |
| **ChatGPT API research** | Official Responses API + `web_search`, supported background requests | Structured results, sources, lifecycle IDs, webhooks/polling; portable SDK implementation | API billing, model/tool capabilities differ from ChatGPT consumer Web, user-specific ChatGPT memory/connected apps not inherited | Supported upstream; **System adapter candidate** |
| **Gemini API Deep Research** | Official Gemini Interactions API / managed Deep Research agent | Native whole-task research, planning, long asynchronous jobs, progress and cited synthesis | Provider-agent features, model eligibility, retrieval and data controls require account-specific tests; API charges separate from web plan | Supported upstream; **System adapter candidate** |
| **Gemini Web via AGX** | AGX MCP or HTTP → Gemini Web BG3 WebChannel | May reuse website agent/session features; direct event stream and task polling may avoid UI/DOM overhead | Unofficial upstream protocol, browser-session credential risk, AGX synthesized tool calls, model/effort drift, maintenance and provider permission | **Experimental, disabled and isolated** |
| **ChatGPT Dots** | First-party Dots UI and documented user/messaging channels; an external task bridge **only if discovered and authorized** | Agent with memory, cloud browser, connected apps, ongoing research and follow-up; can delegate additional work | No verified third-party programmable submit/status/cancel API; long-running autonomous behavior, approval and receipt visibility differ; cannot assume deterministic Work reattachment | **Capability candidate, integration path unverified** |
| **Permitted ChatGPT/Gemini browser** | V1-style browser or approved computer-use on the real consumer application | Subscription-backed website-only features, UI research modes, account-connected context, interactions not exposed in API | UI drift, login/security prompts, fragility, machine resources, reconciliation ambiguity, platform restrictions | **Retain as a comparative option**, qualify separately |
| **Current CLI Workers** | Claude Code/Codex through existing `WorkerPort` | Already implemented; local repo access, structured text/change, testable development work | Not a claim of native website research equivalence; account/tool boundaries differ | Implemented comparison reference |

Provider-specific quotas are **not interchangeable**. ChatGPT subscription access does not fund API requests; Gemini website allowances do not equal Gemini API allowances; Dots tasks delegated to ChatGPT Work/Codex can consume those products' limits. Do not assert subscription savings without measured, permitted workloads.

### ChatGPT Dots: explicit integration boundary

Dots is **a whole autonomous agent**, not simply a model name, protocol, or background mode. Evaluate **three** separate prospects, in order:

1. **First-party user-directed Dots research:** The operator asks Dots for an authorized research report and supplies/returns result artifacts through a documented channel. This is useful as a benchmark and **assisted** backend, not proof of unattended System dispatch or deterministic recovery.
2. **Sanctioned Dots interoperability:** Investigate whether the user's authorized configuration supports a documented task submission + status + output/receipt path through approved app/messaging channels, connectors or hosted interfaces. Record exact service documentation and tests; never equate a Slack/email message with reliable task acceptance until reconciled and permissioned. If no such integration exists, **mark `integration_unavailable`**, do not build around imagined endpoints.
3. **API-equivalent substitute:** Compare Responses API with web search/background mode as a separate research backend; label it **OpenAI API**, never "Dots via API". It will not automatically inherit Dots memory, proactive scheduling or account-connected context.

Dots may be **initiator** too: a user can ask their dot to coordinate an authorized System Work via an exposed approved System MCP/plugin **only if the integration and permissions are actually available**. In that direction, Dots is a **Caller**, not a System-controlled Worker. Do not create a second ledger or let the caller mark its own results verified.

## 4. Browser automation vs direct transports: advantages and disadvantages

This is a **hypothesis matrix** to test, not a measured ranking:

| Dimension | Official API / managed-agent transport | AGX-style direct website transport | Authorized browser automation |
| --- | --- | --- | --- |
| **Strengths** | Documented interfaces, typed events/IDs, easier observability, usually simpler reproducibility, SDK/webhook/poll options | Access to Gemini Web-native session/agent where available; event transport without DOM polling, reduced UI coupling | Uses actual product UX, subscription/website-only tools, sign-in/connected data in permitted sessions, supports workflows unavailable via APIs |
| **Weaknesses** | API billing separate; feature, connected-app, memory and quota mismatch with consumer applications | Private endpoint and auth-cookie fragility, risk of policy conflict, difficult parity, synthesized tool-call drift, breaking backend changes | DOM/layout changes, pop-ups, MFA/manual handoff, heavier browser/CPU and frequent waiting, ambiguous success/partial state |
| **Deep whole-task research** | Managed agents can execute multi-step tasks; prove supported limits and source quality | Claimed Gemini Web agent; prove actual model, tool and citation behavior | Product may have better native deep-research modes; manual UI might be required |
| **Task ID / resume / cancel** | Often documented; check each API and retention window | AGX local task + remote conversation IDs; may be insufficient after lost remote state | Requires observed browser state/receipts; tabs or URLs alone do not establish completion |
| **Security** | API credentials; manageable service identity and scopes | Website cookies/private protocol; requires high trust in dependency and explicit authorization | Persistent logged-in profile, device/session exposure and risky browser privileges; approvals remain needed |
| **Maintenance** | SDK/API version changes, rate limits and hosted tool behavior | Reverse-engineered protocol shifts; higher vendor dependency risk | Selectors, interaction steps, site layout and anti-automation protections |
| **Result evidence** | Structured sources or events when offered; still verify citations independently | Remote data + adapter parser; receipt text can be fabricated by model | Can capture UI evidence, but screenshots alone do not prove accurate research or completed effect |
| **Best fit** | Programmatic, repeatable, measured research under supported terms | **Only** proven and permitted Gemini-Web-only capability | Authorized consumer-app capability unavailable from another interface |

**Dots is a separate fourth mode**, with strong autonomous continuity, memory and connected apps but currently unverified programmatic control. Its *first-party cloud browser* is owned by Dots; do not treat Dots itself as equivalent to a local System browser driver. Evaluate Dots both as a **research outcome producer** and, where supported, as a user-approved **Caller**.

A direct transport may reduce UI control latency; it can also be **less capable** than the website's own Deep Research and plugins. A browser may be more resource-heavy but the *overall task* can still finish sooner if it uses a superior hosted agent. Judge verified end-to-end outcomes, not transport microbenchmarks alone.

## 5. Integrate with today's System, not a new architecture

The existing `packages/work/src/ports.ts` contracts are the admission point. System owns Work/Attempt and accepted evidence; a research backend just executes a step and returns observations. DSH composes selected adapters. **No new runtime package or generic adapter interface is justified by this document alone.**

**Minimal research request (conceptual, not proposed as another ledger):** Task goal/question, allowed public/private sources, language and time scope, citation criteria, allowed connected apps, input/Memory Artifact references, deadline/budget, data-egress/authorization policy. Use current Work Task + Workflow fields where possible. Require the **selected capability**, not a preferred provider, except when an explicit provider is part of user intent.

**Adapter capability/receipt (conceptual fields; map to existing records first):** `provider`, `execution_mode` (api / managed_agent / browser / assisted), `account_alias`, `requested_model`, `actual_reported_model`, `capabilities_observed`, `remote_task_id`, `conversation_or_interaction_id`, `last_remote_status`, `origin_receipt`, `permission_scope`, `usage/cost when reported`, `timestamps`, `recovery_support`. Never add all these to `WorkerResult` by assumption; identify which current Artifacts and Attempt records already preserve them and prove a typed gap before a schema change.

**Research output:** response/report text; sources with URLs or exact document identifiers, access dates and what each supports; unknowns/limitations; citation integrity; failures/partial output; externally attestable IDs. System must verify citations independently where acceptance requires it. A model's "I visited" or AGX relay receipt string is not proof that a source was visited or a remote model was used.

**Lifecycle/authority:** discover → authorize → submit **once** → persist receipt → observe/reattach → obtain full/partial report → verify independently → deliver. Cancellation may be best-effort or unsupported per backend; disclose it and avoid claiming a stopped task. For an ambiguous dispatched task, hold/reconcile before retry. Consent for Dots/app actions or provider-authenticated browser access remains under provider and System authorization gates; no silent approval. A long-running Dots-originated follow-up never rewrites existing Work or starts an additional Work unless separately submitted/authorized.

**Do not force fake equivalence:** A Dots task may produce a document without exposing a machine-readable model or remote ID; an AGX tool call may be simulated via prompt tags; Gemini Interactions may stream source events; browser worker may have only UI artifacts. Represent unsupported fields as unknown and compare at the *verified outcome* layer, not invented provider telemetry.

## 6. Routing policy: capability first, implementation second

Before selecting a worker, ask:

1. **Can a currently available, permitted research agent solve the whole task?** Prefer that direct delegation; avoid a bespoke coordinator or subagent tree.
2. **What capability is actually required?** Public web search, multi-source deep research, accessible connected/private documents, source citations, multi-turn continuation, long-running follow-up, or real website-only interactions.
3. **Which authorized interfaces provide it?** Choose from working SDK/API, Dots assisted/approved channels, approved browser, or gated AGX. Never select by provider label alone; account and actual model/tool availability are separate facts.
4. **What are data access, cost, provenance and recovery trade-offs?** A path lacking a required guarantee is ineligible. Missing authorization is not a prompt to try a stealthier protocol.
5. **Do actual paired results justify switching?** Prefer the simplest already-proven whole-task method. Do not degrade a successful worker simply to unify transports.

The selection logic belongs with existing System capability matching and caller-owned Task intent. Provider adapters report *capabilities*, not acceptance decisions. Browser automation stays an eligible execution mode if it passes the same policy and evidence gates.

## 7. M0–M3 implementation and evaluation plan

### M0 — Baselines, capability inventory and permission (required)

- [ ] Pin and inspect a reachable **System V1** commit/tag/archive for ChatGPT and Gemini browser drivers, session persistence, result receipts, authentication and recovery, with real `path:line`. If unavailable, say **"V1 baseline unavailable"**; do not claim a browser-vs-API win from recollection.
- [ ] Pin System `dev`, provider API/SDK versions, AGX `51f8b9a` and live account features; check availability, API usage vs subscription quota, provider terms, data permissions and network boundaries. Stop any unauthorized private-protocol experiment.
- [ ] **Dots discovery gate:** enumerate documented user interaction channels and look for *actually documented* third-party programmatic submit/status/result/cancel operations. Test any claimed integration only with explicit authorization; if absent, mark Dots an **assisted research producer**, not a working unattended adapter.
- [ ] Define the first research task/answer-quality rubric and record target **capabilities** rather than forcing every provider to emulate one feature set.
- [ ] Confirm whether `WorkerPort`, current record Artifacts and existing DSH Profile already cover proposed semantics before proposing a new type, plugin or package.

### M1 — Smallest real Worker fixture(s), no generalized engine

- [ ] Reuse one supported OpenAI Responses API **or** Gemini Interactions Deep Research backend (choose by proven capabilities and operator-approved cost) for **one complete `produces:text` Work** through the existing WorkerPort. Preserve source citations; validate report origin and cancellation/reattach limits.
- [ ] Add the other official provider backend *only* when the first fixture demonstrates what can be shared versus what must remain provider-specific; use tiny adapters, not a new cross-provider gateway.
- [ ] Evaluate Dots first as a **human-authorized whole-agent report producer** with export and source verification. Gate automated integration on a documented, working third-party channel; separately evaluate **Dots-as-Caller** only if System can expose an approved operation safely.
- [ ] Only with explicit provider permission and a measurable unique capability, try pinned AGX as an **isolated Gemini-only** adapter (MCP vs its gateway). Do not copy cookies to worktrees, turn on public Funnel, fork AGX, or accept model-origin claims unverified.
- [ ] Unit/fixture cases: invalid citation, omitted/forged remote ID, malformed tool-call envelope, fabricated model/usage, partial response, lost connection, resume with wrong account, hidden pending Dots approval. A fixture does not qualify a live integration.

### M2 — Paired research benchmark, separate agent affordances

- [ ] **Predeclare ≥24 eligible research tasks per provider** for available transport pairs: (a) short fact-finding with authoritative sources, (b) multi-hop comparative synthesis, (c) long-running Deep Research with citations, (d) authorized private/synthetic-document research where both paths have permission. Do **not** send private data to a backend lacking approved access.
- [ ] Within each provider compare supported API/managed agent vs permitted V1 browser on the **same task and acceptance rubric**; Gemini may include AGX as a separately gated arm. Dots first-party results can enter an **assisted outcomes** arm; no unattended-speed/recovery parity claim unless a real programmatic integration exists. Current Claude/Codex Work remains a reference, not same-model equivalence.
- [ ] Measure **end-to-end** verified answers/citations/claims, report completeness and factuality, accepted Works per hour and operator-minute, p50/p95 duration, account setup/intervention, timeout/failure/refusal, recovery and cancellation, actual accessible sources, total measured cost and quotas. Distinguish setup, transport, provider reasoning, browsing and verification durations.
- [ ] Evaluate native agent abilities separately: follow-up research, user-controlled approval, persistent context, connected apps, provenance, multi-turn resume and website-only features. Benchmark browser CPU/memory/DOM stability vs direct transport overhead, but do not use raw latency alone to pick a winner.
- [ ] Fault cases: 401/403/429, wrong capability/model, prompt-tag hallucinated tools, Dots approval hold, dropped stream, remote still running after Host restart, ambiguous acceptance, duplicate submission, expired session, incorrect or fabricated citations. Stop an arm on unauthorized effects, secret leakage or duplicate non-idempotent actions. Unknown cost is **unknown**, never zero.

### M3 — Adopt / retain / defer per capability

- [ ] Adopt a backend only when policy/permission, observed capability, real Host lifecycle, source verification, provenance/recovery and outcome-per-cost evidence justify it. Allow different best workers for web lookup, deep research, connected private research and ongoing follow-up.
- [ ] Retain browser automation where it accesses **permitted, better** website features; retain full-agent Dots even if only user-directed/assisted; retain APIs where structured control wins. AGX can remain a replaceable experimental dependency or be rejected.
- [ ] Disable/rollback by withdrawing the selected Worker/Profile capability, settling in-flight Attempts where possible and preserving the existing Work/Artifact ledger. Never rewrite pinned Work after a provider changes.
- [ ] Change governing architecture/README/ADRs and production runtime in **separate implementation PR(s)** only for qualified gaps. Document explicit non-goals and remaining uncertain results.

## 8. Decision criteria and hard exclusions

**Favorable evidence:** One Work delegates a complete research question to a suitable existing agent, captures a credible report, verifies claim-to-source support, survives interruption without duplicate execution, and is demonstrably better or materially more capable for that workload than authorized baseline paths. A more sophisticated adapter is *not* automatically the better choice.

**Disqualifying conditions:** Missing permission; inability to protect auth/connected-app data; no verifiable research source for tasks that require sources; fabricated provenance; unauthorized effects; provider mode or model silently switched; unreconciled repeated long-running task; no supported recovery where required.

**Not in scope:** a custom universal WebChannel, ChatGPT private-endpoint reverse engineering, automated ChatGPT browser-cookie collection, quota circumvention, Dots impersonation or undocumented task API, another Web/MCP gateway, a new Work ledger, scheduler, subagent runtime, automatic decomposition, unconditional account failover, claim of "2× quota", or an unapproved public MCP/browser endpoint.

**Relation to other work:** This is a focused evaluation under [RES-0007](RES-0007-official-research-runtime-benchmark.md) and [RES-0004](RES-0004-protocols-and-package-boundaries.md), governed by [ADR-0006](../decisions/ADR-0006-replaceable-worker-runtimes.md). It does not revise current production contracts or assert `research` is already implemented. 
