---
id: ADR-0034
type: decision
status: superseded-in-part
date: 2026-12-09
summary: "`system mcp` serves only the MCP 2026-07-28 protocol era, on the official TypeScript SDK v2; the 2025 era (initialize handshake, resources/subscribe, the front's initialize replay, the v1 SDK) is deleted with no fallback, an operator exception to the N-1 rule for the protocol era only."
related: [ADR-0033]
---

# MCP is the 2026-07-28 era on SDK v2

Status: superseded in part. Decisions not listed here still stand.

| Decision | Replaced or amended by |
|---|---|
| 3 (subscriptions are listens) | replaced by [ADR-0035](ADR-0035-system-mcp-replaces-itself-and-serves-no-resource-subscriptions.md): a listen names only `toolsListChanged` |
| 4 (the front forwards and resends) | replaced by [ADR-0035](ADR-0035-system-mcp-replaces-itself-and-serves-no-resource-subscriptions.md): no front; `system mcp` replaces itself by `execve` |

Settled by the operator on 2026-12-09 (Intent `6efb466c9e87`).

## Context

`@system/mcp` is a stdio MCP server built on `@modelcontextprotocol/sdk` 1.32.2. It speaks the 2025 protocol era:
- the `initialize` handshake;
- `resources/subscribe`;
- bare `notifications/*` lines.

The front `bin/mcp-front.mjs` keeps a session across a `system update` by replaying the session's `initialize` and
`notifications/initialized` to the new release's server.

MCP 2026-07-28 is the current specification, and the 2026 era differs from the 2025 one:
- it has no `initialize`;
- a client probes with `server/discover`, and every request carries its version in `_meta`;
- notifications reach a client only on a `subscriptions/listen` request that names what it wants (tool list changes,
  resource URIs).

The official TypeScript SDK v2 (`@modelcontextprotocol/server`, `client` and `core`, 2.5.0) is stable and implements
it. `serveStdio(…, { legacy: 'reject' })` refuses a 2025 `initialize` with -32022. Its HTTP transport is what the
official conformance suite (`@modelcontextprotocol/conformance`, `server --spec-version 2026-07-28`) tests. That suite
has no stdio mode.

The clients were measured on 2026-12-09 with a 2026-only probe server:
- **Claude Code 2.1.337** connected and called a tool. It sent `server/discover`, then `subscriptions/listen`, and
  never `initialize`.
- **Codex 0.171** sent only a 2025 `initialize`, so it was refused. No Codex on this machine has System's MCP
  configured; Codex runs as a Worker, which does not use System's MCP.

The research is in pull request #1027.

## Decision

1. **Only the 2026-07-28 era.**
   - `system mcp` is built on `@modelcontextprotocol/server` v2 and refuses the 2025 handshake.
   - Nothing of the 2025 era stays: no `@modelcontextprotocol/sdk` dependency, no `resources/subscribe` handler, no
     `initialize` replay, no fallback.
   - A test fails if `@modelcontextprotocol/sdk` is imported again.
2. **The tool contract does not change.** The tool names, input schemas, `outputSchema`, `structuredContent`,
   resource URIs, instructions and the Host authority of each call stay as they are. The protocol layer under them
   changes.
3. **Subscriptions are listens.**
   - A `subscriptions/listen` that names `system://work/<id>`, `system://items/<repo>` or
     `system://item/<repo>/<id>` in `resourceSubscriptions` watches those Works on the Host, as `resources/subscribe`
     did.
   - The end of the listen unwatches them.
   - Tool list changes reach a listen that asked for `toolsListChanged`.
4. **The front stays protocol-light and SDK-free.**
   - It forwards lines.
   - When `current` moves, it resends the requests still open, the listen among them, to the new release's server.
   - The tool list change reaches the client on that listen.
   - It replays no handshake.
5. **Verification by the standard.**
   - In tests, the conformance suite runs against the same server factory over the SDK's HTTP transport.
   - The smoke tests use `@modelcontextprotocol/client` v2 pinned to 2026-07-28 against a real Host.
6. **The exception to N-1.** AGENTS.md keeps compatibility with the previous release. The operator chose no fallback
   for the MCP protocol era. The rule still holds for System's releases and stored records. A session started before
   the install loses MCP once, until it reconnects (`/mcp`) or starts again, and the release report says so.

## Considered

- **Both eras on SDK v2** (its default `legacy: 'serve'`): this keeps Codex as a caller and spares the one reconnect.
  The operator rejected it: no legacy path remains to keep in step.
- **Defer the migration:** SDK v2 is stable and the main caller, Claude Code, already speaks 2026, so there is no
  reason to wait.
- **Our own wire protocol code:** the SDK and the conformance suite are the standard (Charter 8).

## Consequences

- Codex can be a System MCP caller again once it speaks 2026-07-28.
- The Tasks extension (a Work as an MCP task) is a later Intent. SDK v2 ships the extension mechanism but no server
  Tasks implementation, so the adapter over Work would be System's own.
