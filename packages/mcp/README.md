# mcp

The MCP route to a Host: a stdio server that offers one tool per operation of the
caller contract in `packages/api`, and nothing else. Built on the official MCP SDK
(`@modelcontextprotocol/server`), which owns the protocol and the transport. A caller agent (a Claude Code
session, for example) uses it to submit a Work and to reopen it by ID.

## What is here

| File | What it does |
| --- | --- |
| `src/index.ts` | `createServer(callHost)`: loops over the operation table and registers a tool per operation. The tool name is the operation's with `.` shown as `_` (`work.submit` is `work_submit`); the description is the `summary`; the input and output schemas are the table's `params` and `result`; `readOnlyHint` is its `read`. A result is returned as pretty JSON text and as `structuredContent`. A failure is an in-band error (`isError`) with the Host's message. When the Host cannot be reached the text starts `not connected` and says that no new Work should be submitted to recover an old one. The server `instructions` tell the calling agent how to submit once, keep the Work ID, reopen with `work_show` and read the result. |
| `bin/mcp.ts` | The stdio entry. It reaches the Host through the socket in the Host home (`SYSTEM_HOME`, default `~/.system`). |

`work_submit` takes `task` as an object matching its Workflow: development requires
`title`, `goal` and `acceptance`; brainstorm requires `title` and `goal` and has no
criteria. Both allow `context` and `constraints`. A refusal names wrong paths and
the declared fields. Read the Task's canonical JSON text with `artifact_read` and
the Worker's criterion report on each change Attempt with `work_show`, including
blocked Attempts. Reports state evidence; System matches IDs and does not judge
its truth. The [work contract](../work/README.md#the-task-and-criterion-report)
owns the field and report rules.

No tool asks for a confirmation or an Approval. Nothing but protocol messages is
written to stdout; problems go to stderr.

## Use

An agent that calls a Host uses these tools first. The
[command line](../cli/README.md) offers the same operations and is for when the
server is not connected, and for a shell.

Register it with Claude Code from the repository checkout:

```sh
claude mcp add system -- node /absolute/path/to/System/packages/mcp/bin/mcp.ts
# a Host home that is not ~/.system:
claude mcp add system --env SYSTEM_HOME=/path/to/home -- node /absolute/path/to/System/packages/mcp/bin/mcp.ts
```

Or give one session the server with `claude --mcp-config system-mcp.json`:

```json
{
  "mcpServers": {
    "system": {
      "command": "node",
      "args": ["/absolute/path/to/System/packages/mcp/bin/mcp.ts"],
      "env": { "SYSTEM_HOME": "/path/to/home" }
    }
  }
}
```

Leave `env` out when the Host home is `~/.system`. Node 24 must be the `node` on the
`PATH` of the client, because the entry is TypeScript that Node runs directly.

## Generated from `packages/api`

The command line (`packages/cli`) and this server are both generated from the table
in `packages/api/src/index.ts`. Neither names an operation, so they cannot drift: an
operation added to the table appears in both, and the sync test fails if one route
misses it.

## Tests

`tests/mcp.test.ts` starts the real entry as a child process on stdio against a
stand-in Host on a real socket in a temporary `SYSTEM_HOME`, and speaks JSON-RPC to
it (`tests/support/client.ts`). Against a real Host it runs in
[`packages/host/tests/work.test.ts`](../host/tests/work.test.ts). The comparison
with the command line is `packages/cli/tests/sync.test.ts`.

Only the 2025 `initialize` handshake is driven by the tests, not the newer
stateless form.

`work_publish` takes `{ work: "<id>" }` and retries the Host's pull request Effect;
`work_show` reads the current pull request state from GitHub, reporting unknown
with the reason when GitHub cannot answer. Both preserve the Work's final status.
