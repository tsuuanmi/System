---
id: RES-0052
type: research
status: active
date: 2026-12-12
summary: Agent Client Protocol, the headless interfaces of the agent CLIs, A2A, OpenTelemetry GenAI conventions and Linux sandbox and resource-control options, measured on System's machine where possible, with eleven ranked proposals.
related: [RES-0022, RES-0044, RES-0045, RES-0048]
---

# Protocols, telemetry and sandbox standards System could reuse (2026-12-12)

**Research as of 2026-12-12; evidence for a decision, not the decision.** Written by one research agent of the overnight review ([RES-0048](RES-0048-overnight-plugin-review-20261212.md)) from the pages it names; it ran none of the external systems. Code Anchors are of `dev` at `be185aa4`.

Scope: ACP, vendor headless interfaces, A2A/AG-UI, OpenTelemetry, Linux sandboxing, scheduling.
Method: upstream pages read with WebFetch/WebSearch on 2026-12-12; local facts from commands run on this machine
(Linux 5.4, Ubuntu, systemd 245, bubblewrap 0.4.0, claude 2.1.345, codex 0.171.0). "Upstream documents" = their
description, not something I ran. Not read: Codex `[otel]` reference page, Amp docs, Goose exit codes (official),
Cursor token fields, the GenAI "inference token metrics" page. Those are "unknown" below.
Not repeated: RES-0044/0045 (MCP Tasks adapter conditional, OTel `_meta` trace linkage as PR-E), RES-0025 (ACP and A2A one-liners:
"prefer protocol spike to bespoke parser", "only at a remote agent boundary"), RES-0022 (ACP adapters exist in DSH's ecosystem).

## What System does today (anchors)

- Vendor text is read by regex at one boundary. `packages/runtime-cli/src/vendor-text.ts:17`:
  `const SIGNED_OUT =` ... `/authentication (?:failed|required)|verification required|not eligible for antigravity|not (?:logged|signed) in|please run \/login|invalid api key|oauth token ...`.
  AGENTS.md "No petty failures" lists five regex exceptions; vendor CLI text is not among them (the file's header calls it
  "THE VENDOR-TEXT EXCEPTION" and points to adapters/README.md). That is a P2 rule gap: either add the exception to AGENTS.md
  or shrink the file.
- Claude Code: typed status already used. `claude-code.ts:161`: `else if (status === 401) return { failure: { kind: 'signed-out', cause: 'http-401' } }`,
  with fallback `vendorFailure(String(result.result ?? result.subtype ?? ''))`.
- Codex: typed already. `codex.ts:120`: `if (code === 'unauthorized' || status === 401) return { kind: 'signed-out', cause: code ?? 'http-401' }`.
- Antigravity: `antigravity.ts:79`: `if (status === 'UNAUTHENTICATED') return { kind: 'signed-out', cause: status }`.
- Cost: only Claude reports it. `claude-code.ts:95`: `cost: price(r.total_cost_usd)`. Codex usage has tokens only
  (`codex.ts:95`: `source: \`codex turn.completed usage over ${turns} turn(s) ...\``, no cost key); Antigravity likewise
  (`antigravity.ts:116`). `packages/work/src/usage.ts:21`: `usage.costUsd === undefined ? 'the Runtime reported no cost'`; `facts.ts:31` marks the Work `costKnown=false`.
- `load` is inferred, not measured. `packages/verifiers/src/check-plan.ts:114`: `cause: 'load'` is set when the check fails on the change, fails on
  the base, fails again on a re-run, and the base fails again. No CPU, memory or IO figure is recorded.
  Also `packages/runtime-cli/src/agent.ts:219`: `fields: { kind: 'load', cause: 'sandbox-layer' }` (sandbox refused).
- No `TRACEPARENT`, no OTLP anywhere in `packages/*/src` (grep). Codex's quota reader already uses `codex app-server`
  (`quota/codex.ts:1`: "`codex app-server`'s `account/rateLimits/read`"), so Codex app-server is not new to System.
- Sandbox: `packages/attempt/src/sandbox.ts:25`: `The network is kept.` (file and credential isolation only, no egress limit).
- No `systemd-run`, `nice`, `ionice`, PSI or jobserver use (grep).

## 1. ACP (Agent Client Protocol)

Sources: https://agentclientprotocol.com/overview/introduction, /overview/agents, https://github.com/agentclientprotocol/agent-client-protocol/releases,
https://agentclientprotocol.com/rfds/session-usage (all read 2026-12-12).

- What it is: JSON-RPC over stdio for local agents (HTTP/WebSocket for remote, "work in progress"), reuses MCP JSON types, adds
  coding-UX types such as diffs.
- Who speaks it (upstream list): native launch commands for `gemini --acp`, `opencode acp`, `copilot --acp --stdio`, `kimi acp`,
  `kiro-cli acp`, `junie --acp true`, `auggie --acp`, `openhands acp`, `vibe-acp`, `hermes acp`, `qoder --acp`; adapters for
  Claude (`claude-agent-acp`, wraps the Agent SDK) and Codex (`codex-acp`); Goose, Cursor, Cline, Qwen Code, Factory Droid listed as compatible
  without a command on that page. Antigravity (`agy`) is not on the list I read.
- Versioning: schema v1.38.0 "Latest" on 11 Dec 2026, v2.0.0-beta.7 the same day; Rust crate 1.25.0. Very fast release rate
  (four schema releases in five days) and many features still "unstable".
- Usage: `usage_update` (stable, RFD completed 2026-06-05) carries `used` and `size` of the context window and an optional
  `cost {amount, currency}`; cost is optional "because not all agents track it". Per-turn token usage (the End-Turn Token Usage RFD) is still Draft.
  `quota/status` and `quota/status_update` are unstable (v1.36.0). Authentication status was stabilised in v1.36.0 (release note, details not read).
  A Cursor forum report says cursor-agent acp sends no usage at all (user report, not official).
- What it does not give: input/output/cache-read/cache-creation token split per run, a result schema, exit codes, a structured final
  answer, budgets. Those are what System's `Parsed.usage` needs.
- Verdict: ACP cannot replace the three parsers. It would lose the cache split and Claude's `total_cost_usd`/`modelUsage`, and the
  headless flags System sets (`--json-schema`, `--permission-mode`, `--disallowedTools`, `--add-dir`) have no ACP equivalent
  I read. It is useful for the next Runtime (Gemini CLI, OpenCode, Goose) so System does not write a fourth parser. See P7.

## 2. Headless interfaces (upstream documents)

| CLI | Machine events | Exit / error | Usage and cost | Signed-out without English | Resume |
|---|---|---|---|---|---|
| Claude Code 2.1.345 | `--output-format stream-json --verbose`; `system/init` (has `capabilities` array, `plugin_errors`, `mcp_server_errors`), `system/api_retry`, `result`, `permission_denials` | 0 ok, non-zero on failure; SIGTERM gives 143 | `result` has `total_cost_usd` and per-model breakdown (client-side estimate); cumulative over `--resume` | `system/api_retry.error` enum includes `authentication_failed`, `oauth_org_not_allowed`, `account_on_hold`, `billing_error`, `rate_limit`; `claude auth status` prints JSON (`loggedIn`, `authMethod`, `apiProvider`) and exits 0/1 (ran it here: `loggedIn: true`) | `--resume <id>`, `--continue`, `--fork-session`; `--no-session-persistence`; `--max-budget-usd` |
| Codex 0.171.0 | `exec --json`: `thread.started`, `turn.started`, `turn.completed`, `turn.failed`, `item.*`, `error` | `codex login status` exits 1 when signed out (ran it here: printed "Not logged in", rc=1); `exec` exit codes not documented on the page I read | `turn.completed.usage`: `input_tokens`, `cached_input_tokens`, `output_tokens`, `reasoning_output_tokens`; no cost | `codex_error_info` in events (System uses it) | `exec resume <id>`, `--ephemeral`, `--output-schema` |
| Codex app-server | JSON-RPC over stdio, WebSocket experimental; `turn/start`, `turn/steer`, `turn/interrupt`, `item/permissions/requestApproval`; `generate-json-schema`; overload error -32001 | | | | System already uses it for quota |
| Gemini CLI | `--output-format stream-json`: `init`, `message`, `tool_use`, `tool_result`, `error`, `result` with per-model token breakdown | 0, 1, 42 (input error), 53 (turn limit) | `stats` in JSON output (field names not on the page) | not documented on the page; `gemini --acp` exists | not documented there |
| OpenCode | `opencode serve`: HTTP API, OpenAPI 3.1 at `/docs/openapi.json`, durable event log `GET /api/experimental/session/{id}/log?after=N&follow=true`; also `opencode acp` | 401 on routes | not read | pairing-code auth | sessions are server-side |
| Goose | `goose run --output-format json|stream-json`, recipes | third-party mirror lists 0/1/2/3, official list not found | not read | not read | `--no-session` exists |
| Cursor CLI | `-p --output-format stream-json`, `--stream-partial-output`; ends with a `result` event | not read | no official token field found | not read | not read |
| Amp | not found | | | | |

Sources: https://code.claude.com/docs/en/headless, https://code.claude.com/docs/en/cli-reference, https://learn.chatgpt.com/docs/non-interactive-mode,
https://learn.chatgpt.com/docs/app-server, https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/headless.md, https://opencode.ai/docs/server/,
https://cursor.com/docs/cli/reference/output-format (search result only), Goose man page via search. All 2026-12-12.

Finding: the typed signals System does not yet use are `claude auth status` (JSON plus exit code), `codex login status` (exit code), and
Claude's `system/api_retry.error` enum. Neither `auth status` call appears in `packages/*/src` (grep for `'auth'`, `login', 'status'`).

## 3. A2A, AG-UI, MCP tasks

- A2A spec page (https://a2a-protocol.org/latest/specification/, 2026-12-12): version 1.0.0; Task states `SUBMITTED`, `WORKING`, `INPUT_REQUIRED`,
  `AUTH_REQUIRED`, `COMPLETED`, `FAILED`, `CANCELED`, `REJECTED`; results "SHOULD BE returned using Artifacts" made of Parts; AgentCard;
  JSON-RPC, gRPC and HTTP+JSON bindings; SSE-style streaming and webhook push; `A2A-Version` header. The page mentions the Agentic AI
  Foundation; I could not confirm "Linux Foundation" from it.
- AG-UI (https://docs.ag-ui.com/introduction): agent to user-facing app event stream; not relevant to a control plane with no UI of its own.
- Mapping to Work: SUBMITTED/WORKING = admitted/running; INPUT_REQUIRED/AUTH_REQUIRED = approval hold / signed-out hold;
  COMPLETED/FAILED/CANCELED = terminal; REJECTED = refused at admission. A2A Artifacts are Parts, not content-addressed; System
  Artifact IDs (`sha256:`) would go in a `file` or `data` part by reference.
- Cost to expose a Work as an A2A Task: a second server surface (AgentCard, auth, streaming, push), new tests, new threat model.
  As an MCP Task it is already scoped by RES-0044 (thin adapter on the existing Work engine, only when an external client needs it).
  The extra cost of A2A over the MCP Task adapter is mostly the AgentCard and webhook push. Recommendation: do the MCP Task
  adapter first if anyone asks; A2A only for a named remote agent (P11, deferred). No Item exists for either.

## 4. Telemetry

Sources: https://code.claude.com/docs/en/monitoring-usage; https://github.com/open-telemetry/semantic-conventions-genai (the GenAI conventions
moved there; the old page on opentelemetry.io is a redirect notice); .../docs/gen-ai/gen-ai-agent-spans.md; https://opentelemetry.io/docs/specs/semconv/cicd/cicd-spans/;
https://langfuse.com/docs/opentelemetry/overview and https://arize.com/docs/phoenix/release-notes/05-2026/05-15-2026-otel-semconv-conversion (search snippets). 2026-12-12.

- GenAI agent spans (Development status): `invoke_agent` (LLM drives), `invoke_workflow` (application drives control flow), `plan`,
  `create_agent`; span name `{gen_ai.operation.name} {gen_ai.agent.name}`; `gen_ai.usage.input_tokens` (should include cached) and
  `gen_ai.usage.output_tokens` are Recommended on invoke_agent; `gen_ai.agent.name` low cardinality; `gen_ai.conversation.id` only if one
  exists; `error.type` is Stable. `invoke_workflow` fits a Work (System decides the flow, not an LLM).
- CI/CD conventions (Release Candidate): pipeline run span (`cicd.pipeline.result`: success, failure, error, cancellation, skip, timeout) and
  pipeline task run span (`cicd.pipeline.task.name`, `.run.id`, `.run.result`). Fit Work and Step.
- Claude Code exports OTLP (upstream documents): metrics `claude_code.cost.usage`, `claude_code.token.usage` (type input/output/cacheRead/cacheCreation);
  log events `api_request` with `cost_usd`, tokens, `request_id`; traces in beta (`CLAUDE_CODE_ENHANCED_TELEMETRY_BETA=1`,
  `OTEL_TRACES_EXPORTER=otlp`): `claude_code.interaction` > `llm_request`, `tool`. Only five attributes follow GenAI names (`gen_ai.system`,
  `gen_ai.request.model`, `gen_ai.response.id`, ...); usage uses its own names. Important: "In Agent SDK and `claude -p` sessions,
  Claude Code reads `TRACEPARENT` and `TRACESTATE` from its environment, so its spans nest under the caller's trace."
- Codex: has an `[otel]` table in `config.toml` with `exporter`, `trace_exporter`, `metrics_exporter` (search snippets from third parties that
  disagree on syntax; the official reference was not read: unknown).
- Backends: Langfuse takes OTLP over HTTP/protobuf at `/api/public/otel` (no gRPC), turns spans with `gen_ai.*` attributes into generations,
  and by default keeps only LLM-relevant spans. Phoenix (arize-phoenix 15.10+) converts `gen_ai.*` to OpenInference on arrival, so System does not need to emit OpenInference.
- Design sketch (no store change): an optional `telemetry-otlp` plugin reads Work events (the same stream as `work_events`/`work_trace`) and
  emits: trace id = first 16 bytes of sha256(workId) (deterministic, replayable); Work span `invoke_workflow <workflow>` with `cicd.pipeline.result`
  mapped from the Work's end state; Step span `cicd.pipeline.task.run` child; Attempt span `invoke_agent <runtime>` with `gen_ai.usage.input_tokens`,
  `gen_ai.usage.output_tokens`, `gen_ai.usage.cache_read.input_tokens` (example name on the spec page, not in its tables), System-own `system.cost_usd`,
  `system.cost_estimated`, `system.account` (ref only), `error.type` = failure kind (`quota`, `signed-out`...). Redact like attempt/redact.ts. Export is
  fire-and-forget; the store remains the source of truth. Pin the semconv version in config because GenAI names are Development.

## 5. Sandbox on this machine (facts run here)

- Kernel 5.4: `/sys/kernel/security/lsm` = `lockdown,capability,yama,apparmor`. No Landlock (needs 5.13). Codex's Landlock path and anything
  Landlock-only is out. seccomp is available (kernel feature since 3.5; bubblewrap and srt use it).
- bubblewrap 0.4.0 installed; `kernel.unprivileged_userns_clone = 1`, `user.max_user_namespaces = 4126625`: unprivileged bwrap works here. System already
  confines through DSH (`sandbox.ts` header: "DSH's Sandbox (`ctx.sandbox.confine`)"; agent.ts maps a refusal to `load/sandbox-layer`).
- Anthropic sandbox-runtime `srt` (https://github.com/anthropic-experimental/sandbox-runtime, 2026-12-12): bubblewrap + seccomp (blocks Unix sockets and nested
  user namespaces) + removal of the network namespace with host-side HTTP/SOCKS proxies reached over Unix sockets via `socat` (installed here at
  /usr/bin/socat); domain allow/deny list, resolved-address check drops loopback/private/metadata addresses; needs bwrap 0.4.0+ (0.5.0+ to deny
  non-regular files; this machine has exactly 0.4.0), `socat`, `ripgrep` (present). Startup cost: not published; deny-glob scan runs at wrap time. Unknown, must be measured.
- gVisor/Firecracker/microVM: need either root-installed runtime or KVM; no evidence either is available to an unprivileged user here (not checked). Not proposed.
- Per-attempt cost: bwrap start is milliseconds-scale in general, but I did not measure it; System's attempts run minutes, so the cost is not the issue.
  The gap is network: today an attempt can send any data anywhere.

## 6. Scheduling facts (run here)

- cgroup layout is hybrid: `/sys/fs/cgroup` is tmpfs with v1 controllers plus `cgroup2` at `/sys/fs/cgroup/unified`; `unified/cgroup.controllers` is empty.
  `systemd-run --user --scope -p CPUShares=512 -p MemoryLimit=1G bash -c 'cat /proc/self/cgroup'` placed the process in
  `1:name=systemd:/user.slice/.../run-u320320.scope` but `11:cpu,cpuacct:/user.slice` and `12:memory:/user.slice/user-1013.slice/user@1013.service`: the scope got no
  cpu or memory cgroup of its own. So CPUWeight, IOWeight and MemoryMax set through `systemd-run --user` are not enforced on this machine
  (needs `systemd.unified_cgroup_hierarchy=1` and a reboot, or system-level units, i.e. root). Upstream man page does not state the cgroup v2 requirement
  (https://www.freedesktop.org/software/systemd/man/latest/systemd-run.html), so this is my measurement, not a quote.
- The machine has 256 CPUs, `/proc/loadavg` = `96.50 90.31 84.39`, `/proc/pressure/cpu` `some avg10=0.00`, io/memory `avg10=0.00`. PSI exists on 5.4.
  So at the moment of reading, the machine was not CPU-starved despite load 96. A "load" failure may therefore be memory, IO, port/lock or timing, not CPU. Unproven: I have no failing
  Work to correlate.
- `nice` and `ionice` work without cgroups. GNU make jobserver (https://www.gnu.org/software/make/manual/html_node/POSIX-Jobserver.html): `fifo:PATH` since make 4.4,
  Cargo's jobserver client understands it; I found no evidence that pnpm or Vitest do. One sccache report of a hang with fifo style.
- Systemd service side: `Type=notify`/watchdog for the Host not investigated (the Host already runs under `systemctl --user` per memory notes).

## Ranked proposals

Each fits one Work of about an hour unless noted. "First failing test" names the test that fails before the change.

### P1-a. Measure `load` before fixing it: record pressure and load at check start and end
- Answers: 23 `load` failures (repository-policy 11, dependency-policy 5, docs 4, smoke-full 2) whose class is inferred (check-plan.ts:114).
- Standard: Linux PSI (`/proc/pressure/{cpu,io,memory}`, kernel ABI format: an allowed exception) and `/proc/loadavg`.
- Change inside: `packages/verifiers` (check runner evidence), no new package.
- Files: `packages/verifiers/src/check-plan.ts`, `checks.ts`, a small `pressure.ts` reader, test beside them.
- First failing test: a check result's evidence contains `{cpuSomeAvg10, ioSomeAvg10, memSomeAvg10, loadavg1}` from an injected reader; with the reader returning high pressure the
  `inconclusive/load` reason names it.
- Cost: low; reading three files per check. Decide P1-b/c after a week of data.

### P1-b. Admission gate on pressure plus `nice`/`ionice` for checks (not systemd properties)
- Answers: `load` failures if P1-a shows pressure. Reason not to use `systemd-run -p CPUWeight`: not enforced here (section 6).
- Standard: PSI plus POSIX nice/ionice. The threshold and wait come from config (AGENTS.md: "every remaining bound is a wide backstop read from config"; wait while PSI falls, stall judged by no progress).
- Change inside: `packages/verifiers` check spawn and `packages/work` check scheduling; config field next to existing check settings.
- First failing test: with an injected reader at `some avg10=90` the runner does not start a check until the reader drops, and then starts it with argv prefixed `nice -n 10 ionice -c2 -n7`.
- Cost: low; risk of starving checks if threshold is wrong, hence wide default and a "no progress" rule.

### P1-c. Pre-attempt sign-in probe by exit code and JSON, vendor text as last resort
- Answers: 4 `signed-out`; AGENTS.md rule "No regex over English text" vs `vendor-text.ts:17`.
- Standard: CLI exit codes and JSON (`claude auth status`: JSON `loggedIn`, exit 0/1; `codex login status`: exit 1 when signed out, ran here), Claude's documented `system/api_retry.error` enum (`authentication_failed`, `oauth_org_not_allowed`, `account_on_hold`, `billing_error`).
- Change inside: `packages/runtime-cli` adapters (claude-code.ts, codex.ts) and `service.ts` status; shrink `SIGNED_OUT` to Antigravity only, or keep it as fallback but never as first reader.
- First failing test: a Claude stream whose result has no `api_error_status` and whose `system/api_retry` event has `error: 'authentication_failed'` with unfamiliar message text classes `signed-out` (today it classes `unknown` unless the English matches); a second test for the status probe `{loggedIn:false}` exit 1.
- Caveat: `claude auth status` reports configured credentials, not that the token still works (a `setup-token` token's "no plan limits" case is already noted at runtime-cli/index.ts:181). Keep the attempt-time signal as the proof.
- Cost: low. Also fixes the AGENTS.md exception list by shrinking use of it.

### P1-d. Unknown cost for Codex and Antigravity Works: an estimate from tokens and a configured rate table
- Answers: "unknown cost for half the Works"; `costKnown=false` whenever Codex or Antigravity ran (`facts.ts:31`).
- Standard: none exists for price tables; ACP itself leaves cost optional. Use the vendor's token fields (Codex `input_tokens`, `cached_input_tokens`, `output_tokens`, `reasoning_output_tokens`) times rates the operator puts in config per model. I did not read LiteLLM's price JSON; do not copy it without checking its licence and freshness.
- Change inside: `packages/runtime-cli` (adapter fills `costUsd` plus `costEstimated: true`) and `packages/work/src/usage.ts` (report estimated and reported separately, because Claude's figure is also a "client-side estimate" per upstream).
- First failing test: a Codex `turn.completed` fixture with rates configured gives `usage.costUsd` equal to the hand-computed value and `source` containing "estimated"; with no rate configured the gap text stays "the Runtime reported no cost".
- Cost: low-medium; the rate table is operator data and goes stale (record the table version in `source`). Does not change stored schema if `costEstimated` is optional (check the Escaped defect (a): previous release must read the record; an extra optional key keeps N-1 reads working, but test it).

### P2-a. Inject `TRACEPARENT` into the Attempt environment
- Answers: nothing broken; it is the cheapest way to get vendor traces under System's id and needs no exporter. Upstream documents say `claude -p` reads `TRACEPARENT`/`TRACESTATE`, and Bash subprocesses inherit it.
- Standard: W3C Trace Context.
- Change inside: `packages/attempt` or `packages/runtime-cli` `baseEnv` (claude-code.ts `env: { ...baseEnv(ws), ...}`), plus passing `OTEL_*` variables through only when the operator configures them.
- First failing test: the invocation env contains `TRACEPARENT` matching `00-<32 hex>-<16 hex>-01`, with trace id derived from the Work id (same as the P2-b exporter would use).
- Cost: tiny. Risk: `OTEL_*` passthrough must go through the existing secret redaction and the sandbox environment allowlist; headers may carry tokens.

### P2-b. Optional `telemetry-otlp` plugin: Work events to OTLP traces
- Standard: OpenTelemetry (OTLP/HTTP protobuf), GenAI agent spans (`invoke_workflow`, `invoke_agent`), CI/CD conventions (RC). See section 4 for the mapping. Works with Langfuse and Phoenix without OpenInference.
- New optional DSH plugin row, off unless enabled in the composition (DSH has an `otel` seam, RES-0022: "`otel` (sends nothing by itself)"; reuse it rather than a second OTel SDK, check before building).
- Files: new `packages/telemetry-otlp/`, `packages/bundle/cordis.patch.yml` entry (disabled), reads the Work event stream through the existing host client.
- First failing test: given a recorded Work with two Steps and three Attempts, the exporter produces one trace with 1 + 2 + 3 spans, parent links correct, `gen_ai.usage.input_tokens` on Attempt spans, `error.type` on the failed one, and the same trace id on a second run (replay determinism).
- Cost: medium (more than one hour; split: mapping function and test first, transport second). Needs the "use before expansion" justification: today's pain is "read Works failing under load", and P1-a gives that without OTel. Rank below P1 for that reason.

### P3-a. ACP probe Runtime for new vendors (spike, then optional adapter)
- Standard: Agent Client Protocol (schema v1.38.0), for Gemini CLI (`gemini --acp`), OpenCode (`opencode acp`), Goose.
- Do not replace the three existing parsers (no stable per-turn input/output/cache split; cost optional; no structured final result).
- First Work: a script in `packages/testing` that starts `gemini --acp` (or `opencode acp`), sends `initialize`, prints `authMethods` and whether a `usage_update` with `cost` arrives for one prompt. If `usage_update` has no `cost` and no per-turn tokens, an ACP Runtime is a Worker without usage (usageGap), and should wait.
- Cost: spike small; adapter large and the protocol moves weekly (v2 beta).

### P3-b. Egress allowlist for read-only steps and checks (sandbox-runtime pattern)
- Answers: a Worker or injected prompt can exfiltrate anything it can read; the sandbox keeps the network (`sandbox.ts:25`).
- Standard: bubblewrap `--unshare-net` plus a host-side allowlist proxy over a Unix socket (what `srt` does); `socat` present, bwrap 0.4.0 ok, userns on. Landlock is unavailable (kernel 5.4).
- Where: confinement is DSH's (`ctx.sandbox.confine`); System only builds the policy. Whether DSH exposes a network mode: unknown, I did not read DSH. Likely a DSH Discussion first (memory: DSH takes Discussions only).
- First failing test (System side): `sandbox.ts` policy builder given `network: {allow: ['api.anthropic.com']}` emits a policy with network off and that allowlist; today the field does not exist.
- Cost: high; agent CLIs need their vendor hosts (Claude, Codex, Antigravity auth hosts) and the allowlist is operator data. Worth it first for `repo.read` steps and checks (no network needed for most).

### P3-c. Claude `--max-budget-usd` as a vendor-side backstop
- Standard: vendor flag (print mode only; checked against the client-side estimate). Maps `attemptBudget` (tokens and minutes today, `runtime-cli/index.ts:69`) to a dollar cap per Claude attempt.
- First failing test: `invocation()` argv contains `--max-budget-usd <n>` when the Account sets `attemptBudget.usd`. Cost: tiny, but it adds a unit the budget does not have; only do it if a runaway attempt was actually seen.

### P3-d. Cargo-visible jobserver for parallel checks
- Standard: GNU make POSIX jobserver (`fifo:PATH`). Answers `change:rust-test` 7 only if parallel Cargo builds contend; unproven. Cargo honors it; pnpm/Vitest unknown. Defer until P1-a shows CPU pressure during rust-test.

### P3-e (deferred). A2A Task facade
- See section 3. No named remote agent asks for it; RES-0025 already says "only at a remote agent boundary with a proven need". Do the MCP Task adapter (RES-0044) first when a client needs it.

## What is not worth doing (from this research)
- Landlock (kernel 5.4), gVisor/Firecracker (no root, no evidence of KVM), cgroup properties via `systemd-run --user` (not enforced on this hybrid cgroup layout), AG-UI (UI protocol), replacing parsers with ACP.

## Open questions for the operator
- Is a reboot with `systemd.unified_cgroup_hierarchy=1` acceptable? It would make `systemd-run --user -p CPUWeight/MemoryMax/IOWeight` real; until then P1-b uses PSI plus nice.
- Which Work records have `failure.kind=load` with their check names? P1-a needs only new data, but the 23 existing ones could be correlated with host metrics if the Host logs any.
