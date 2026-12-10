---
id: ADR-0035
type: decision
status: superseded-in-part
date: 2026-12-10
summary: "`system mcp` replaces itself with the new release's server by execve (no front process) and serves no resource subscriptions, only readable resources and the toolsListChanged listen (the Host's work.watch, work.unwatch and work.changed go with them); Works are not MCP tasks while no client of System follows one."
related: [ADR-0034, ADR-0033]
---

# `system mcp` replaces itself and serves no resource subscriptions

Status: superseded in part. Decisions not listed here still stand.

| Decision | Replaced or amended by |
|---|---|
| 4 (no MCP tasks) | replaced by [ADR-0037](ADR-0037-a-submitted-work-is-an-mcp-task.md): `work_submit` answers with a task when the client offers Tasks |

Settled by the operator on 2026-12-10. This replaces decisions 3 and 4 of
[ADR-0034](ADR-0034-mcp-is-the-2026-07-28-era-on-sdk-v2.md) and the "subscribable Item resources" of
[ADR-0033](ADR-0033-items-are-schema-files.md).

## Context

After the 2026 release (1ed98eb5), `system mcp` serves three things to a session: tools, readable resources, and
`subscriptions/listen`. A listen can name `toolsListChanged` and the resources `system://work/<id>`,
`system://items/<repo>` and `system://item/<repo>/<id>`. A separate front process (`bin/mcp-front.mjs`) owns the
session's stdio. When the install's `current` link moves, the front starts the new release's server as a child and
resends the requests still open to it.

These facts were measured on 2026-12-10 with Claude Code 2.1.337, which is System's only MCP caller:

- **It never subscribes to a resource.** The only listen it opens is `{"notifications": {"toolsListChanged": true}}`.
  The Work and Item resource subscriptions, and the `work.watch` they hold on the Host, serve no client.
- **It does not follow MCP tasks here.** It declares the Tasks extension (`io.modelcontextprotocol/tasks`) in
  `server/discover` and `tools/list`. It removes that extension from `tools/call` in a local session, which is
  checked against a prototype server whose tool declared `execution.taskSupport: "optional"`. The extension is
  kept only on its remote-tools session channel of a cloud session. So a Work returned as an MCP task would wake no
  local session.
- **Its channels do not apply.** Claude Code's `claude/channel` notifications need a plugin on an allowlist and
  `--channels`, and they have no unsolicited path on a 2026 connection.

MCP 2026 has no handshake. Once the subscriptions are gone, the open requests and the `toolsListChanged` listen are
all the state a session's server process holds. Node 24 has `process.execve`. A prototype on 2026-12-10 replaced a
line-echoing process with itself 239 times in 150 runs and lost or reordered none of 3,000 lines per run. It
replaced the process only when all of these held:

- stdin was paused;
- no partial line was buffered;
- `stdin.readableLength` and `stdout.writableLength` were 0.

The one loss seen before that rule came from `process.exit` dropping queued stdout.

## Decision

1. **No front process.** `system mcp` is the process the client starts and keeps.
   - It looks at the `current` link on each request and while idle.
   - When the link moves and no request other than a listen is open, it pauses stdin. When nothing is buffered in
     either direction, it calls `process.execve` into the `system` of the new release, with the ids of the open
     listens in its environment.
   - The new process takes those listens and sends `notifications/tools/list_changed` on each that asked for
     `toolsListChanged`.
   - When the release has no `bin`, or the exec fails, the running server goes on and says why on stderr.
   - `bin/mcp-front.mjs`, its export and the `SYSTEM_MCP_CHILD` branch of the CLI are deleted.
2. **A crash ends the session's MCP.** Nothing restarts a server that died. A crash is a defect, fixed at its cause.
   The session reconnects with `/mcp`.
3. **No resource subscriptions.**
   - The Work and Item resources stay readable and listed.
   - A listen may name only `toolsListChanged`.
   - `resources.subscribe` is not declared.
   - The `work.watch` of a listen is deleted. Nothing else calls the Host's `work.watch` and `work.unwatch`
     (`system work wait` polls `work.events`), so those rows and the `work.changed` notice are deleted too, and with
     them the tools `work_watch` and `work_unwatch`.
   - A session that must know when a Work ends runs `system work wait <id>` as a background command.
4. **No MCP tasks.** A Work is not returned as an MCP task while no client of System follows one.
5. **A session older than the install is told how to recover.** A request that names no protocol version is still
   refused with -32602 (amended by the Note below), and its message tells the client to reconnect the server (`/mcp` in Claude Code). That is
   a better error message, not a compatibility path.

## Considered

- **Works as MCP tasks** (`work_submit` and the tools like it returning a task that `tasks/get` and `tasks/cancel`
  answer from the Work record): this was settled first and dropped after the prototype. No local Claude Code session
  would follow such a task (Charter 14).
- **Keep the front:** it was built for the 2025 handshake replay. Without the replay it is a second process and a
  copy of its own code that never updates while the session lasts.
- **No replacement at all, with only the Host client swapped by `openCurrent`:** the server's own MCP code would then
  stay at the release the session started with, mixed with newer Host clients.
- **The Host serving MCP over HTTP:** this would remove the stdio process too. But the Host would have to open a port
  and authenticate callers, and calls would fail while it restarts during an update.

## Consequences

- MCP fixes reach every open session at the next install, with no reconnect.
- When a client of System follows MCP tasks or resource subscriptions, either one is a new Intent.

## Re-measured on 2026-12-10

Measured with [`scripts/mcp-client-probe.mjs`](../../scripts/mcp-client-probe.mjs) (Item mcpappr-2, Intent `43966055b9d0`),
on Claude Code 2.1.337, the version measured above:

| Session | `server/discover` offers Tasks | `tools/call` offers Tasks |
|---|---|---|
| interactive terminal session, in a trusted checkout | yes | **yes** |
| `claude -p` | yes | no |
| desktop app session (bridge), Claude Code 2.1.336, measured 2026-12-10 by a `work_submit` with `run: false` | not measured | no: the Work record came back |
| interactive `claude --remote-control` in tmux, Claude Code 2.1.341, measured 2026-12-10 | not measured | **yes**: `work_submit` became a background task |

Claude Code's MCP documentation says MCP tasks need v2.1.304 or later and that Anthropic turns them on for each kind of
session. A one-shot `claude -p` run gets none. The measurement in the Context above was taken while they were off for
that session. Decision 4 still holds until an Intent decides otherwise: a client of System now offers MCP tasks in an
interactive session, so serving Works as MCP tasks is a question for a new Intent.

Note: decision 4 was replaced by [ADR-0037](ADR-0037-a-submitted-work-is-an-mcp-task.md) (System serves Works as MCP tasks).

Note: decision 5 was amended on 2026-12-10 (Item mcpspec-1): a request that names no protocol version is refused with -32602, as MCP 2026-07-28 requires of a request missing a required field; -32022 stays for a version no server supports; the reconnect message is kept.
