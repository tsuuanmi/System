---
id: RES-0008
type: research
status: active
created: 2026-12-19
summary: Evaluate T3 Code thread continuity, exact-context review and client freshness without adding another System control plane
related: [RES-0009, RES-0011, architecture/system-architecture, governance/documentation]
---

# T3 Code Evaluation

**Recommendation:** Make the first read of a Work show the current owner, what is blocking progress, and the exact Artifact and Verdict. Let the caller own the conversational thread. Do not adopt T3 Code's thread store, runtime, user interface, or relay to achieve that.

**Evidence.** Read the public [T3 Code snapshot](https://github.com/pingdotgg/t3code/commit/c9b87b7616439cdaecd59f7b09f38e24559ede46) and source at that commit. Documentation describes product contracts; inspected code establishes a mechanism exists, not its latency, portability or correctness under fault. No live T3 Code instance, provider, device or System runtime was exercised. Everything below is a recommendation or an experiment, not a claim that System implements it.

## Adoption decisions

| Area | T3 Code at the pin | Judgment for System |
| --- | --- | --- |
| Threads and settlement | A [thread and provider session](https://github.com/pingdotgg/t3code/blob/c9b87b7616439cdaecd59f7b09f38e24559ede46/docs/internals/00_glossary.md#L10-L42) are separate. [Turn completion](https://github.com/pingdotgg/t3code/blob/c9b87b7616439cdaecd59f7b09f38e24559ede46/docs/internals/01_architecture.md#L50-L66) precedes checkpoint settlement; the server owns settlement status. | **Adopt the distinction.** Conversation, execution, verification and delivery have separate states. Report who can act and on what; never translate provider completion or an absent checkpoint into a passing Verdict. **Do not adopt** the thread database as an execution record. |
| Durable state and restart | The [architecture](https://github.com/pingdotgg/t3code/blob/c9b87b7616439cdaecd59f7b09f38e24559ede46/docs/internals/01_architecture.md#L30-L48) describes transactional events, projections, receipts and an outbox; the [EventSink](https://github.com/pingdotgg/t3code/blob/c9b87b7616439cdaecd59f7b09f38e24559ede46/apps/server/src/orchestration-v2/EventSink.ts#L365-L413) orders commit and publication. The bounded retained log cannot rebuild every projection. | **Adapt** the separation between command acknowledgement and observed effects, plus the rule for unresolved outcomes. **Do not adopt** the retention model or imply that selected projections are sufficient proof of recovery. Compare particular fault cases, not whole engines. |
| Event projections | [Connection runtime](https://github.com/pingdotgg/t3code/blob/c9b87b7616439cdaecd59f7b09f38e24559ede46/docs/internals/09_connection-runtime.md#L43-L57) separates transport health, projection freshness and intentionally partial listings; its [reconnect contract](https://github.com/pingdotgg/t3code/blob/c9b87b7616439cdaecd59f7b09f38e24559ede46/docs/internals/09_connection-runtime.md#L70-L79) commits cursors with data and does not replay mutations. [WireProjection](https://github.com/pingdotgg/t3code/blob/c9b87b7616439cdaecd59f7b09f38e24559ede46/apps/server/src/orchestration-v2/WireProjection.ts#L290-L355) compacts selected history and event bodies using UTF-8 byte limits and a visible truncation marker; this is not a guarantee about the complete page size. | **Adapt** sequence-keyed, byte-bounded reads. Mark stale and incomplete explicitly and link to full evidence. **Do not adopt** a new WebSocket service or trim the underlying evidence. |
| Permissions, accounts and devices | [Environment auth](https://github.com/pingdotgg/t3code/blob/c9b87b7616439cdaecd59f7b09f38e24559ede46/docs/internals/04_environment-auth.md#L8-L44) separates an authenticated session from method scopes. [MCP invocation policy](https://github.com/pingdotgg/t3code/blob/c9b87b7616439cdaecd59f7b09f38e24559ede46/apps/server/src/mcp/McpToolAccess.ts#L124-L177) checks write access and thread scope at dispatch. [Remote topology](https://github.com/pingdotgg/t3code/blob/c9b87b7616439cdaecd59f7b09f38e24559ede46/docs/internals/05_remote.md#L1-L18) treats different routes as paths to the same execution environment. | **Adopt** check-at-call and separate identity, route and authority. Treat read-only and expired grants explicitly. **Do not adopt** upstream grant defaults, cross-device credential copies or a T3 Connect clone; remote routing is not authorization. |
| Worktree and provider handoff | A [thread can get its own Git checkout](https://github.com/pingdotgg/t3code/blob/c9b87b7616439cdaecd59f7b09f38e24559ede46/docs/user/thread-sidebar.md#L1-L9); threads sharing a checkout share its branch. [Portable handoffs](https://github.com/pingdotgg/t3code/blob/c9b87b7616439cdaecd59f7b09f38e24559ede46/docs/user/portable-handoffs.md#L1-L20) bound conversation history and leave the new prompt intact. [Budget selection](https://github.com/pingdotgg/t3code/blob/c9b87b7616439cdaecd59f7b09f38e24559ede46/packages/provider-core/src/server/handoffBudget.ts#L300-L355) uses byte costs and represents omitted context. | **Evaluate** a minimal handoff that preserves user intent, Work/Attempt IDs, repository/base, and exact evidence references with explicit omissions. A worktree is not a security boundary. Do not carry raw history or credentials across accounts/devices by default. |
| Review and client UX | [Inline diff feedback](https://github.com/pingdotgg/t3code/blob/c9b87b7616439cdaecd59f7b09f38e24559ede46/docs/user/diffs.md#L5-L27) lets users collect comments without losing the thread. The [PR watcher](https://github.com/pingdotgg/t3code/blob/c9b87b7616439cdaecd59f7b09f38e24559ede46/apps/server/src/orchestration-v2/pullRequestWatch.ts#L55-L145) reads head SHA and checks. [Background push](https://github.com/pingdotgg/t3code/blob/c9b87b7616439cdaecd59f7b09f38e24559ede46/docs/user/mobile-notifications.md#L3-L9) requires T3 Connect and opt-in. | **Adapt** scoped feedback as quoted evidence bound to its head and exact path. **Evaluate** a held-only notice after measuring missed interventions. A cached result or notification never authorizes approval or publication. **Do not adopt** a separate client or relay for this trial. |

The pinned [root license](https://github.com/pingdotgg/t3code/blob/c9b87b7616439cdaecd59f7b09f38e24559ede46/LICENSE) is MIT (T3 Tools Inc.). That is not permission to reuse the [branding](https://github.com/pingdotgg/t3code/blob/c9b87b7616439cdaecd59f7b09f38e24559ede46/TRADEMARK.md) or hosted services; any actual code port must verify file-specific and dependency notices and retain required attribution. This report ports no code.

## First fit in System

[The existing Host fixture](https://github.com/tsuuanmi/System/blob/5cd01684036e34c843f1dd33768b4745d9e2fbe3/packages/host/tests/work.test.ts#L85-L121)
already reopens the same Work by ID from a fresh MCP caller and reads its exact
Check and Artifact evidence, with acceptance still unverified. The separate
[Host-loss fixture](https://github.com/tsuuanmi/System/blob/5cd01684036e34c843f1dd33768b4745d9e2fbe3/packages/host/tests/work.test.ts#L189-L215)
finds the Work with a lost Attempt; this is not resumption.

A later [T3 connection snapshot](https://github.com/pingdotgg/t3code/blob/ceac7e8b3d4b29384ee13721b9859e75102186a1/docs/internals/09_connection-runtime.md#L43-L88)
still distinguishes a live connection from fresh data and does not replay
mutations on reconnect. Borrow that behavior for existing Work reads, not a
second timeline. A small first test is
[Artifact paging](https://github.com/tsuuanmi/System/blob/5cd01684036e34c843f1dd33768b4745d9e2fbe3/packages/artifacts/src/index.ts#L124-L148):
with a legal byte limit smaller than the leading UTF-8 character, require a
precise error or a page that advances within the byte limit without changing
the text. This is a source-observed edge, not a production incident.

## Follow-up trial

Use a synthetic Host and caller fixture; no product surface is assumed. Baseline: reopen the same Work without the proposed projection. Candidate: one status response with Work identity, checked subject, state age, waiting reason/owner, and evidence references. Keep the trial read-only except for simulated operations. Effect and Approval
scenarios below are future fixtures, not current Development behavior.

1. **Recovery:** Disconnect after a simulated effect accepts but before the receipt arrives; restart and reopen twice with reconciliation unavailable. Both reads show the same Work and unresolved outcome with no repeated mutation. Make reconciliation available and verify it records the applied result exactly once. A lost provider process is not evidence of settlement.
2. **Stale and partial reads:** Feed duplicate/reordered events, an outdated cursor, and a multibyte over-limit entry. Do not move the cursor ahead of applied state, discard the large entry silently, or mark an unlisted Work deleted. Provide a route to full evidence. Switch the commit while the old result is cached; the old Verdict cannot qualify the new head.
3. **Authority and handoff:** Revoke a token between discovery and simulated dispatch. Deny the write. Use a separately authorized caller on a second device to reopen the same scoped Work; evidence identity stays stable and authority does not increase. A caller without that scope cannot read it. A proposed handoff keeps every required reference or reports it missing, retains an omitted-count flag for optional context, and never deletes an unconfirmed live checkout.
4. **Operator value:** Use eight paired, shuffled scenarios, including one approved-but-not-applied, one held, one verified and one stale. Proceed to a larger trial only if the candidate reduces median time to choose the correct next action, with zero wrong approvals and zero stale/unsupported passes. Eight cases are a screening threshold, not an error-rate estimate.

Stop if the test needs a new runtime, product UI or scheduler to pass. Build a small projection first; consider a pure upstream helper only after the fixture proves a gap.
