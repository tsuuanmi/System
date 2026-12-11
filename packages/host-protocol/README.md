---
description: "The Host's transport and operation table (JSON-RPC 2.0 over a Unix socket), for people who write or change
a Host client or an operation."
kind: "package-reference"
---

# @system/host-protocol

## Summary

`@system/host-protocol` is a library with no Cordis entry: the Host's transport (PROP-0004
([retired](../../docs/governance/retired.md)) C5 and C17, [architecture](../../docs/architecture/host.md#commands)). It
holds the socket in front of the in-process `Host` of `@system/work`, the table of operations it serves, and the Host
client the callers use (the CLI, `system mcp`, `system items`). It uses Node built-ins only, and the zod `@system/work`
exports. It does not run the Host process, hold the lock or watch the code on disk: [`@system/host`](../host/README.md)
does (`serveHost`).

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

`@system/host-protocol/client` (`src/client.ts`) is the Host client: `hostClient` over an `open` of a connection, one `call(method, params)` per row of the table with one
call policy (reads over the session or a read-only one, writes with a `commandId` sent again once after
`NotAnswering`), `openCurrent`, `caller`, `explain` and `errorLine`.

```ts
const server = await serve(host, { path, methods: operations(services) })  // Unix socket
const client = await connect(path, { timeout })     // { call(method, params), close() }
await client.call('host.hello', { version, caller: { type: 'human', operatorId } })
await client.call('host.status')

// the sockets of a home are `socketPath(home)` and `operatorSocketPath(home)` of `@system/host-protocol/socket`: $DSH_HOME/system/host.sock and $DSH_HOME/system/operator/host.sock (ADR-0016: `operator` rows only answer on the second)
// as a process (`system host`, `@system/host`): lock taken, then both sockets
const serving = await serveHost({ host, home, services, log })
await serving.stop()                                // server, then the Host core and its lock
// `served.close()` stops accepting, lets admitted calls finish for `grace` (2 s), then drops every connection
```

### Protocol

- **Framing.** [JSON-RPC 2.0](https://www.jsonrpc.org/specification), one JSON
  object per line (NDJSON), as MCP's stdio transport. Requests carry an `id`
  and may be answered out of order; the client matches them by `id`. There are
  no batches. The Host sends no notifications: a client
  follows a Work by reading `work.events` from its cursor and `work.show`.
- **Limit.** A line is at most 1 MiB (`MAX_FRAME`). A larger one gets
  `-32600` with `id: null`, and the Host closes the connection.
- **Handshake.** The first request must be `host.hello` with
  `{ version, caller }`, where `caller` is `{ type: "human" | "agent", operatorId }`. `version` is
  the code version (`VERSION`): a short sha256 over the built `lib/**/*.js`
  of the System packages, the bundle's `cordis.patch.yml`, `pnpm-lock.yaml` (dependency versions and patch hashes),
  the Workflow files (`packages/workflows/*.yaml`), the unbuilt package scripts (`packages/*/bin/**/*.mjs`) and the
  shipped UI maps (`runtime-web/ui/*.yaml`, `*.json`; a
  map is code, WW6f), computed once when the Host starts and by each
  client for its own files. Another version is refused with an error that says
  `restart the Host: systemctl --user restart system` (or restart `system host`). When the Host runs the code on disk
  (`onDisk` of `serve`, the install's `current`), the client is the older side and the refusal says
  `the client is older: restart the client` instead (for `system mcp`, the session or its MCP server); `system mcp`
  itself recovers from it (see the [cli README](../cli/README.md)). A hello of the code on disk, while the Host is
  upgrading to it, gets `-32002` (`UPGRADING`) instead: retry. `connect` and `connectHello` take `retry` (ms) to wait
  out such a swap. While the Host waits on attempts to upgrade, a hello with `readOnly: true` of any version is answered
  (`readOnly: true` in the reply): that connection may call only the rows marked `read` (`Method.read`: `work.show`,
  `work.list`, `work.events`, `workers.list` and the other reads) and gets `-32002` naming the target code for the rest,
  so a client can tell a draining Host from a hung one. The CLI opens one for a read when its full hello is refused this
  way.
  The reply carries `packageVersion`, the `package.json` version, for display only. The caller is kept for
  the connection, passed to every handler and recorded as the `caller` of each Work event the call causes. Until a hello
  succeeds, any other
  method is refused.
- **Methods.** A table `method -> { params, result, handler, authority }` (`result`, the zod shape of the reply, is required for a `caller` row): `params` is a
  zod schema (a row is built with `row`, whose handler takes `unknown` params checked by that schema), and a call that
  does not fit it gets `-32602` before the handler
  runs. A request that is not JSON-RPC 2.0 (`jsonrpc`, `id`, a string `method`, `params` an object if given) gets
  `-32600` and the connection stays open; the client checks each reply it reads the same way. Every row declares its
  [Authority](../../GLOSSARY.md#running-and-directing-work)
  (`operator`, `caller`, or `worker`): an `operator` row refuses any caller
  other than `human` (at a terminal, per [ADR-0011](../../docs/decisions/ADR-0011-human-caller-needs-a-terminal.md))
  and is not exposed as an MCP tool, `caller` rows are open to caller sessions
  and MCP, and `worker` rows are refused on the caller socket. `approval.decide`
  also checks, in its handler, that the caller is a human, and, for an MCP-channel caller (ADR-0036), the profile's
  `approval` policy, which `system mcp` reads through the `approval.policy` row (not a tool).
  `operations(services)` (`src/operations.ts`) builds the rows of the Work
  operations; `Services` is what they need besides the `Host`: Artifacts,
  credentials and the Workers view; `system host` brings the DSH-backed ones.
- **Receipts.** `work.submit`, `work.run`, `work.retry`, `work.cancel`,
  `approval.decide` and `item.claim` take an optional `commandId`, which the Host core turns
  into a receipt: the same call again answers from the record, and the same
  `commandId` with other params is refused. The other mutating rows
  accept a `commandId` too, so a client sends every write the same way, but
  they store by content (or set a value), so a repeat gives the same result and no receipt is kept.
- **Long calls.** `work.run`, `work.retry` and `approval.decide` answer as soon
  as the Work is held and being driven (a refusal before that, such as another
  run holding the Work, is the answer), and `work.submit` runs the Work it admits the same way unless `run` is false
  (the CLI sends false and follows the Work itself). None
  waits for the Work to end: follow it with `work.events` and its cursor. A
  closed connection never cancels a Work; only `work.cancel` does.

### API reference

The operation table in `src/operations.ts` is the reference: each row's name,
params schema, summary, `authority`, `read` flag and `destructive` flag (the MCP `readOnlyHint`/`destructiveHint`; a row may also set `idempotent` and `title`);
`system schema` prints the table). Agents see the `caller`
rows as the `system mcp` tool descriptions; people see it in `system <command> --help`.

### Observable outcomes and failures

**Errors.** A failed call carries a JSON-RPC code: the standard ones, `-32000` (`REFUSED`)
and `-32001` (`NOT_ALLOWED`). `src/index.ts` names each constant and says when
it is sent.

**Client.** A connection the Host closes (it stopped) rejects the calls in flight and later
ones with `NotRunning`.

While a call is pending the client sends `host.alive` (answered before `host.hello`, outside the method table) every
quarter of the timeout (at most 30 s, `pingMs`); any
reply to it, even an old Host's "unknown method", is a sign of life. `call` rejects, once the Host has shown none for
`timeout` ms (default 10 minutes, `CALL_TIMEOUT`), with
`NotAnswering`, "the Host is not answering" (a long call on a live connection is never cut); `connect` rejects with
`NotRunning`,
"the Host is not running", on ENOENT, ECONNREFUSED or ECONNRESET. A server error rejects with an `RpcError` carrying its `code`.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | The socket server and client (`serve`, `connect`, `connectHello`), the table type, `VERSION`, the error codes |
| [`src/operations.ts`](src/operations.ts) | The rows of the Work operations, over `Services` |
| [`src/client.ts`](src/client.ts) | `@system/host-protocol/client`, the Host client the CLI, `system mcp` and `system items` call by (`hostClient`, `openCurrent`, `caller`, `explain`) |
| [`src/work-report.ts`](src/work-report.ts), [`src/workers-view.ts`](src/workers-view.ts), [`src/lookup.ts`](src/lookup.ts) | The handlers of `work.report` and `workers.list`, and the Work lookup, that the table calls |
| [`src/trace.ts`](src/trace.ts), [`src/hand-merges.ts`](src/hand-merges.ts), [`src/late-checks.ts`](src/late-checks.ts) | The report's inputs: a Work's trace rebuilt from its events and Artifacts with no model, merges no Work made, and checks a Work's checks step skips |
| [`src/socket.ts`](src/socket.ts) | `@system/host-protocol/socket`, where a home's Host listens (`socketPath`, `operatorSocketPath`: the operator's socket is in a directory of mode 0700 that no sandbox binds) |
| [`src/process.ts`](src/process.ts) | Re-exports `socket.ts` for the previous release's updater (N-1, removed in the release after this one) |

The server side, `serveHost`, is in [`@system/host`](../host/src/README.md).

### Tests

[tests](tests/README.md) run over a real Unix socket, with a Host on the in-memory stand-ins of [test support](../testing/support/README.md). `operations.test.ts` iterates the table, so a new row is covered without a second list.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Host architecture](../../docs/architecture/host.md#commands) - the commands the table serves, upgrading on new code.
- [ADR-0011](../../docs/decisions/ADR-0011-human-caller-needs-a-terminal.md) - why an `operator` row needs a human at a
  terminal.
- [ADR-0016](../../docs/decisions/ADR-0016-the-gate-is-enforced-by-reachability.md) - why `operator` rows answer only
  on the operator socket.
- [Glossary: Authority](../../GLOSSARY.md#running-and-directing-work) - `operator`, `caller` and `worker`.
- [`@system/host`](../host/README.md) - the process that serves the table.
- [`@system/cli`](../cli/README.md) and [`@system/mcp`](../mcp/README.md) - the callers of the client.
- [source notes](src/README.md).

-----

<a id="model-experience"></a>
## Model Experience

Indirect consumer: nothing directly; [@system/mcp](../mcp/README.md) owns what a session sees.

-----

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- **N-1 re-export** — `process.ts` re-exports the socket paths for the previous release's updater; the release after
  this one removes it.
