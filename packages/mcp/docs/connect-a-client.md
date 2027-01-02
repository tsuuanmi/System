---
summary: How a client starts the MCP server on stdio, what each mode offers, how a call waits for a Work, how a session subscribes to events, what an open session takes of an update, and how a client gets the skills
covers: [packages/mcp/bin/mcp.ts, packages/mcp/src/wait.ts, packages/mcp/src/events.ts, packages/mcp/src/skills.ts, packages/mcp/src/extension.ts, packages/host/src/skills.ts]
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

## Wait for a Work

`work_wait` is in every mode, and answers by what the request brings:

| The request | The answer for a Work that runs |
| --- | --- |
| Declares the extension `io.modelcontextprotocol/tasks`, on revision 2026-07-28 | A task at once, also with a `limit`, which a task does not use |
| Has a `limit` | The outcome when the Work ends, or `running` when the limit is over. It sends progress every 5 seconds to a client that gave a progress token |
| Neither | The outcome, or `running` after at most 20 seconds |

For a Work that has ended, the answer is its outcome in all three.

- **A task is the wait, not the Work.** `tasks/cancel`, a closed session and a lost connection never stop the Work. The server keeps nothing of a cancel: `tasks/get` goes on telling how the Work is.
- **`tasks/get`** says `working` and what the Work waits for, then `completed` with what `work_wait` gives for the ended Work, also for one that failed or was cancelled.
- **No task is stored.** Its ID holds the ID of the Work, and each question is answered from the Host, under the rights of the session that asks. So it holds over a new session, server or Host, and never expires.
- **On stdio the server outlives its Host.** While no Host answers, a task stays `working` and says so, and a call with a `limit` asks again until the limit.
- **Over HTTP the server ends with its Host**, and a restart breaks a call off without an answer: call again once the Host is back. Until then nothing answers for a task either; the server of the next Host does, under the same ID.
- **A call with a `limit` that begins without a Host** says `not connected`. One whose Host is there and does not answer ends with `not_answering`, a few seconds after the limit at the latest.
- **An ID of no Work** of this Host gets `Task not found`.
- **A client can end a long call** before its `limit`: give a shorter one.

## Subscribe to events

A session that subscribes is told that something happened and need not ask again and again. System sends events to nobody else. There are two:

| Event | When | Arguments, each optional | What it holds |
| --- | --- | --- | --- |
| `work.ended` | A Work succeeded, failed or was cancelled | `work`, `project` | `work`, `project` where the Work has one, `status`, `endedAt` |
| `question.answered` | The operator answered a [question of a work list](../../../docs/operations/list-of-the-work.md#ask-the-operator), in whichever session. A question that was withdrawn, or that ended with its pull requests, gives none | `project` | `project`, `item`, `answeredAt` |

**An event is a reason to look, never an order or an Approval.** It holds no title, reason or answer: read those with `work_show` and `todo_list`.

- **A session is told what it may read.** `work.ended` is of every Work that `work_list` gives. `question.answered` is, for a device, only of [the Projects whose notes the settings give it](../../../docs/operations/coordinator-notes.md#from-another-device), and a read-only session gets none; neither is told that something was left out. The Host looks at the settings at each question, and gives a device that they no longer name nothing more. Over HTTP a subscription [ends with the last day of the token](../../../docs/operations/mcp-over-tailnet.md#add-a-device).
- **Only what happens after the subscription is told.** Subscribe first, then look once with `work_show` or `todo_list`: what ended before gives no event.
- **How often.** While a client is subscribed, the server asks the Host at most every 5 seconds for each subscription, and holds a faster poll back until then; a poll that repeats a cursor within that time gets the same answer. It tells a client that polls to come every 15 seconds. Without a subscription it asks nothing.
- **Going on.** The client keeps the cursor and the server stores nothing, so a new session, server or Host goes on from it. An event that is given again has the same `eventId`. `truncated` says that events are missing: those over 7 days old are not given, nor one that was recorded over a minute after its time, and after a cursor that the Host cannot read only what comes from then on.
- **While no Host answers, or it refuses**, as while its settings cannot be read, a stream on stdio tells an error and goes on by itself. Over HTTP it does so after a refusal. When the Host stops, a stream over HTTP ends with it: subscribe again with the last cursor.

### Which clients take them

The server offers events to a client of the revision 2026-07-28 of MCP, as the extension `io.modelcontextprotocol/events`, by poll and by push and without webhooks. Any other client sees of it only the tool `event_list`.

| Client, as of 2027-01-02 | Events |
| --- | --- |
| Claude Code | In public beta, by poll and push: [what it needs](#turn-them-on-in-claude-code) |
| Another | Not known: look whether it takes the extension |

**Without events**, [wait for the Work](#wait-for-a-work), and look with `status` or `todo_list` for an answer when you take up the work again, not in a loop. `event_list` is what the server asks the Host; a session has no need to call it.

#### Turn them on in Claude Code

As of 2027-01-02, by "Subscribe to events from an MCP server" in [its page on MCP](https://code.claude.com/docs/en/mcp.md). It needs:

- version 2.1.345 or later, signed in with claude.ai on a Pro, Max or Ultra plan, without an LLM gateway and with its fetching of feature flags on;
- a local, interactive session in a terminal, with Code Mode off, a model that supports auto mode, and a permission mode that allows it: `bypassPermissions` and `dontAsk` are among those that do not;
- the server `system` added to Claude Code itself, [on stdio](#register-it) or [over HTTP](../../../docs/operations/mcp-over-tailnet.md#register-the-client), and not as a connector of claude.ai.

1. Start it with the events on:

   ```sh
   CLAUDE_CODE_EXPERIMENTAL_MCP_EVENTS=1 claude
   ```

2. Ask Claude which events it can subscribe to, name one, and approve the prompt.
3. If it has no tool for events, start a new session with `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=0` set as well.

Leaving Claude Code or `/clear` ends a subscription. After 20 answers to events without a message from you, Claude stops answering them.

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
