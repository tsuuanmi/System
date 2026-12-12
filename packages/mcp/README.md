---
description: "`system mcp`: the stdio MCP server through which a caller session reaches the Host: tools, approval tools, Works as MCP tasks, resources, and how it survives `system update`; read it to know what a session sees and how the server behaves."
kind: "package-reference"
---

# @system/mcp

## Summary

`system mcp` ([ADR-0022](../../docs/decisions/ADR-0022-system-app-splits-into-purpose-named-packages.md)) is the way a
caller session reaches System: a stdio MCP server that is a client of the [Host](../host-protocol/README.md). It serves
the Host's caller operations as tools, the five approval tools where a person can confirm them, a submitted Work as an
MCP task, and Works and Items as resources. It replaces itself (`execve`) with the release the install's `current` link
points to after a `system update`.

It decides nothing: who may do what is the Host's, from the caller the server declares (an `agent`, or a `human` with
channel `mcp` for an approval tool). A library with no Cordis entry and no DSH boot; the command line (`system mcp`) is
in the [command table of the cli README](../cli/README.md#commands), `bin.ts` of [`@system/cli`](../cli/README.md)
imports `runMcp`, and this package does not depend on the CLI.

## Table of Contents

- [Use this package](#use-this-package)
  - [Protocol version](#protocol) · [Tools](#tools) · [Approval tools](#approval-tools) ·
    [A submitted Work as an MCP task](#tasks) · [Resources](#resources) · [Across `system update`](#recovery)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

An agent client such as Claude Code runs `system mcp` and speaks MCP over stdio; it needs a Host on the home's socket.
The importer is `@system/cli` (`runMcp`). The package has no row in [`cordis.patch.yml`](../bundle/cordis.patch.yml).

What a session gets, by MCP feature:

| Feature | What `system mcp` serves | Section |
|---|---|---|
| Tools | one per caller operation of the Host, and five approval tools where allowed | [Tools](#tools), [Approval tools](#approval-tools) |
| Tasks extension | `work.submit` answered as an MCP task; `tasks/get`, `tasks/cancel` | [A submitted Work as an MCP task](#tasks) |
| Resources | Works and Items, read only; no subscriptions | [Resources](#resources) |
| `server/discover` | the capabilities and `INSTRUCTIONS` | [Protocol version](#protocol) |
| Notifications | `notifications/tools/list_changed` after an update | [Across `system update`](#recovery) |

<a id="protocol"></a>
### Protocol version

`system mcp` serves only MCP 2026-07-28 on `@modelcontextprotocol/server` (SDK v2;
[ADR-0034](../../docs/decisions/ADR-0034-mcp-is-the-2026-07-28-era-on-sdk-v2.md)). `serveStdio` with `legacy: 'reject'`
refuses a 2025 `initialize`, and `stdioTransport` answers, before the entry sees it, a request (a message with an `id`)
whose `params._meta` names no `io.modelcontextprotocol/protocolVersion` (a session that opened before the move, or an
older MCP) with -32602 (a request missing a required field, `basic/index` `_meta`) and a message telling the client to reconnect the server
(`/mcp` in Claude Code); a request naming a version no server supports gets the SDK's -32022 with `data.supported: ["2026-07-28"]`;
a notification is passed to the SDK unchanged (only requests are checked). `server/discover` returns the capabilities, `INSTRUCTIONS` and `serverInfo` with the running release's version (as `system --version` reads it). `createMcpServer(home, open)` builds the server of one connection (the factory `runMcp` uses, and the one
an HTTP front serves from); it returns the SDK `Server`, its `close` and its Tasks adapter.

<a id="tools"></a>
### Tools

One tool per operation of the Host's table marked `authority: 'caller'`, with the row's zod params as JSON Schema, its
summary as the description, its `result` as `outputSchema`, a `title` (derived from the name; a row's `title` overrides it)
and the annotations `readOnlyHint`, `destructiveHint`, `idempotentHint` (true for a read, false for a write unless its row
says `idempotent`: a `commandId` made by this server is fresh per call, so a repeated write would write twice) and
`openWorldHint: false`, all from the same row (`annotationsOf`, `toolsOf`, `tools`). Each call is forwarded over the socket to the Host as an `agent` caller, and returns
`structuredContent` beside the text; a result that is not an object (a list, a text) is the `result` property of one.
A test fails for a caller row without a `result` schema.

`work_submit`'s and `milestone_merge`'s `workflow` may be a bundled Workflow's name, the path of a Workflow `.yaml` or
`.yml` file on this machine (`~` expanded, read as `--workflow` reads it, with the Sub-workflows beside it), or the
Workflow's contents. `milestone.merge` without a `workflow` runs the bundled `merge` Workflow. A file that cannot be
read fails with a message that asks for a path or the contents.

<a id="approval-tools"></a>
### Approval tools

Five tools are not rows of the table ([ADR-0036](../../docs/decisions/ADR-0036-an-approval-may-come-through-system-mcp.md),
ADR-0038): each does what an operator command does after its terminal confirmation.

| Tool | Like | Profile switch (`@system/work`) |
|---|---|---|
| `approval.decide` | `system approve` / `system deny`: one decision and one reason for one or several held Works | `approval.heldWork` |
| `work.verifyAgain` | `system work retry <work> --step <verify step>` | `approval.verifyAgain` |
| `release.approve` | `system release approve <commit>`: returns `{ approval }`, a `release-approval@1` Artifact | `approval.releaseApprove` |
| `workers.recheck` | `system workers recheck <ref>`: returns `{ ready, state, detail }` (ADR-0038) | `approval.accounts` |
| `workers.loginRemote` | `system workers login <ref> --remote`: returns `{ url, port, ssh, expiresAt }` (ADR-0038) | `approval.accounts` |

- **Metadata as the table's.** The five carry a `title` and the same annotations (`annotationsOf`: writes, not idempotent, not open-world) and an `outputSchema`; the four that forward a row take it from that row's `result`.
- **Listed only where allowed.** A tool is listed when the Operator socket answers, its switch is on (default on), and
  the client's name (`clientInfo`) is in `approval.clients` (default `['claude-code']`); the server reads the policy
  from the Host's `approval.policy`.
- **Listed again after a restart.** A list left short only because the Host or the Operator socket did not answer is
  checked again every `CLOCKS.approvalListPollMs` while the connection lasts; once the tools can be listed the server
  sends `tools/list_changed`, so the client lists again with no `/mcp reconnect`. A refusal by policy sends nothing.
- **A person confirms each call.** Each tool carries `_meta["anthropic/requiresUserInteraction"]`, so Claude Code asks
  the person at every call, in every permission mode; a client that cannot ask (`claude -p`, `dontAsk`) denies it.
- **Sent and recorded as a human's.** A call goes over the Operator socket as a `human` caller with channel `mcp`, the
  client's name and version; the record keeps the channel (records written before it read as `terminal`).
- **The Host decides.** The Host refuses an `mcp`-channel call the policy does not allow, whatever this server listed.

<a id="tasks"></a>
### A submitted Work as an MCP task

A `tools/call` of `work.submit` whose request offers `io.modelcontextprotocol/tasks` is answered with an MCP task
([ADR-0037](../../docs/decisions/ADR-0037-a-submitted-work-is-an-mcp-task.md)); `server/discover` lists the extension.
Nothing is kept in the process: each answer is read from the Host.

| Request | Answer |
|---|---|
| `work.submit` offering Tasks | a task whose `taskId` is the Work ID (unguessable: the `commandId` is `mcp-<uuid>`), polled every `CLOCKS.taskPollMs` |
| `tasks/get` | from `work.show`: running or held is `working`; succeeded or failed is `completed`, with the tool result inline and `isError` for a failed Work; cancelled is `cancelled`, with the Work's reason as `statusMessage`; a Host that does not answer is `failed` |
| `tasks/cancel` | `work.cancel` with the reason `cancelled through MCP tasks/cancel`, then an empty acknowledgement; an ended Work is left as it is |
| an unknown task ID | -32602 |
| `tasks/*` without the extension | -32021 |

A `work.submit` that does not offer the extension gets the Work record as before. The adapter answers these requests
before the SDK's server (SDK 2.5.0 has no runtime for the extension) and goes when typescript-sdk issue #2189 ships one.

<a id="resources"></a>
### Resources

| URI | Read as | Listed from |
|---|---|---|
| `system://work/<id>` | `work.show`, as JSON | `work.list` |
| `system://items/<repo>` | `items.query` | resource template |
| `system://item/<repo>/<id>` | that Item with its state and Works | resource template |

There are no resource subscriptions ([ADR-0035](../../docs/decisions/ADR-0035-system-mcp-replaces-itself-and-serves-no-resource-subscriptions.md)):
a `subscriptions/listen` may name only `toolsListChanged`, and one naming `resourceSubscriptions` is answered with
-32602 and is not acknowledged. A session reads the resource, or runs `system work wait <id>` as a background command
(see the [runbook](../../docs/operations/using-system.md#using-system-from-an-agent)).

A URI that names no resource, and an Item a repository does not have, are answered with -32602 and `data.uri` (`server/resources`, Error
Handling). `server/discover`, `tools/list`, `resources/list`, `resources/templates/list` and `resources/read` carry `ttlMs: 0` and
`cacheScope: "private"` (the SDK 2.5.0 default; `utilities/caching` requires the hints): a client keeps no list past the next call, so a
`tools/list` that varies with the Operator socket and the client is never stale. A task's `ttlMs` is `null`, which the Tasks extension
schema allows ("null for unlimited"). `tools/list` is in the order of the Host's method table, then the approval tools, the same each time.

<a id="recovery"></a>
### Across `system update`

A session outlives `system update`:

- **The server replaces itself.** When the install's `current` link points to another release, `system mcp` execs into
  that release's `system mcp` once no request is open ([details](#design-concept)). A listen that asked for
  `toolsListChanged` hears `notifications/tools/list_changed`, at the exec and at every later change of the tool list.
- **A call survives a Host restart.** A call that finds the connection closed reconnects once with the version handshake
  and is sent again only when its repeat is idempotent: a read, or a write with a `commandId` (made here when the
  caller gave none, so the Host answers a repeat from its receipt). Any other write reports the error and the next call
  reconnects.
- **Older code recovers.** When the Host refuses this process's code, `openCurrent` in
  [`@system/host-protocol/client`](../host-protocol/src/client.ts) says hello again with the client of the code under
  `$SYSTEM_CODE` (the install's `current` link, imported by its real path resolved on every call, since Node pins a
  symlinked import path to its first target), the tool list is rebuilt from the newer table, and
  `notifications/tools/list_changed` is sent.

### Observable outcomes and failures

- A failed call is a tool result with `isError: true` whose text is the Host's error line; an unknown tool is
  `unknown tool <name>`.
- A lost connection says why (the Host stopped or was restarted), so a session can tell it from a Host that never ran.
- An unreadable resource URI is `unknown resource <uri>: a resource is system://work/<id>, system://items/<repo> or system://item/<repo>/<id>`.
- `notifications/cancelled` for an open `tools/call` or `resources/read` that only reads (a row with `read`) aborts its Host call, and
  for `workers.loginWait` ends the wait as its own `cancel` does; no response is sent for that id. A write already sent is not undone or
  retried: the Host finishes and records it and only its response is not sent. An unknown or finished id changes nothing; a Task is
  cancelled only by `tasks/cancel`.
- A notification the client never got goes to stderr as `system: mcp: <what> not sent: <reason>`.
- `system mcp` takes no argument; one is refused with `usage: system mcp` and exit code 2.
- The session ends when the client closes stdin; the exit code is 0.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

<a id="design-concept"></a>
### Design concept

The server is a thin forwarder of the operation table: it adds the MCP surface (instructions, bounds, resources, the
approval tools and the Tasks adapter) and no authority.

`runMcp` ([ADR-0035](../../docs/decisions/ADR-0035-system-mcp-replaces-itself-and-serves-no-resource-subscriptions.md)) reads
stdin lines itself and looks at the install's `current` link on every request and every 30 s while idle
(`SYSTEM_MCP_POLL_MS` of the CLI changes the 30 s). When the link points to another release it waits until no request but
`subscriptions/listen`s is open, pauses stdin, and, with no partial line and nothing queued on stdin or stdout, calls
`process.execve` into that release's `system mcp` in the same tick, with each open listen's id and filter in
`SYSTEM_MCP_LISTENS`; otherwise it resumes stdin and tries again. The new process sends
`notifications/tools/list_changed` on each handed listen that asked for `toolsListChanged`, and a later
`notifications/cancelled` for its id ends it. It sends the notice again at every later change of the tool list (the
approval tools appearing once the Operator socket answers) directly through its own stdio transport
(`announceHanded`, stamped with the listen's `io.modelcontextprotocol/subscriptionId`), because the SDK's router knows
only the listens it read itself: `sendToolListChanged` writes nothing for a handed one, and no public SDK API registers a
listen id on the router `serveStdio` creates. No private SDK field is used. On an `@modelcontextprotocol/server` upgrade, the
exact-count assertion of `mcprelisten-1` (`mcp-exec.test.ts`) fails if the SDK starts routing handed listens itself (a
doubled notice) or drops them. A release with no `bin`, or an `execve` that throws, leaves the running server
serving and writes `system: mcp: <why>` to stderr once for that release. Nothing restarts a server that crashed. The server never
exits or execs with stdout bytes queued.

### Source map

| File | Role |
|---|---|
| [`src/mcp.ts`](src/mcp.ts) | `runMcp` (and its stdio transport), `createMcpServer`, `tools`, `toolsOf`, `INSTRUCTIONS`, the approval tools and the Tasks adapter; it uses the Host client of [`@system/host-protocol`](../host-protocol/README.md) (`@system/host-protocol/client`), the Workflow files of `@system/work/workflow-files` and `CLOCKS` of `@system/work/contract` |

### Result bounds

A tool result over 32 KiB (`RESULT_BOUND`) is cut at the bound with a marker line giving its full size and the call
that returns the rest; the Host and the CLI keep everything. `artifact.cat` through MCP reads 24,000 bytes unless
`maxBytes` says otherwise, and its `offset` and `maxBytes` read the rest. A `work.show` result (also as a resource)
drops its oldest events first and reports `omittedEvents` and a note; `work.events` returns them. The marker for
`work.events` says to call it again with `after` set to the last `seq` read; for `work.trace`, to read the log or
check-run IDs with `artifact.cat` or run `system work trace`.

### Tests

[tests](tests) ([tests README](tests/README.md)). The tool-schema parity with the CLI's commands is
[`mcp-schema.test.ts`](../cli/tests/mcp-schema.test.ts) of the CLI. Through a real Host, in
[`packages/testing/smoke`](../testing/smoke): the protocol version and the Tasks extension in `mcp-2026.test.ts`, the
approval tools and their switches in `authority.test.ts`, and the replacement in `mcp-exec.test.ts`,
`mcp-restart.test.ts` and `mcp-update.test.ts`.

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
  clients), each with the operation's summary, JSON Schema of its params and `outputSchema`; and, where allowed, the
  five approval tools, which the client confirms with the person at every call (four of the five have no
  `outputSchema` yet; Item mcpmeta-1 adds them).
- **Tasks.** A client that offers the Tasks extension gets a submitted Work as a task it can poll and cancel.
- **Instructions.** The `server/discover` result carries `INSTRUCTIONS` ([`src/mcp.ts`](src/mcp.ts)), written so a session can
  use System from any repository without reading System's docs; it points to the context pack template of
  [Workflows](../workflows/README.md), and says the caller states what it awaits and calls an approval tool itself with its
  recommended decision and reason (the client's prompt is the question; a Deny decides nothing), and prints the operator's
  command (`system approve`, `system deny`, `system work retry --step`, `system release approve`, `system workers recheck`,
  `system workers login --remote`) only where the tool is not listed or the client denies without asking; `credentials.set`
  and cookie logins stay at a terminal.
- **Resources.** `system://work/<id>`, one per Work, read as the JSON of `work.show` (`application/json`); `system://items/<repo>` and `system://item/<repo>/<id>` as above, listed as resource templates.
- **Bounded results.** A tool result over 32 KiB ends in a `[cut: ...]` marker naming the call that returns the rest.

-----

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- **MCP notices do not wake an idle session** — a session that must know when a Work is done runs
  `system work wait <id>` as a background command; the instructions say so.
- **Approval tools need a person at the client** — a terminal session and a desktop app session ask the person
  (ADR-0036); a client with nobody to answer (`claude -p`, `dontAsk`) denies them; the
  `workers.loginWait` and `credentials.status` are ordinary caller tools with no prompt (ADR-0038); the other
  operator operations (`workers.login`, `credentials.set`) are not tools; `workers.recheck` and `workers.loginRemote` are approval tools.
- **Tasks: no `input_required`** — a held Work stays `working` with a status message; Claude Code offers the extension
  only in an interactive session (a terminal, also with `--remote-control`), not in a desktop app session or `claude -p` (what each client offers: [MCP clients](../../docs/operations/mcp-clients.md); ADR-0035, ADR-0037). The adapter is deleted when the SDK ships a runtime (typescript-sdk #2189).

The official conformance suite (`@modelcontextprotocol/conformance`, pinned in `@system/testing`; ADR-0034 decision 5) has no stdio
mode, so `mcp-conformance.test.ts` serves `createMcpServer` over the SDK's Streamable HTTP handler on 127.0.0.1 (the HTTP code is
in the test; `system mcp` serves stdio only) and runs it with `--spec-version 2026-07-28`. Every scenario passes except those the test
names with a reason: a capability System does not declare (prompts, completions) or a fixture of the suite's reference server it has not.
