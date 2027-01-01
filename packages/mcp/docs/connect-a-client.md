---
summary: How a client starts the MCP server on stdio, what each mode offers, what an open session takes of an update, and which skills go with it
covers: [packages/mcp/bin/mcp.ts]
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
| `--read-only` | The operations the table marks `read`. Not those it marks `local`: `account.list`, which shows the emails of Accounts, and `direction.list`, `topic.show` and `notes.show`, which can show what is private. In `status`, `todo.list` and `todo.history` the session is not told [what the operator is asked and answers](../../../docs/operations/coordinator-notes.md#from-another-device) |
| `--submit <machine>` | Those of `--read-only`, `work.submit`, `todo.add`, `todo.change`, `project.add`, `topic.add` and `research.change`. Neither `todo.ask` nor `todo.answer`. Not the notes, which [a device over HTTP](../../../docs/operations/coordinator-notes.md#from-another-device) can be given |

A tool that a mode leaves out does not exist for the client. A mistyped option ends the server with exit 2: it never serves every tool.

**A mode limits a client only where the client cannot choose the command**, as with the [forced command of a key](../../../docs/operations/connect-with-an-ssh-key.md). `--submit` sends the machine's name with every request, and the Host holds that machine to [its operations](../../host/docs/other-machines.md).

## After an update

A server that runs from an installed release looks after each call where `current` leads. When that is another release, also after going back, it replaces its tools with those of that release and sends `notifications/tools/list_changed`; the session stays open. When that release gives no tools, the session keeps those it has, and stderr says why once.

**Connect the server again** in an open session only when:

- it still lacks an operation or a field of the release after a call: its client does not read the list again, or its server does not follow;
- it has a mode and needs an operation that it did not have at its start;
- the instructions, which a client gets once, or the code of the server itself changed.

A server from a checkout keeps its tools until it is connected again.

## The skills

`system` and `intent` ship with each release for [a Coordinator](../../../docs/operations/connect-a-coordinator.md#the-skills). The method of `intent` is learned from [`grilling`](https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/productivity/grilling/SKILL.md) (MIT); the text is System's own.
