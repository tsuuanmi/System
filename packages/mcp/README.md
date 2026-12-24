# mcp

The MCP route to a Host: a stdio server that offers one tool per operation of the
client contract in `packages/api`, and nothing else
([read-only mode](#read-only-mode) and [submit mode](#submit-mode) serve fewer). Built on the official MCP SDK
(`@modelcontextprotocol/server`), which owns the protocol and the transport. A Coordinator (a Claude Code
session, for example) uses it to submit a Work and to reopen it by ID.

## What is here

| File | What it does |
| --- | --- |
| `src/index.ts` | `createServer(callHost, mode)`: loops over the operation table, or over the part of it a mode serves, and registers a tool per operation. The tool name is the operation's with `.` shown as `_` (`work.submit` is `work_submit`); the description is the `summary`; the input and output schemas are the table's `params` and `result`; `readOnlyHint` is its `read`. The server advertises the input schema and leaves validating to the Host. The output schema it advertises, and checks each answer against, allows further fields at every depth: a session keeps its server while the Host is updated, and passes on what a newer Host adds. A missing field or a wrong type is an error. Answers and errors are those of the [client contract](../api/README.md#the-contract); when the Host cannot be reached the text adds that no new Work should be submitted to recover an old one. The server `instructions` tell the calling agent when to use System, which kind of work goes to which Workflow, how to submit once, keep the Work ID, reopen with `work_show` and read the result. They are the home of the choice of a Workflow, which comes first because Claude Code [cuts them after 4,096 characters](https://code.claude.com/docs/en/mcp.md). |
| `bin/mcp.ts` | The stdio entry. It reaches the Host through the socket in the Host home (`SYSTEM_HOME`, default `~/.system`). It takes `--read-only` or `--submit <machine>`, not both; anything else, and a name that does not fit, ends it with a usage error (exit 2). |
| `skills/system/SKILL.md` | The skill `system`, for a Coordinator session of any repository on the machine of the Host: what every session needs before it can choose, such as when to ask the operator, and for each job the document that says how. It refers to the `instructions` for the choice of a Workflow. It ships with each release, and [Connect a Coordinator](../../docs/operations/setup.md#connect-a-coordinator) says how each client reaches it; it is not in `.agents/skills`, so a Worker in this repository is not offered it. |
| `skills/intent/SKILL.md` | The skill `intent`, for the same session, from what the operator said to a Task they recognise: what to look up, which few questions are theirs, and the comparison of the Task with their words before it is submitted. `system` sends a Coordinator to it by its path, so a client without a link to it reaches it too. Its section "Before a Task is submitted" is for every Task that changes a repository, whatever it began with. Its method of rounds of questions with a recommended answer, and of looking facts up instead of asking them, is learned from the skill [`grilling`](https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/productivity/grilling/SKILL.md) (MIT); its text is System's own. |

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

Register it from the repository checkout, with Claude Code:

```sh
claude mcp add system -- node /absolute/path/to/System/packages/mcp/bin/mcp.ts
# a Host home that is not ~/.system:
claude mcp add system --env SYSTEM_HOME=/path/to/home -- node /absolute/path/to/System/packages/mcp/bin/mcp.ts
```

With Antigravity CLI, where flags come before the server's name, or with Codex CLI
(no Codex session has called the server yet):

```sh
agy mcp add system node /absolute/path/to/System/packages/mcp/bin/mcp.ts
codex mcp add system -- node /absolute/path/to/System/packages/mcp/bin/mcp.ts
# a Host home that is not ~/.system:
agy mcp add --env SYSTEM_HOME=/path/to/home system node /absolute/path/to/System/packages/mcp/bin/mcp.ts
codex mcp add --env SYSTEM_HOME=/path/to/home system -- node /absolute/path/to/System/packages/mcp/bin/mcp.ts
```

For an installed Host, and for how each client reaches these skills and asks
before a command, see
[Connect a Coordinator](../../docs/operations/setup.md#connect-a-coordinator).

Or give one Claude Code session the server with `claude --mcp-config system-mcp.json`:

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

## Read-only mode

With `--read-only` (`system mcp --read-only` on an [installed Host](../../docs/operations/setup.md#install-the-host))
the server registers only the operations the table marks `read`, `todo.list` (the
[whole work list](../api/README.md#the-whole-work-list)) among them, and not
`account.list`, which shows the emails of Accounts. A call of another tool is
answered as a tool that does not exist and does not reach the Host. The server
`instructions` say that the session can read but not submit, and to call `status`
first when the operator asks how System is doing. The flag limits the
client only where the client cannot choose the command:
[Read from another device](../../docs/operations/setup.md#read-from-another-device).

## Submit mode

With `--submit <machine>` the server registers the operations of the read-only mode,
`work.submit`, `todo.add` and `todo.change`, and sends the machine's name with every
request. It is for the forced command of a key
([Submit from another device](../../docs/operations/setup.md#submit-from-another-device)).
The list of operations is in the [client contract](../api/README.md#a-session-on-another-machine),
and the Host holds the machine to it whatever this process serves. The server
`instructions` of this mode say to call `status` first, how to choose the key of a Work,
what the session can and cannot do, and that merging and releasing are done on the Host's
machine.

## Generated from `packages/api`

The command line (`packages/cli`) and this server are both generated from the table
in `packages/api/src/index.ts`. Neither names an operation, so they cannot drift: an
operation added to the table appears in both. `tests/mcp.test.ts` fails if this server
misses one, and `packages/cli/tests/cli.test.ts` if the command line does.

## Tests

`tests/mcp.test.ts` starts the real entry as a child process on stdio against a
stand-in Host on a real socket in a temporary `SYSTEM_HOME`, and speaks JSON-RPC to
it (`tests/support/client.ts`). Against a real Host it runs in
[`packages/host/tests/work.test.ts`](../host/tests/work.test.ts). The comparison
with the command line, of answers and errors, is
`packages/cli/tests/sync.test.ts`.

Only the 2025 `initialize` handshake is driven by the tests, not the newer
stateless form.

`work_publish` takes `{ work: "<id>" }` and retries the Host's pull request Effect;
`work_show` reads the current pull request state from GitHub, reporting unknown
with the reason when GitHub cannot answer. Both preserve the Work's final status.
