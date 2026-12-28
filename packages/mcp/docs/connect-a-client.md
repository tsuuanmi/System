---
summary: How a client starts the MCP server on stdio, what each mode offers, and which skills go with it
covers: [packages/mcp/bin/mcp.ts]
related: ["[[packages/mcp/README]]", "[[docs/operations/setup]]", "[[packages/api/README]]"]
---
# Connect a client

Part of [mcp](../README.md). Code: `bin/mcp.ts`. The [command line](../../cli/README.md) offers the same operations, for a shell and for when the server is not connected.

## Register it

For an installed Host, follow [Connect a Coordinator](../../../docs/operations/connect-a-coordinator.md). From a checkout, `node` and the path of the entry take the place of `~/.local/bin/system mcp`:

```sh
claude mcp add system -- node /absolute/path/to/System/packages/mcp/bin/mcp.ts
```

`node` on the `PATH` of the client must be Node 24, which runs the TypeScript directly.

| You want | Do |
| --- | --- |
| Another Host home than `~/.system`, installed | Register `<home>/bin/system mcp`. It sets `SYSTEM_HOME` to [its own home](../../host/docs/host-home.md), whatever the client gives |
| Another Host home, from a checkout | Give `--env SYSTEM_HOME=/path/to/home`: after the name `system` in Claude Code, before it in Antigravity CLI and Codex CLI |
| The server for one Claude Code session | `claude --mcp-config <file>`, a JSON file with `command`, `args` and `env` under `mcpServers.system` |

## Modes

| Option | Tools |
| --- | --- |
| none | Every operation |
| `--read-only` | The operations the table marks `read`, among them `todo.list`, the [whole work list](../../api/docs/work-list.md#read-the-whole-list). Not `account.list`, which shows the emails of Accounts |
| `--submit <machine>` | Those of `--read-only`, `work.submit`, `todo.add` and `todo.change` |

The `instructions` of each mode say what its session can do. A tool that a mode leaves out is answered as one that does not exist, and the Host is not asked. Both options at once, an unknown argument or a name that does not fit ends the server with a usage error, exit 2: a mistyped option never serves every tool.

**`--read-only` limits a client only where the client cannot choose the command**, as with the [forced command of a key](../../../docs/operations/connect-with-an-ssh-key.md).

`--submit` is for such a key too ([Submit from another device](../../../docs/operations/connect-with-an-ssh-key.md#before-a-key-that-submits)). It sends the machine's name with every request, and the Host holds that machine to [its operations](../../api/docs/call-an-operation.md#a-session-on-another-machine) whatever this process serves.

## The skills

Two skills ship with each release, for a Coordinator session of any repository. A client reaches them [on the Host's machine](../../../docs/operations/connect-a-coordinator.md) or [on another device](../../../docs/operations/mcp-over-tailnet.md#register-the-client). They are not in `.agents/skills`, so a Worker in this repository is not offered them.

- **`system`**: what a session needs before it can choose, such as when to ask the operator, and for each job the document that says how.
- **`intent`**: from what the operator said to a Task they recognise. `system` sends a Coordinator to it by its path, so it needs no link of its own. Its section "Before a Task is submitted" is for every Task that changes a repository. Its method, rounds of questions with a recommended answer and facts looked up instead of asked, is learned from [`grilling`](https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/productivity/grilling/SKILL.md) (MIT). The text is System's own.
