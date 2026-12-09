---
description: "`system mcp`: the stdio MCP server that is a client of the Host that replaces itself with the new release across `system update`; read it to know what a session sees and how the server behaves."
kind: "package-reference"
---

# @system/mcp

## Summary

`system mcp` ([ADR-0022](../../docs/decisions/ADR-0022-system-app-splits-into-purpose-named-packages.md)): a stdio MCP
server that is a client of the [Host](../host-protocol/README.md), which replaces itself (`execve`) with the release
the install's `current` link points to after a `system update`. A library with no Cordis entry and no DSH boot. It decides nothing: who may do what is the Host's,
from the caller the server declares (an `agent`). The command line (`system mcp`) is in the
[command table of the cli README](../cli/README.md#commands); `bin.ts` of [`@system/cli`](../cli/README.md) imports
`runMcp`, and this package does not depend on the CLI.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

An agent client such as Claude Code runs `system mcp` and speaks MCP over stdio. The importers are `@system/cli`
(`runMcp`). The package has no row in
[`cordis.patch.yml`](../bundle/cordis.patch.yml); it needs a Host on the home's socket.

### Tools

One tool per operation of the Host's table marked `authority: 'caller'`, with the row's zod params as JSON Schema,
its summary as the description, and `readOnlyHint` and `destructiveHint` annotations from the same row (`toolsOf`,
`tools`). Each call is forwarded over the socket to the Host. The list is rebuilt from the table of newer code, and
`notifications/tools/list_changed` is sent (the server declares `listChanged`), at the first Host call after an update,
when the Host refuses this process's code.

`work_submit`'s and `milestone_merge`'s `workflow` may be a bundled Workflow's name, the path of a Workflow `.yaml` or
`.yml` file on this machine (`~` expanded, read as `--workflow` reads it, with the Sub-workflows beside it), or the
Workflow's contents. `milestone.merge` without a `workflow` runs the bundled `merge` Workflow. A file that cannot be
read fails with a message that asks for a path or the contents.

### Resources

`system mcp` serves only MCP 2026-07-28 on `@modelcontextprotocol/server` (SDK v2; [ADR-0034](../../docs/decisions/ADR-0034-mcp-is-the-2026-07-28-era-on-sdk-v2.md)):
`serveStdio` with `legacy: 'reject'` refuses a 2025 `initialize`, and `listenTransport` answers first, before the entry sees it, a
request (a message with an `id`) whose `params._meta` names no `io.modelcontextprotocol/protocolVersion` (a session that opened before
the move, or an older MCP) with -32022, `data.supported: ["2026-07-28"]` and a message telling the client to reconnect the
server (`/mcp` in Claude Code); a notification without a version is dropped. `server/discover` returns the capabilities and
`INSTRUCTIONS`. `createMcpServer(home, open)` builds the server of one connection (the factory `runMcp` uses, and the one an
HTTP front serves from); it returns the SDK `Server` and its `close`.

Each Work is a resource `system://work/<id>` (read: `work.show`, listed from `work.list`). The Items of a repository are
resources too: `system://items/<repo>` (read: `items.query`) and `system://item/<repo>/<id>` (that Item with its state and
Works). There are no resource subscriptions ([ADR-0035](../../docs/decisions/ADR-0035-system-mcp-replaces-itself-and-serves-no-resource-subscriptions.md)):
a `subscriptions/listen` may name only `toolsListChanged`, and one naming `resourceSubscriptions` is answered with -32602 and
is not acknowledged; a session reads the resource, or runs `system work wait <id>` as a background command (see
the [runbook](../../docs/operations/using-system.md#using-system-from-an-agent)). A listen asking for `toolsListChanged` hears
`notifications/tools/list_changed` when the Host recovers on newer code.

A `tools/call` of `work.submit` whose request offers `io.modelcontextprotocol/tasks` is answered with an MCP task
([ADR-0037](../../docs/decisions/ADR-0037-a-submitted-work-is-an-mcp-task.md)): `taskId` is the Work ID, and `tasks/get` reads
`work.show` (running or held: `working`; any end: `completed`, with the tool result inline and `isError` for a failed or
cancelled Work; a Host that does not answer: `failed`). An unknown ID gets -32602, a `tasks/*` request without the extension
-32021; `server/discover` lists the extension. Nothing is kept in the process. The adapter is in front of the SDK's server
(it has no runtime for the extension) and goes when typescript-sdk issue #2189 ships one.

Each tool declares the `outputSchema` of its row's `result` (a zod schema, written beside `params`; a test fails for a caller
row without one) and returns `structuredContent` beside the text. A result that is not an object (a list, a text) is the
`result` property of one.

### Recovery across `system update`

A session outlives `system update`. A call that finds the connection closed (the Host restarted) reconnects once with
the version handshake and is sent again only when its repeat is idempotent: a read, or a write with a `commandId` (made
here when the caller gave none, so the Host answers a repeat from its receipt). Any other write reports the error and
the next call reconnects. When the Host refuses this process's code, `openCurrent` in
[`@system/host-protocol/client`](../host-protocol/src/client.ts) says hello again with the client of the code under
`$SYSTEM_CODE` (the install's `current` link), imported by the link's real path resolved on every call (Node pins a
symlinked import path to its first target), and the session continues without restarting.

### Observable outcomes and failures

- A failed call is a tool result with `isError: true` whose text is the Host's error line; an unknown tool is
  `unknown tool <name>`.
- A lost connection says why (the Host stopped or was restarted), so a session can tell it from a Host that never ran.
- An unreadable resource URI is `unknown resource <uri>: a resource is system://work/<id>, system://items/<repo> or system://item/<repo>/<id>`.
- A notification the client never got goes to stderr as `system: mcp: <what> not sent: <reason>`.
- `system mcp` takes no argument; one is refused with `usage: system mcp` and exit code 2.
- The session ends when the client closes stdin; the exit code is 0.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design concept

The server is a thin forwarder of the operation table: it adds the MCP surface (instructions, bounds, resources) and
no authority.

`runMcp` ([ADR-0035](../../docs/decisions/ADR-0035-system-mcp-replaces-itself-and-serves-no-resource-subscriptions.md)) reads
stdin lines itself and looks at the install's `current` link on every request and every 30 s while idle
(`SYSTEM_MCP_POLL_MS` of the CLI changes the 30 s). When the link points to another release it waits until no request but
`subscriptions/listen`s is open, pauses stdin, and, with no partial line and nothing queued on stdin or stdout, calls
`process.execve` into that release's `system mcp` in the same tick, with each open listen's id and filter in
`SYSTEM_MCP_LISTENS`; otherwise it resumes stdin and tries again. The new process sends
`notifications/tools/list_changed` on each handed listen that asked for `toolsListChanged`, and a later
`notifications/cancelled` for its id ends it. A release with no `bin`, or an `execve` that throws, leaves the running server
serving and writes `system: mcp: <why>` to stderr once for that release. Nothing restarts a server that crashed. The server never
exits or execs with stdout bytes queued.

### Source map

| File | Role |
|---|---|
| [`src/mcp.ts`](src/mcp.ts) | `runMcp` (and its stdio transport), `tools`, `toolsOf`, `INSTRUCTIONS`; it uses the Host client of [`@system/host-protocol`](../host-protocol/README.md) (`@system/host-protocol/client`) and the Workflow files of `@system/work/workflow-files` |

### Result bounds

A tool result over 32 KiB (`RESULT_BOUND`) is cut at the bound with a marker line giving its full size and the call
that returns the rest; the Host and the CLI keep everything. `artifact.cat` through MCP reads 24,000 bytes unless
`maxBytes` says otherwise, and its `offset` and `maxBytes` read the rest. A `work.show` result (also as a resource)
drops its oldest events first and reports `omittedEvents` and a note; `work.events` returns them. The marker for
`work.events` says to call it again with `after` set to the last `seq` read; for `work.trace`, to read the log or
check-run IDs with `artifact.cat` or run `system work trace`.

### Tests

[tests](tests) ([tests README](tests/README.md)). The tool-schema parity with the CLI's commands is
[`mcp-schema.test.ts`](../cli/tests/mcp-schema.test.ts) of the CLI; the replacement through a real Host is
`mcp-exec.test.ts`, `mcp-restart.test.ts` and `mcp-update.test.ts` of [`packages/testing/smoke`](../testing/smoke).

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [`@system/cli`](../cli/README.md#commands) — the `system mcp` row of the command table.
- [Host protocol](../host-protocol/README.md) — the operation table the tools come from.
- [Host architecture, Clients](../../docs/architecture/host.md) — how a client reaches the Host.
- [Using System from an agent](../../docs/operations/using-system.md#using-system-from-an-agent) — the runbook.
- [Workflows](../workflows/README.md) — the context pack a develop Task's instructions are written as.
- [ADR-0022](../../docs/decisions/ADR-0022-system-app-splits-into-purpose-named-packages.md) — why the package exists.

-----

<a id="model-experience"></a>
## Model Experience

### Direct consumer

- **Tools.** The caller-authority operations above, named as the table names them (shown with `_` for `.` by some
  clients), each with the operation's summary, JSON Schema of its params and `outputSchema`.
- **Instructions.** The `server/discover` result carries `INSTRUCTIONS` ([`src/mcp.ts`](src/mcp.ts)), written so a session can
  use System from any repository without reading System's docs; it points to the context pack template of
  [Workflows](../workflows/README.md), and says that only a human approves, denies or verifies again, so the session
  prints the command for the operator.
- **Resources.** `system://work/<id>`, one per Work, read as the JSON of `work.show` (`application/json`); `system://items/<repo>` and `system://item/<repo>/<id>` as above, listed as resource templates.
- **Bounded results.** A tool result over 32 KiB ends in a `[cut: ...]` marker naming the call that returns the rest.

-----

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- **MCP notices do not wake an idle session** — a session that must know when a Work is done runs
  `system work wait <id>` as a background command; the instructions say so.
- **Only caller operations** — operator operations (approve, deny, verify again) are not tools; the instructions tell a
  session to print the command for the human.

The official conformance suite (`@modelcontextprotocol/conformance`, pinned in `@system/testing`; ADR-0034 decision 5) has no stdio
mode, so `mcp-conformance.test.ts` serves `createMcpServer` over the SDK's Streamable HTTP handler on 127.0.0.1 (the HTTP code is
in the test; `system mcp` serves stdio only) and runs it with `--spec-version 2026-07-28`. Every scenario passes except those the test
names with a reason: a capability System does not declare (prompts, completions) or a fixture of the suite's reference server it has not.
