---
description: "`system mcp`: the stdio MCP server that is a client of the Host, and the front that keeps a session alive across `system update`; read it to know what a session sees and how the server behaves."
kind: "package-reference"
---

# @system/mcp

## Summary

`system mcp` ([ADR-0022](../../docs/decisions/ADR-0022-system-app-splits-into-purpose-named-packages.md)): a stdio MCP
server that is a client of the [Host](../host-protocol/README.md), and the front that keeps a session alive across
`system update`. A library with no Cordis entry and no DSH boot. It decides nothing: who may do what is the Host's,
from the caller the server declares (an `agent`). The command line (`system mcp`) is in the
[command table of the cli README](../cli/README.md#commands); `bin.ts` of [`@system/cli`](../cli/README.md) imports
`runMcp` and the front, and this package does not depend on the CLI.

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
(`runMcp`, and the front as `@system/mcp/front`). The package has no row in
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
`serveStdio` with `legacy: 'reject'` answers a 2025 `initialize` with -32022 and `data.supported: ["2026-07-28"]`, and
`server/discover` returns the capabilities and `INSTRUCTIONS`. `createMcpServer(home, open)` builds the server of one connection
(the factory `runMcp` uses, and the one an HTTP front serves from); it returns the SDK `Server` with `listen` and `unlisten` for
the listens the entry answers itself.

Each Work is a resource `system://work/<id>` (read: `work.show`, listed from `work.list`) that a `subscriptions/listen` can
name in its `resourceSubscriptions` (`work.watch` on the connection until the listen ends or is cancelled and no other listen
holds it). The Host's [`work.changed`](../host-protocol/README.md#protocol) becomes `notifications/resources/updated` on that
listen. A listen asking for `toolsListChanged` hears `notifications/tools/list_changed` when the Host recovers on newer code. A
watch is made again each time a connection to the Host is opened (see
the [runbook](../../docs/operations/using-system.md#using-system-from-an-agent)).

The Items of a repository are resources too: `system://items/<repo>` (read: `items.query`) and
`system://item/<repo>/<id>` (that Item with its state and Works). A listen naming either hears
`notifications/resources/updated` when a Work of it changes, from the same `work.changed`. The Works watched are those the
Item has when the listen opens, and those found again when a watched Work changes or this session submits, runs or
retries one: a Work another session submits later is not heard until one of those happens.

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
no authority. The front is a separate small file that imports no release code but `releaseEntry` of
`@system/install/service`, so it needs no change to pick up later fixes.

The front ([`bin/mcp-front.mjs`](bin/mcp-front.mjs), Item mcp-2) owns the session's stdio and runs the MCP server of
the release the install's `current` link points to as a child (`system mcp` with `SYSTEM_MCP_CHILD=1`). When the link
moves (a `system update`), or the child exits, it starts the child again from `current` (with `SYSTEM_MCP_REPLACED=1`) and sends it the requests still unanswered,
an open `subscriptions/listen` among them, and then the new ones. MCP 2026 has no handshake to replay: the replacing
child sends `notifications/tools/list_changed` on the resent listen when it asked for `toolsListChanged`, and the front
hides the second `notifications/subscriptions/acknowledged` of that listen. Its own code is read once, when the
session starts. It looks at the link on every request from the client and every 30 s while idle. It ends the session,
naming the release, when `current` declares no `bin` entry, and gives up (exit 1) when the child starts more than 5
times in 10 s.

### Source map

| File | Role |
|---|---|
| [`src/mcp.ts`](src/mcp.ts) | `runMcp`, `tools`, `toolsOf`, `INSTRUCTIONS`; it uses the Host client of [`@system/host-protocol`](../host-protocol/README.md) (`@system/host-protocol/client`) and the Workflow files of `@system/work/workflow-files` |
| [`bin/mcp-front.mjs`](bin/mcp-front.mjs) | The front (`front`), exported as `@system/mcp/front`; typed by [`bin/mcp-front.d.mts`](bin/mcp-front.d.mts) |

### Result bounds

A tool result over 32 KiB (`RESULT_BOUND`) is cut at the bound with a marker line giving its full size and the call
that returns the rest; the Host and the CLI keep everything. `artifact.cat` through MCP reads 24,000 bytes unless
`maxBytes` says otherwise, and its `offset` and `maxBytes` read the rest. A `work.show` result (also as a resource)
drops its oldest events first and reports `omittedEvents` and a note; `work.events` returns them. The marker for
`work.events` says to call it again with `after` set to the last `seq` read; for `work.trace`, to read the log or
check-run IDs with `artifact.cat` or run `system work trace`.

### Tests

[tests](tests) ([tests README](tests/README.md)). The tool-schema parity with the CLI's commands is
[`mcp-schema.test.ts`](../cli/tests/mcp-schema.test.ts) of the CLI; the front through a real Host is
`mcp-front.test.ts`, `mcp-restart.test.ts` and `mcp-update.test.ts` of [`packages/testing/smoke`](../testing/smoke).

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [`@system/cli`](../cli/README.md#commands) — the `system mcp` row of the command table.
- [Host protocol](../host-protocol/README.md) — the operation table the tools come from, and `work.changed`.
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
- **Front code read once** — an update of `mcp-front.mjs` reaches the sessions started after it; the release behind
  the front is picked up on every change of `current`.

The official conformance suite (`@modelcontextprotocol/conformance`, pinned in `@system/testing`; ADR-0034 decision 5) has no stdio
mode, so `mcp-conformance.test.ts` serves `createMcpServer` over the SDK's Streamable HTTP handler on 127.0.0.1 (the HTTP code is
in the test; `system mcp` serves stdio only) and runs it with `--spec-version 2026-07-28`. Every scenario passes except those the test
names with a reason: a capability System does not declare (prompts, completions) or a fixture of the suite's reference server it has not.
