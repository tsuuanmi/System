---
summary: Offers the operations of a Host as MCP tools, on stdio and over HTTP, and one model's answers on a machine without a Host
covers: [packages/mcp/src/index.ts]
---
# mcp

The MCP route to a Host: a server with one tool for each operation of the client contract in [`api`](../api/README.md). Beside it stands a program for [a model on a machine without a Host](docs/ask-a-model.md).

## How it works

1. A client starts `system mcp` on stdio, or sends its requests [over HTTP](docs/serve-devices.md) from another device.
2. `createServer` registers a tool for each operation that the [mode](docs/connect-a-client.md#modes) serves, and gives `instructions` on when and how to use System.
3. A call goes to the Host through the socket in the Host home.

## Contract

- It offers the same operations as the [command line](../cli/README.md).
- No tool asks for a confirmation or an Approval.
- The server passes on fields and texts it does not know: a session keeps it while the Host is updated.
- The `instructions` are the home of the choice of a Workflow, which comes first: Claude Code cuts them [after 4,096 characters](https://code.claude.com/docs/en/mcp.md).
- `bin/mcp.ts` writes only protocol messages to stdout.
- The settings hold only the SHA-256 of a token, and no refusal of a config repeats a value of it.

## Find what you need

| You want to | Read |
| --- | --- |
| Register the server, choose a mode, or find the skills | [Connect a client](docs/connect-a-client.md) |
| Know what a wrong config of the row `mcp` does | [Serve devices over HTTP](docs/serve-devices.md) |
| Add a device, or take one back | [Use System's MCP tools from a device of your tailnet](../../docs/operations/mcp-over-tailnet.md) |
| Ask the model of a machine without a Host | [Ask a model](docs/ask-a-model.md) |

## Settings

Row `mcp`. Without `devices` it starts nothing. With one it needs `serve`.

| Setting | Meaning |
| --- | --- |
| `serve.https` | The port of the address |
| `serve.command` | `tailscale` and its options, as a list. Default `[tailscale]` |
| `devices` | The entries, one for each device. No two share a name or a token |
| `devices[].name` | Lower-case letters, digits and single hyphens, at most 40 characters. With `submit` it is the name of the [machine](../host/docs/other-machines.md) |
| `devices[].mode` | `read-only` or `submit`. Neither serves every tool |
| `devices[].token` | `sha256:` and the SHA-256 of the token, in lower-case hex |
| `devices[].until` | The last day the entry holds, `YYYY-MM-DD` in the Host's time zone |
| `devices[].works` | Optional, for `submit`: the most unfinished Works of the device, at least 1 ([default](../host/docs/other-machines.md)). Take it out [before a way back](../../docs/operations/update.md) to a release that does not know it |
