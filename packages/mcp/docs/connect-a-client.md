---
summary: How a client starts the MCP server on stdio, what each mode offers, and which skills go with it
covers: [packages/mcp/bin/mcp.ts]
<<<<<<< HEAD
related: ["[[packages/mcp/README]]", "[[docs/operations/connect-a-coordinator]]", "[[packages/api/README]]"]
=======
>>>>>>> 04d38eabad5eb2fe03519eed81dac32c589c28cc
---
# Connect a client

## Register it

For an installed Host, follow [Connect a Coordinator](../../../docs/operations/connect-a-coordinator.md). For another Host home, register `<home>/bin/system mcp`, which sets `SYSTEM_HOME` to [its own home](../../host/docs/host-home.md).

From a checkout, the command is `node /absolute/path/to/System/packages/mcp/bin/mcp.ts`, with the Node of the repository on the `PATH` of the client. `--env` is only for another home than `~/.system`. Claude Code takes it after the name `system`, Antigravity CLI and Codex CLI before it:

```sh
claude mcp add system --env SYSTEM_HOME=/path/to/home -- node /absolute/path/to/System/packages/mcp/bin/mcp.ts
```

## Modes

| Option | Tools |
| --- | --- |
| none | Every operation |
| `--read-only` | The operations the table marks `read`. Not `account.list`, which shows the emails of Accounts |
| `--submit <machine>` | Those of `--read-only`, `work.submit`, `todo.add`, `todo.change`, `project.add` and `topic.add` |

A tool that a mode leaves out does not exist for the client. A mistyped option ends the server with exit 2: it never serves every tool.

**A mode limits a client only where the client cannot choose the command**, as with the [forced command of a key](../../../docs/operations/connect-with-an-ssh-key.md). `--submit` sends the machine's name with every request, and the Host holds that machine to [its operations](../../host/docs/other-machines.md).

## The skills

Two skills ship with each release for a Coordinator, [on the Host's machine](../../../docs/operations/connect-a-coordinator.md) or [on another device](../../../docs/operations/mcp-over-tailnet.md#register-the-client). A Worker in this repository is not offered them.

- **`system`**: for each job the document that says how.
- **`intent`**: from what the operator said to a Task they recognise. Its method is learned from [`grilling`](https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/productivity/grilling/SKILL.md) (MIT); the text is System's own.
