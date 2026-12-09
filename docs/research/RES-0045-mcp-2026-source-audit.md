---
id: RES-0045
type: research
status: active
date: 2026-12-09
summary: "Source-anchored audit of System's MCP package against 2026-07-28: SDK 1.32.2 on stdio, the front's initialize replay, compatibility risks, migration options and a test matrix (pull request #1027)."
related: [RES-0044, ADR-0034]
---

# MCP 2026: source-anchored compatibility audit and migration design

Research snapshot: `main@f1ae7493d049285c1efc885d27ef2479dc3beeaf` (2026-12-09). This is a static source review, **not** a runtime conformance result.

> **Decided by [ADR-0034](../decisions/ADR-0034-mcp-is-the-2026-07-28-era-on-sdk-v2.md) (2026-12-09):** SDK v2 (`@modelcontextprotocol/server` 2.5.0) is stable and implements 2026-07-28; System serves the 2026 era only, with no 2025 fallback. The open questions below are kept as the research record; the measured client behaviour is in the ADR.

## Confirmed source inventory

| Path | Observed code/contract | Consequence |
|---|---|---|
| [packages/mcp/package.json](../../packages/mcp/package.json) | `@modelcontextprotocol/sdk: 1.32.2` | SDK major-version migration required for 2026 support; verify upstream supported SDK matrix before selecting version |
| [packages/mcp/src/mcp.ts](../../packages/mcp/src/mcp.ts) | `Server` from `sdk/server/index.js`, `StdioServerTransport`; handlers for tools, resources, read, subscribe, unsubscribe | MCP 2025-era surface; inspect remaining lines and tests before claiming exact compatibility |
| [packages/mcp/bin/mcp-front.mjs](../../packages/mcp/bin/mcp-front.mjs) | Stores and replays `initialize` and `notifications/initialized`; forwards pending JSON-RPC requests after child swap | Modern handshake-free requests require version-aware front; pending replay safety is critical |
| [scripts/mcp-probe.mjs](../../scripts/mcp-probe.mjs) | Sends initialize, initialized, tools/list | Existing smoke test validates legacy MCP only |
| [packages/mcp/README.md](../../packages/mcp/README.md) | stdio MCP thin Host client, dynamic caller-authority tools, work resources, update recovery | Preserve Host authority, tool parity, bounded outputs and stable front behavior |
| [packages/mcp/tests/mcp.test.ts](../../packages/mcp/tests/mcp.test.ts) | Existing test file, inspect actual cases | Build protocol-version matrix on top of existing fixtures |
| [packages/testing/smoke/mcp-probe.test.ts](../../packages/testing/smoke/mcp-probe.test.ts) | Smoke probe test | Add modern probe, do not delete legacy regression |
| [packages/cli/tests/mcp-schema.test.ts](../../packages/cli/tests/mcp-schema.test.ts) | Tool-schema parity contract referenced by package README | Preserve CLI/MCP operation parity |

## Findings with evidence confidence

**Confirmed:** current MCP package uses SDK 1.32.2, stdio, legacy handshake, Host-mediated tool authority, Work resources and commandId-based retry handling (source + README). **Likely compatibility gap, not proven by runtime:** no `server/discover` implementation found in repository code search; no evidence yet of `resultType`/modern per-request metadata. **Unverified:** exact SDK 2.x migration API, remote HTTP deployment needs, 2026 client interoperability, conformance results, and whether existing runtime already supports dual protocol elsewhere.

## Upstream corrections to initial research

