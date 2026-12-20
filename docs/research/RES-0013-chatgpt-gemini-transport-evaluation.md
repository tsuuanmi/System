---
id: RES-0013
type: research
status: active
date: 2026-12-20
summary: Evaluate ChatGPT and Gemini transport-backed Workers against System V1 browser execution and the current WorkerPort.
related: [RES-0004, RES-0007, ADR-0004, ADR-0006, ADR-0008, ADR-0009]
---

# ChatGPT and Gemini Worker Transport Evaluation

**Recommendation:** Run a research-first, opt-in qualification of transport-backed ChatGPT and Gemini Workers. Reuse supported provider APIs and SDKs first; assess [xsser/agx](https://github.com/xsser/agx/tree/51f8b9a823f64e67af7345398c587b745d1f6dc0) only as an experimental *Gemini Web* bridge. Compare both against a reproducible System V1 browser-worker baseline and today's Claude Code/Codex Workers. Do not add a new gateway, ledger, scheduler, orchestration engine, or general plugin framework. No production provider transport changes are made by this research record.

**Question.** Can System use an external MCP/API-compatible transport for *both* ChatGPT and Gemini capabilities, preserve the useful subscription-backed website experiences of System V1 where permitted, and get better verified outcomes at a fixed budget than V1 browser automation or the current supported Workers?

**Important protocol distinction.** AGX's **upstream** is Gemini-specific BG3 GraphQL/WebChannel. It is **not** a common upstream protocol for chatgpt.com, and AGX does not establish ChatGPT Web support. AGX exposes **downstream** MCP plus OpenAI-, Anthropic-, and Gemini-compatible HTTP façades that *clients* can consume. A ChatGPT Worker therefore needs a different supported upstream (normally OpenAI Responses API), even when its downstream adapter looks similar. Compatible JSON does not establish equivalent tools, context, quotas, agent features, model identity, or permissions.

## Evidence and baseline

All claims below are scoped to the checked sources, not a measured Host run:

| Evidence | Baseline | What it establishes | What it does not |
| --- | --- | --- | --- |
| [System dev ` WorkerPort](https://github.com/tsuuanmi/System/blob/f972061e3e43f13ec54ede263590043788f751b2/packages/work/src/ports.ts) | Current `f972061` | `WorkerPort.run`, `WorkerRequest`, `WorkerResult`, `settle`, `quota`, capabilities, Account identity. | A website/HTTP Worker is installed or has passed a real test. |
| [System runtime](https://github.com/tsuuanmi/System/tree/f972061e3e43f13ec54ede263590043788f751b2/packages/runtime/src) and [README](../../packages/runtime/README.md) | Current | Claude Code and Codex CLIs; `runAttempt`, pinned worktrees, text/change distinction, cleanup and report parsing. | API-backed website-style transport exists today. |
| [Architecture](../architecture/component-boundaries.md) and [ADR-0006](../decisions/ADR-0006-replaceable-worker-runtimes.md) | Current contract | Reuse selected Worker implementations; Work owns Attempts and authority. Browser execution is not currently wired. | New provider-specific code should be added before qualification. |
| System V1 historical design | **Unpinned** | Prior V1 design discussions described `WebsiteCoreService → BrowserWebsiteProviderRuntime → ManagedBrowserWebsiteRuntime → State/AuthStore → ChatGPT/Gemini drivers`, browser-backed saved sessions, receipts and reconciliation. | **Not reverified on a reachable V1 SHA here**. Before treating performance, security or feature parity as evidence, obtain an immutable V1 commit/tag or archived source and verify exact `path:line` anchors and its working setup. |
| [AGX README](https://github.com/xsser/agx/blob/51f8b9a823f64e67af7345398c587b745d1f6dc0/README.md), [WebChannel client](https://github.com/xsser/agx/blob/51f8b9a823f64e67af7345398c587b745d1f6dc0/src/agx_cli.py#L5701-L5766) | AGX `51f8b9a`, 2026-12-17 | Gemini Web transport, session-bound conversations and claimed separate website quota pool. | ChatGPT support, authorized automation, quota doubling, or better outcomes than a browser. |
| [AGX MCP task lifecycle](https://github.com/xsser/agx/blob/51f8b9a823f64e67af7345398c587b745d1f6dc0/src/mcp_server.py#L1019-L1180), [model bridge](https://github.com/xsser/agx/blob/51f8b9a823f64e67af7345398c587b745d1f6dc0/src/model_bridge.py#L632-L665), [account pool](https://github.com/xsser/agx/blob/51f8b9a823f64e67af7345398c587b745d1f6dc0/src/account_pool.py#L1200-L1338) | AGX source | Async task/status/reply, prompt-tag/parser synthesized client-side tool calls, quota error classification and account cooldown. | Native tool-call equivalence, permission to extract browser credentials, or production robustness. |
| [AGX PR #21](https://github.com/xsser/agx/pull/21) and [issue #20](https://github.com/xsser/agx/issues/20) | Open as checked 2026-12-20 | Reported relay subagents self-answering instead of forwarding, and a Windows browser sign-in rejection. | That proposed receipt checks are merged, unforgeable or fixed on every Host. |

The earlier System V1 repository state is not in the current `dev` tree; do not pass a recollection off as source-reviewed V1 code. Reconstruct its baseline in M0 or mark the V1 arm unavailable and report that limitation.

## Paths to compare

| Path | Provider and upstream | Auth / cost boundary | Capabilities and limits | Status |
| --- | --- | --- | --- | --- |
| A: Current System | Claude Code/Codex supported CLIs through `WorkerPort` | CLI Account and provider-reported usage | Structured change/text results; exact candidate Check for changes | **Implemented on dev**; benchmark reference |
| B: System V1 browser | ChatGPT and Gemini websites through browser/DOM (historical claim) | Saved website session / subscription, with browser-profile isolation | Potential access to website-only features and persistent conversations; DOM timing/recovery risks | **Historical, unverified at current SHA** |
| C: ChatGPT supported API | OpenAI Responses API / official SDK | API key and API billing, **not ChatGPT subscription quota** | Structured events, function calling, streaming, model-specific tools, continued response context as documented | **Candidate**; qualify separately |
| D: Gemini supported API | Google Gemini SDK / supported API, including Interactions where qualified | API key / API billing, **not Gemini website subscription quota** | Documented multimodal, tool and background features per chosen API/model | **Candidate**; qualify separately |
| E: Gemini Web via AGX | AGX MCP or gateway → Gemini's private WebChannel/GraphQL | Google web session; provider terms and instability gate | Web Agent-specific experience claimed; AGX parser-mediated tool calls and remote conversation IDs | **Experimental only**, disabled by default |
| F: ChatGPT Web protocol bridge | No AGX equivalent or supported direct web protocol established | Would involve ChatGPT website authentication/access restrictions | Unknown; must not infer from Gemini internals | **Not approved for implementation**. Only reassess if a provider-authorized integration and repeatable evidence exist. |

For supported interfaces see [OpenAI Responses](https://developers.openai.com/api/docs/guides/migrate-to-responses), [OpenAI function calling](https://developers.openai.com/api/docs/guides/function-calling), and [Gemini API](https://ai.google.dev/gemini-api/docs/get-started). For the permission gate see [OpenAI Terms](https://openai.com/policies/terms-of-use/) and [Google Terms](https://policies.google.com/terms). An API compatibility layer does not transfer a website subscription allowance or authorize a private endpoint. The AGX "2x quota" claim is an upstream author's positioning, **not a measured or guaranteed increase**.

## V1 vs current System vs transport-based candidates

| Concern | V1 browser approach (historical, verify M0) | Current dev (`f972061`) | Transport-backed candidate / what to prove |
| --- | --- | --- | --- |
| Session identity | Browser profile + provider-native conversation | Claude/Codex Account and Attempt in Work ledger | Record remote conversation/response ID and *actual* provider/model as verified metadata. No silent model/tier downgrade. |
| Execution | DOM automation plus receipts/recovery | `WorkerPort.run` delegates Claude/Codex CLI | Try a thin `WorkerPort` adapter; reuse `runAttempt` for text where its lifecycle fits. No second Work store. |
| Long-running request | Page transitions and persisted receipt | One Attempt with cancellation and settle | Map gateway task ID and status onto the existing Attempt. Reattach before retry; never duplicate ambiguous submissions. |
| Context continuity | Persistent provider conversation and browser state | Pinned Task, Memory and input Artifacts | Explicit `conversation_id` / `response_id` binding with account and Work; no cross-account continuation without supported semantics. |
| Structured/tool action | UI behavior from provider site | CLI-native structured report and candidate Check | Compare native API tool calls to AGX prompt-tag parser; invalid/unattached calls fail closed. No unapproved client-side execution. |
| Evidence | V1 receipt model requires source inspection | Work/Attempt record and Artifact provenance; Check only on exact candidate | Preserve authoritative Host record. Treat model output and AGX receipt text as *claims*, not trusted execution proof. |
| Multi-account | Stored website logins | Explicit CLI Accounts and quota-aware selection | Reuse Work account policy. AGX cooldown is reference logic, not permission to rotate around provider limits. |
| Failure | DOM drift, expired login, unknown completion | CLI quota/signout/cancel and settle | Test 401/403/429, 5xx, dropped stream, partial, bad tool arguments, changed model, orphaned AGX job, interrupted Host. |
| Output | Website answer, potentially website-only agent features | Text Artifact or pinned change, independently checked as applicable | API output is not presumed equivalent to ChatGPT/Gemini web research or web sandbox capabilities. |
| Isolation | Browser profiles and account state | CLI settings, DSH services; sandbox disabled in Development phase | No secret leakage to worker worktrees/logs. Sensitive data and remote egress remain disallowed in the phase. |

## Minimal integration seam (proposal, not implementation)

`Caller (MCP/CLI) → System Work/Attempt → selected WorkerPort → provider adapter → authorized upstream`.

1. **Discovery and consent.** For each account/transport capture supported operation, model capability, data region, credentials handling, terms/permissions, quota visibility, real feature availability and whether a remote persistent conversation is permitted. Distinguish `installed`, `ready`, `qualified` and `authorized`. Default absent/disabled, fail closed on unknown permissions.
2. **One thin transport adapter at a time.** Candidate A is an official SDK Worker for `produces: text` tasks; candidate B is an opt-in AGX process/MCP client for Gemini *only*. Reuse existing `WorkerPort` and DSH composition. Do not add a generic protocol adapter hierarchy, new package, MCP server, task ledger, scheduler or gateway unless measured requirements cannot be met by a single adapter.
3. **Execution contract.** Translate Task, Memory and input texts, cancellation and optional model tier into a provider request. Return a valid text/report or `failed` with meaningful `unavailable` reason. Account selection remains with System; adapter cannot authorize an effect, declare a Verdict, or synthesize completed work.
4. **Provenance and continuation.** Bind `Work ID / Attempt ID / account alias / upstream provider / requested model / actual reported model / transport / remote task ID / conversation ID / protocol revision / receipt or event ID / timestamps`. Redact secrets. Do not pretend `WorkerResult.model` (requested CLI model) is an actual-model attestation; decide if typed result metadata is needed **after** a fixture proves the gap. Recover from the stored remote coordinates before a retry, and hold `unknown` when the provider cannot establish outcome.
5. **Output policy.** Prefer native structured function calls from supported APIs. Treat AGX's synthesized tool calls, tag parser and self-reported relay receipts as untrusted. Host verifies tool origin, allowed name, arguments, scope and requested user confirmation. Remote "succeeded" does not make a Work accepted.
6. **Development scope.** Start with read-only/synthetic `brainstorm` or similar text steps and approved nonsensitive fixtures. `development` requires an actual controlled change and the repository Check; do **not** treat an AGX/ChatGPT text response as a captured change or a passing Check. `research` and `engineering` remain future workflows where not enabled.
7. **Lifecycle.** Explicit startup/readiness/health, cancellation, settle, cleanup and restart test; no always-on public Tailscale Funnel, browser cookie export, automatic approval, raw provider token logging, or stealth routing. For AGX pin upstream SHA and monitor breaking updates. Reuse provider SDKs where possible.

## Reproducible benchmark and decision gates

**M0 — Reconstruct baselines and permission (required before any new Worker):**
- Pin a reachable V1 tag/commit or archived snapshot; inspect actual ChatGPT/Gemini browser drivers, auth, receipt persistence, conversation affinity, ambiguity handling and rollback at `path:line`. If unavailable, record "**V1 baseline unavailable**", do not substitute memories or claim improvement over V1.
- Pin System dev, AGX `51f8b9a`, SDK/CLI and test account versions. Establish permitted accesses and data boundaries independently for ChatGPT and Gemini; written decision for each path. Separate subscription and API budgets. Disallow unapproved website private-protocol experiments.
- Record capability availability and expected features *as observed*; do not infer an account's model access from a static model alias.

**M1 — Fixture adapters (separate follow-up PRs):**
- First prove the lowest-integration-cost official ChatGPT API **or** Gemini API adapter with one `WorkerPort` text Work. Select which by measured need and existing SDK support. No generalized bridge required.
- If authorization and value justify it, separately run AGX as an untrusted, pinned Gemini Web dependency through existing MCP/HTTP, not forked wholesale. No default install; credential access and remote gateway off unless explicitly enabled.
- Synthetic tests: input mapping, streaming termination, cancellation, retry/reattach, real/claimed model mismatch, malformed tool call, quota cooldown and cross-account context. A fake is a contract test, not provider verification.

**M2 — Paired real-Host qualification (when authorized):**
- Predeclare at least **24 paired, non-sensitive text/research-style questions per provider** across at least two categories: straightforward synthesis and multi-turn research with verifiable citations. Use the **same prompts, allowed tools, acceptance checks and time/budget** for feasible paths. Additional `development` tasks require an independently runnable implementation mechanism and exact Check.
- For each provider compare official API vs its V1 browser arm **only if the V1 arm is available and permitted**; add AGX as a third *Gemini* arm only when gated. Also run current Claude/Codex Worker for an end-to-end System baseline, while **not claiming same-model parity across providers**.
- Include at least one each of: cancel, restart while running, remote unknown outcome, expired authentication, exhausted quota, tool-call drift, resume conversation, wrong model, and attempted duplicate dispatch. Stop a path on first authorization breach, secret disclosure, fabricated provenance, unauthorized effect or confirmed duplicate non-idempotent execution.
- Record per attempt: requested vs actual model, provider/version, transport, execution status, remote IDs, account alias, timestamps, task acceptance, independent citation/answer verification, p50/p95 latency, setup/worker wait, verified outcomes/hour, operator interventions, failures and **provider-reported** usage/cost. Unknown cost and token counts stay unknown.
- Grade research answers blind to transport; treat partial outputs, refusals and failures in denominator. Report what each path cannot do (website-only deep research, long context, citation retrieval, file attachments, native tools). No winner without real Host evidence.

**M3 — Adopt, adapt or defer:**
- **Adopt** a provider path only with documented permissions, successful real-Host lifecycle, reproducible verified-output gain at the chosen cost, and no regression in authorization/recovery/provenance. Select the smallest adapter with acceptable maintenance risk.
- **Retain the browser** where supported and website-only outcomes are materially better; **retain current CLI** for code-changing Workers; **defer** ChatGPT website private-protocol bridging absent provider authorization. A gateway's familiar response shape never overrides those gates.
- Roll back by disabling the single Worker/Profile row, settling its in-flight Attempts, preserving completed Work/Artifacts and allowing a new authorized Worker only after recovery. Do not rewrite existing Work to a new transport.

## Explicit exclusions

No promise of "2x quota"; no use of ChatGPT browser cookies, reverse-engineered private ChatGPT endpoints, quota circumvention, auto-login bypass, generalized cross-provider WebChannel, replacement of Work/Artifact/Verification ownership, secondary Work ledger, custom client-facing gateway, another scheduler, unconditional multi-account rotation, or unapproved browser/remote MCP deployment.

## Research TODO / handoff

- [ ] M0: Pin and review actual V1 source (or declare unavailable) with a V1 `path:line` comparison.
- [ ] M0: Record provider-specific policy/permission decisions and official SDK/CLI capabilities.
- [ ] M0: Inventory whether System's existing `WorkerPort` and host Profile already cover every proposed seam.
- [ ] M1: Select **one** official API path for a minimal, opt-in `produces:text` Worker fixture.
- [ ] M1: If justified, qualify AGX Gemini MCP vs AGX OpenAI-compatible gateway on the **same** Gemini account without trusting synthesized tool calls.
- [ ] M2: Run paired tasks and failures on real Host; capture verified results and operator cost.
- [ ] M3: Decide adopt/defer per provider and per feature; update owning package README and ADR only if evidence changes behavior.

**Relationship to existing work.** This narrows [RES-0007](RES-0007-official-research-runtime-benchmark.md) to explicit ChatGPT/Gemini transport candidates; it follows [RES-0004](RES-0004-protocols-and-package-boundaries.md) and [ADR-0006](../decisions/ADR-0006-replaceable-worker-runtimes.md). It does not supersede either, or amend System's current product requirements.
