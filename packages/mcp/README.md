---
summary: Offers the operations of a Host as MCP tools, and System's skills, on stdio and over HTTP, and one model's answers on a machine without a Host
covers: [packages/mcp/src/index.ts]
---
# mcp

The MCP route to a Host: a server with one tool for each operation of the client contract in [`api`](../api/README.md).

## How it works

A client starts `system mcp` on stdio, or sends its requests [over HTTP](docs/serve-devices.md). `createServer` registers a tool for each operation that the [mode](docs/connect-a-client.md#modes) serves, and the two of the notes for a device with `notes`, and a call goes to the Host through the socket in the Host home. Beside the tools it serves [the common skills](docs/connect-a-client.md#the-skills), which it reads from its own release.

## Contract

- No tool asks for a confirmation or an Approval.
- `work_wait` [answers with a task](docs/connect-a-client.md#wait-for-a-work) where the client takes one. No task and no end of a wait changes the Work.
- A session that [subscribed](docs/connect-a-client.md#subscribe-to-events) is told that a Work ended or that the operator answered, in IDs, a status and a time alone. The Host decides what it may be told, and nothing is stored.
- The server passes on fields and texts it does not know: a session keeps it while the Host is updated.
- A session on stdio that a release started [takes the tools and the skills of the release](docs/connect-a-client.md#after-an-update) that `current` names. Its mode never gives it an operation that it did not have at its start.
- The `instructions` of each mode send a session to the skill `system`, and to `skill_read` for it. Those of the full mode name the [steps of a research](../../docs/operations/ask-for-research.md) and are the home of the choice of a Workflow, which comes first: Claude Code cuts them [after 4,096 characters](https://code.claude.com/docs/en/mcp.md).
- `bin/mcp.ts` writes only protocol messages to stdout.
- The settings hold only the SHA-256 of a token, and no refusal of a config repeats a value of it.

## Find what you need

| You want to | Read |
| --- | --- |
| Register the server, choose a mode, wait for a Work, subscribe to events, or find the skills | [Connect a client](docs/connect-a-client.md) |
| Know what a wrong config of the row `mcp` does | [Serve devices over HTTP](docs/serve-devices.md) |
| Read the row's log, or know when its address is served | [The address, the log and the path](../beside/docs/address-and-log.md) |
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
| `devices[].notes` | Optional, for `submit` only: the names of the Projects whose [notes](../../docs/operations/coordinator-notes.md#from-another-device) the device reads and adds to, and of which it is told the questions to the operator and the answers, each once. Missing or `[]` is none. Take it out before a way back too |
