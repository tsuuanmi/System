---
summary: How a client starts the MCP server on stdio, what each mode offers, what an open session takes of an update, and how a client gets the skills
covers: [packages/mcp/bin/mcp.ts, packages/mcp/src/skills.ts, packages/mcp/src/extension.ts, packages/host/src/skills.ts]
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

A server that runs from an installed release looks after each call where `current` leads. When that is another release, also after going back, it replaces its tools and [skills](#the-skills) with those of that release and sends `notifications/tools/list_changed`, and `notifications/resources/list_changed` when a skill differs; the session stays open. When that release gives no tools, the session keeps the tools and skills it has; when it lacks only the skills, or one of them is missing or malformed, the session keeps the skills it has. stderr says why once.

**Connect the server again** in an open session only when:

- it still lacks an operation or a field of the release after a call: its client does not read the list again, or its server does not follow;
- it has a mode and needs an operation that it did not have at its start;
- the instructions, which a client gets once, or the code of the server itself changed.

A server from a checkout keeps its tools and skills until it is connected again.

## The skills

Four skills are common: `system` and `intent`, for [a Coordinator](../../../docs/operations/connect-a-coordinator.md#the-skills), and `test` and `verify`, which the steps of [`development`](../../work/workflows/development.yml) name. `commonSkills` in [`src/skills.ts`](../src/skills.ts) finds them in a release, for each way that a client gets them:

| Way | For | What it gives |
| --- | --- | --- |
| Skills extension of MCP: `skills/list`, `skills/get`, `resources/read` | A client that asks for it, in every mode | The four, each file with its digest |
| `skill_read`, or `system skill read` | Every other client, in every mode | Without `page` the list with the descriptions; with a name that skill; with a path, such as `docs/operations/write-a-task.md`, that page |
| Links in the home directory | The clients on the Host's machine | The four, [at each update](../../../docs/operations/connect-a-coordinator.md#the-skills) |

- **A client that has a skill by a link and over MCP shows it twice**, as `verify` and `system:verify`. Both have one text while the session has the skills of the release that `current` names.
- **`skill_read` reads only the release that the Host runs**: a Markdown file under `docs/`, `packages/` or `.agents/`. It refuses `..`, a path from the root, a link and `node_modules`, so it gives no file of the Host home.
- **A skill that is missing or malformed takes no tool away.** A server that starts leaves it out of the extension and says once on stderr which one and why. `skill_read` without `page` names in `unreadable`, with the reason, a skill that lacks its file, its header or its description, or whose header does not have the name of its directory.
- **The extension gives what the session has**: on stdio the skills of the release it follows, over HTTP those of the Host's release.

The method of `intent` is learned from [`grilling`](https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/productivity/grilling/SKILL.md) (MIT); the text is System's own.
