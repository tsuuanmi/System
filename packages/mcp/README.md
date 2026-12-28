---
summary: Offers the operations of a Host as MCP tools, on stdio and over HTTP, and one model's answers on a machine without a Host
covers: [packages/mcp/src/index.ts]
related: ["[[packages/api/README]]", "[[packages/ui/README]]", "[[docs/operations/mcp-over-tailnet]]"]
---
# mcp

The MCP route to a Host: a server with one tool for each operation of the client contract in [`api`](../api/README.md), and nothing else. Beside it stands [a program for a machine without a Host](docs/ask-a-model.md), which passes questions to the model there.

## How it works

1. A client starts `system mcp` and speaks MCP with it on stdio. A device of the tailnet sends its requests [over HTTP](docs/serve-devices.md) instead.
2. `createServer` goes through the operation table, or the part of it that the [mode](docs/connect-a-client.md#modes) serves, and registers a tool for each operation. `work.submit` becomes `work_submit`. Description, schemas and the read-only hint come from the table.
3. The server's `instructions` tell the agent when to use System, which work goes to which Workflow, and how to submit once and read a result.
4. A call goes to the Host through the socket in the Host home. The Host validates it and answers [as the contract says](../api/README.md#the-contract).

## Contract

- The server of a Host's operations registers no tool by its name. An operation added to the table appears here and in the [command line](../cli/README.md), so the two cannot drift.
- No tool asks for a confirmation or an Approval.
- An answer may hold fields, and texts in a field of fixed texts, that this server does not know: a session keeps its server while the Host is updated. A missing field or a wrong type is an error.
- When the Host cannot be reached, the error says to submit no new Work to recover an old one.
- The `instructions` are the home of the choice of a Workflow. It comes first, because Claude Code [cuts them after 4,096 characters](https://code.claude.com/docs/en/mcp.md).
- `bin/mcp.ts` writes only protocol messages to stdout. Problems go to stderr.
- The settings hold only the SHA-256 of a token, and no refusal of a config repeats a value of it.

## Find what you need

| You want to | Read |
| --- | --- |
| Register the server, choose a mode, or find the skills of a Coordinator | [Connect a client](docs/connect-a-client.md) |
| Know what the row `mcp` runs, and what a request over HTTP gets | [Serve devices over HTTP](docs/serve-devices.md) |
| Turn that on, add a device, or take one back | [Use System's MCP tools from a device of your tailnet](../../docs/operations/mcp-over-tailnet.md) |
| Ask the model of a machine without a Host | [Ask a model](docs/ask-a-model.md) |

## Settings

Row `mcp`. Without `devices`, or with an empty list, it starts nothing. With one it needs `serve`. The settings of the other program are in [Ask a model](docs/ask-a-model.md#settings).

| Setting | Meaning |
| --- | --- |
| `serve.https` | The port of the address, such as 8444 |
| `serve.command` | `tailscale` and its options, as a list. Default `[tailscale]` |
| `devices` | The entries, one for each device. No two share a name or a token |
| `devices[].name` | Lower-case letters, digits and single hyphens, at most 40 characters. With `submit` it is the name of the [machine](../host/README.md#other-machines), which the row `machines` need not list |
| `devices[].mode` | `read-only` or `submit`. No mode serves every tool |
| `devices[].token` | `sha256:` and the SHA-256 of the token, in lower-case hex |
| `devices[].until` | The last day the entry holds, `YYYY-MM-DD` in the Host's time zone |
| `devices[].works` | Optional, for `submit`: the most unfinished Works of the device, at least 1. [What holds without it](../host/README.md#other-machines). Take it out [before a way back](../../docs/operations/setup.md#update-and-go-back) to a release that does not know it |

## Code

| Path | Holds | Held by |
| --- | --- | --- |
| `src/index.ts` | `createServer`, the modes, the `instructions` | `tests/mcp.test.ts` |
| `bin/mcp.ts` | The entry on stdio | `tests/mcp.test.ts` |
| `src/row.ts` | The row, and the rules of a name, a token and a last day. It loads no code of the MCP SDK into the Host | `tests/row.test.ts` |
| `src/http.ts`, `bin/http.ts` | The HTTP server, which judges each token, and its process | `tests/row.test.ts` |
| `src/gateway.ts`, `bin/gateway.ts` | The program that answers `model_ask` | `tests/gateway.test.ts` |
| `skills/` | The skills `system` and `intent` | `tests/mcp.test.ts` |

Test it: `node --test packages/mcp/tests/*.test.ts`, against a stand-in Host, `tailscale` and `llama-server`. `packages/host/tests/work.test.ts` and `packages/host/tests/mcp.test.ts` use a real Host. No test runs the real `llama-server`, and only one, in `tests/gateway.test.ts`, speaks the stateless form of 2026-07-28; the others speak the 2025 handshake.

## Connected

Called by the clients of a Coordinator and by the devices the row lists. The [Host](../host/README.md#other-machines) reads the row's entries to know which device may submit. [`ui/beside`](../ui/src/beside.ts) keeps the row's process running. Built on the [official MCP SDK](../README.md#built-on). Why no tool asks for an Approval: [ADR-0009](../../docs/decisions/ADR-0009-development-phase.md).