1. Tasks capability **is required** for a server to return task handles. Official Tasks extension says servers only return handles to clients declaring `io.modelcontextprotocol/tasks`; otherwise return normal result or `-32021`. This supersedes ambiguous wording in the core changelog and the initial study. See [extension overview](https://github.com/modelcontextprotocol/ext-tasks/blob/main/index.md) and [SEP-2663](https://github.com/modelcontextprotocol/ext-tasks/blob/main/seps/2663-tasks-extension.md).
2. `server/discover`: **server MUST**, **client MAY**; client compatibility probes on stdio are recommended. [Discovery specification](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/specification/2026-07-28/server/discover.mdx).
3. `ext-events` repository explicitly identifies itself as **experimental incubation**; its Events extension is **Beta**, not stable core. [Working group](https://github.com/modelcontextprotocol/ext-events).
4. Modern stateless wire transport does not imply System should discard its persistent Work records, Host socket or legacy stdio front. Distinguish *MCP session state* from *application durable state*.

## Architecture options

### Option A — in-place SDK upgrade and rewrite front
Pros: one MCP package. Cons: breaks existing clients and restart/session assumptions; high regression risk. **Do not select without test matrix.**

### Option B — version-aware protocol adapter (preferred hypothesis)
Keep one Host-facing operation/authorization contract; isolate legacy MCP handshake/replay behavior from modern request metadata/discovery/notifications behavior. The front selects behavior by observed protocol version and keeps outstanding calls bounded. Prefer upstream SDK primitives rather than custom JSON-RPC decoding. Ensure no second work engine, verifier or plugin host.

### Option C — defer 2026 migration
Reasonable if actual consumers are legacy stdio and no modern interoperability demand exists. Keep research, security regression tests and explicit trigger for upgrade. Compare against stable-release scope.

## Front replay safety audit

Current front tracks unanswered requests by JSON-RPC ID and forwards them to a restarted child. Host client uses command IDs to deduplicate repeatable writes. Agent must trace exact command ID generation, persistence, receipt and retry across child/release restart, and identify any request that can be re-executed without idempotency protection. Separate:
- read-only request;
- write with durable commandId receipt;
- write with generated ID lost on restart;
- interrupted long-running tool call;
- unknown method/notification;
- duplicate request ID from client;
- update between two releases with different tool catalogs.

**Invariant:** no external side effect is blindly replayed. If outcome is unknown, return a recoverable status and reconcile with Host instead of repeating a non-idempotent operation.

## Migration compatibility test matrix

| Client | Server | Expected test |
|---|---|---|
| Legacy 2025-era stdio | Current SDK 1.x | Existing initialize, list, call, resource, subscription, update |
| Modern 2026 stdio | Modern adapter | server/discover, per-request _meta, resultType, tools, resources |
| Modern 2026 stdio | Legacy-only server | Discover probe and explicit documented fallback |
| Legacy client | Modern dual-support server | Legacy handshake remains functional or explicit compatibility error |
| Modern client with Tasks capability | Tasks adapter | task create/get/update/cancel; durable handle |
| Modern client without Tasks capability | Tasks adapter | regular result or -32021, never unsolicited task |
| Modern client with MRTR | MRTR adapter | input_required, retry, inputResponses, expiry |
| All combinations | Host restart/update | no lost Work, no unsafe replay, bounded recovery |

Test discovery supportedVersions, version mismatch (-32022), required resultType, legacy missing resultType fallback, schema validation, cancellation races, unauthorized task IDs, cache invalidation and subscription lifecycle.

## Research and measurement protocol

1. Record SDK version and supported protocol versions from lockfile and runtime; pin exact upstream tag/commit for every normative claim.
2. Run baseline tests and smoke probe. Collect logs without credentials.
3. Run official conformance suite against current server, then prototype modern adapter in disposable branch/worktree only after design approval.
4. Benchmark 1, 5, 10 simultaneous Works: startup time, p50/p95 tool call, RSS, reconnect success, duplicate-effect count (must be 0), tool catalog bytes, tokens consumed.
5. Trace Work→Tool→Artifact→Verifier using existing IDs; require exact-subject verification, not just valid JSON.
6. Security negatives: task ID enumeration, cross-caller Work access, MRTR replay, forged routing headers, private-cache exposure, untrusted tool output, OAuth issuer mix-up where remote MCP exists.
7. Record a **go/no-go** recommendation per capability with observed evidence and fallback.

## Suggested decision gates

**P0:** validate existing tests and replay safety; document SDK/protocol baseline; no runtime change.

**P1:** modern compatibility only if consumer need or stable-release blocker is demonstrated; deterministic tool catalog ordering and structured evidence outputs if measurable.

**P2:** Tasks adapter if a real external client needs asynchronous Work handles; MRTR only if approval/suspend scenario cannot be served by existing Host API.

**P3:** Events, Skills, Apps and remote OAuth unless current product use cases demand them.

## Definition of done for this research PR

- [ ] All MCP source paths, tests and versions cited with commit anchors
- [ ] Normative requirements vs experimental extensions separated
- [ ] Existing/partial/missing/unknown gap matrix backed by code and tests
- [ ] Replay safety and Host authority invariants documented
- [ ] SDK migration/dual protocol alternatives evaluated
- [ ] Two use-case pilots and 10-Work benchmark plan defined
- [ ] No speculative package or runtime implementation introduced
- [ ] Follow-up work decomposed into bounded Items with exact anchors and tests

## Sources

- [Official MCP 2026 release](https://blog.modelcontextprotocol.io/posts/2026-07-28/)
- [Normative changelog](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/specification/2026-07-28/changelog.mdx)
- [Discovery](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/specification/2026-07-28/server/discover.mdx)
- [Tasks extension](https://github.com/modelcontextprotocol/ext-tasks/blob/main/index.md)
- [Tasks SEP](https://github.com/modelcontextprotocol/ext-tasks/blob/main/seps/2663-tasks-extension.md)
- [Events WG](https://github.com/modelcontextprotocol/ext-events)
