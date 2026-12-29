# mcp

The MCP route to a Host: a server that offers one tool per operation of the
client contract in `packages/api`, and nothing else
([read-only mode](#read-only-mode) and [submit mode](#submit-mode) serve fewer), on stdio and, for
other devices, [over HTTP](#over-http). A Coordinator (a Claude Code
session, for example) uses it to submit a Work and to reopen it by ID. Beside it stands one program for a
machine without a Host, which offers no operation of a Host but
[one question to the model of that machine](#a-question-to-the-model-of-a-machine-without-a-host).
Both are built on the official MCP SDK (`@modelcontextprotocol/server`), which owns the protocol and the transport.

## What is here

| File | What it does |
| --- | --- |
| `src/index.ts` | `createServer(callHost, mode)`: loops over the operation table, or over the part of it a mode serves, and registers a tool per operation. The tool name is the operation's with `.` shown as `_` (`work.submit` is `work_submit`); the description is the `summary`; the input and output schemas are the table's `params` and `result`; `readOnlyHint` is its `read`. The server advertises the input schema and leaves validating to the Host. The output schema it advertises, and checks each answer against, allows, at every depth, further fields and an unknown text in a field of fixed texts, such as the `state` of a Worker: a session keeps its server while the Host is updated, and passes on what a newer Host adds. A missing field or a wrong type is an error. Answers and errors are those of the [client contract](../api/README.md#the-contract); when the Host cannot be reached the text adds that no new Work should be submitted to recover an old one. The server `instructions` tell the calling agent when to use System, which kind of work goes to which Workflow, how to submit once, keep the Work ID, reopen with `work_show` and read the result. They are the home of the choice of a Workflow, which comes first because Claude Code [cuts them after 4,096 characters](https://code.claude.com/docs/en/mcp.md). |
| `bin/mcp.ts` | The stdio entry. It reaches the Host through the socket in the Host home (`SYSTEM_HOME`, default `~/.system`). It takes `--read-only` or `--submit <machine>`, not both; anything else, and a name that does not fit, ends it with a usage error (exit 2). |
| `src/row.ts` | The `mcp` row of the Host (`@system/mcp/row`): checks its config, and runs `bin/http.ts` and `tailscale serve` for it, both kept by [`ui/beside`](../ui/src/beside.ts). It loads no code of the MCP SDK. The rules of a name, a token and a last day are here, for the row and for `bin/gateway.ts`. |
| `src/http.ts`, `bin/http.ts` | The server of [streamable HTTP](#over-http), which judges each token, and the process of the row that runs it. |
| `src/gateway.ts`, `bin/gateway.ts` | The program that answers [`model_ask`](#a-question-to-the-model-of-a-machine-without-a-host) on a machine without a Host. It runs the same HTTP server. |
| `skills/system/SKILL.md` | The skill `system`, for a Coordinator session of any repository on the machine of the Host: what every session needs before it can choose, such as when to ask the operator, and for each job the document that says how. A session on another device it leads to [the guide of the token](../../docs/operations/mcp-over-tailnet.md), which also says [how a client there reaches the skill](../../docs/operations/mcp-over-tailnet.md#register-the-client). It refers to the `instructions` for the choice of a Workflow. It ships with each release, and [Connect a Coordinator](../../docs/operations/setup.md#connect-a-coordinator) says how each client on the machine of the Host reaches it; it is not in `.agents/skills`, so a Worker in this repository is not offered it. |
| `skills/intent/SKILL.md` | The skill `intent`, for the same session, from what the operator said to a Task they recognise: what to look up, which few questions are theirs, and the comparison of the Task with their words and with the repository before it is submitted. `system` sends a Coordinator to it by its path, so a client without a link to it reaches it too. Its section "Before a Task is submitted" is for every Task that changes a repository, whatever it began with. Its method of rounds of questions with a recommended answer, and of looking facts up instead of asking them, is learned from the skill [`grilling`](https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/productivity/grilling/SKILL.md) (MIT); its text is System's own. |

No tool asks for a confirmation or an Approval. `bin/mcp.ts` writes nothing but protocol
messages to stdout; problems go to stderr.

## Use

An agent that calls a Host uses these tools first. The
[command line](../cli/README.md) offers the same operations and is for when the
server is not connected, and for a shell.

[Connect a Coordinator](../../docs/operations/setup.md#connect-a-coordinator) registers it with
each client, for an installed Host. From a checkout, `node` and the path of the entry stand in
place of `~/.local/bin/system mcp`, as here with Claude Code:

```sh
claude mcp add system -- node /absolute/path/to/System/packages/mcp/bin/mcp.ts
```

For a Host home that is not `~/.system`, an installed Host is chosen by its launcher: register
`<home>/bin/system mcp`, which sets `SYSTEM_HOME` to [its own home](../host/README.md#the-host-home)
whatever the client gives. The entry of a checkout takes `--env SYSTEM_HOME=/path/to/home`: after the
name `system` in Claude Code, before it in Antigravity CLI and Codex CLI. For one Claude Code session,
`claude --mcp-config <file>` takes a JSON file with `command`, `args` and `env` under
`mcpServers.system`.

Node 24 must be the `node` on the `PATH` of the client, because the entry is TypeScript that Node runs directly.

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
`work.submit`, `todo.add`, `todo.change`, `project.add` and `topic.add`, and sends the machine's name with every
request. It is for the forced command of a key
([Submit from another device](../../docs/operations/setup.md#submit-from-another-device)).
The list of operations is in the [client contract](../api/README.md#a-session-on-another-machine),
and the Host holds the machine to it whatever this process serves. The server
`instructions` of this mode say to call `status` first, how to choose the key of a Work,
what the session can and cannot do, and that merging and releasing are done on the Host's
machine.

## Over HTTP

The row `mcp` of the [Profile](../host/README.md#rows) serves the read-only and the submit mode to
other devices of the tailnet.
[Use System's MCP tools from a device of your tailnet](../../docs/operations/mcp-over-tailnet.md) says how to turn it
on, add a device and take it back, and
[who can reach it](../../docs/operations/mcp-over-tailnet.md#what-is-left-open).

| Setting | What it is |
| --- | --- |
| `serve.https` | The port of the address, such as 8444. |
| `serve.command` | `tailscale` and its options, as a list; default `[tailscale]`. |
| `devices` | The entries, one for each device. |
| `devices[].name` | Lower-case letters, digits and single hyphens, at most 40 characters. In `submit` mode the name of the [machine](../host/README.md#other-machines); the entry is enough, and the `machines` row need not list it. |
| `devices[].mode` | `read-only` or `submit`. No mode serves every tool. |
| `devices[].token` | `sha256:` and the SHA-256 of the token in hex. System never holds the token. |
| `devices[].until` | The last day the entry holds, `YYYY-MM-DD` in the Host's time zone. |
| `devices[].works` | Optional, for `submit` mode: the most unfinished Works of the device, a whole number of at least 1. [What holds without it](../host/README.md#other-machines). Take it out [before a way back](../../docs/operations/setup.md#update-and-go-back) to a release that does not know it. |

Without `devices`, or with an empty list, the row starts nothing; with one it needs `serve`. Two
entries with one name or one token are refused. A config that does not fit, or has a setting the row
does not know, is refused with a reason that repeats no value: a Host does not boot with it, and a
running Host keeps the server it has, [refuses each request made for a machine](../host/README.md#other-machines)
and says why in `host.status`. `host check` starts nothing.

**The server is a process of its own** on a free port of 127.0.0.1, started once the Host serves,
and given its address, started again and ended as [the dashboard's page](../ui/README.md#the-row-of-the-host)
is, `tailscale serve` [included](../ui/README.md#the-address-of-the-row): the log says
`mcp: the server …` and `mcp: the address …`. It is given `SYSTEM_HOME`, the Host's `TZ`, the path
and the entries, by the environment. A running Host applies a change of the row by ending the process
and starting another, under a new path; clients keep their address. `disabled: true` on the row ends
it at once too, although `pendingRestart` names the row.

**A request** outside `/<path>/` gets 403, and one without the token of an entry, or past that
entry's last day, gets 401, each before its body is read, with no body in the answer. The SHA-256 of
the token is compared with that of every entry, in constant time. An accepted request is answered by
the server of the entry's mode, made for it by `createMcpHandler` of the SDK, which serves clients of
the 2025 handshake without a session and refuses a body over 4 MiB. It reaches the Host by its socket
as `bin/mcp.ts` does, in `submit` mode under the entry's name.

## A question to the model of a machine without a Host

`bin/gateway.ts` is for a machine that runs a language model and no Host. A device that holds private
notes asks that model about them over MCP, straight from the one machine to the other: the question
does not pass through the Host's machine. The program offers one tool, `model_ask`. It needs a checkout
with its packages installed and Node 24, but no Host and no Host home, and it does not start, stop or
configure the model server, which is `llama-server` of llama.cpp or one that answers
`POST /v1/chat/completions` in the same way.

```sh
node packages/mcp/bin/gateway.ts settings.json
```

```json
{
  "listen": { "address": "192.0.2.10", "port": 8445 },
  "model": "http://127.0.0.1:8080",
  "devices": [
    { "name": "laptop", "tools": ["model_ask"], "token": "sha256:<the 64 hex digits>", "until": "2027-01-26" }
  ]
}
```

| Setting | What it is |
| --- | --- |
| `listen.address` | The one IP address of the machine to listen on. One that listens for everybody, such as `0.0.0.0` or `::`, is refused, and so is a name. |
| `listen.port` | The port; 0 takes a free one, which the first line on stderr says. |
| `model` | The address of the model server: `http://`, an IP address of loopback and the port. A name is refused, `localhost` too. |
| `devices` | The entries, one for each device. `name`, `token` and `until` have the rules of the [row's entries](#over-http); the last day is one of the program's time zone. |
| `devices[].tools` | What the entry may use: a list of `model_ask`, the one value there is. |

The file is read once, at the start. One that is not JSON or does not fit, has a setting the program does not
know, or two entries with one name or one token ends the program with exit code 2 and a reason that
repeats no value of it. An address that cannot be listened on ends it with exit code 1.

**The tool** takes `system`, `prompt` and `max_tokens`, from 1 to 8192, and gives `text`, `model` and `finish` as
the model server gave them. `finish` is `stop` for a whole answer and `length` for one cut at `max_tokens`. One
question is worked on at a time, whichever device asks. The request to the model server ends when the
client closes its connection, or after 10 minutes. A client of the 2025 handshake that cancels a call and keeps the
connection does not end it. A client of the stateless form that asks with Node's `fetch` gives up after five minutes by default, with
`HeadersTimeoutError`, because the answer begins only when it is whole; one of the 2025 handshake is not cut then.

**A fault** is a tool error with a fixed text, which repeats nothing of the question or of the model server:

| Begins with | When |
| --- | --- |
| `busy` | The model server does not answer at its address, answers 503 (it loads its model) or 429, or works on another question that came through the program. |
| `too_long` | The text does not fit the context of the model: the model server answers 400 with `exceed_context_size_error`. |
| `failed` | Any other fault, such as arguments that do not fit the schema, the time limit, or an answer of the model server that is over 4 MiB or has no text. |

A message that is no call by the protocol, such as one whose `arguments` are not an object, gets a protocol error in place of
a fault and does not reach the tool.

**The log** is one line of JSON on stdout for each call that reaches the tool: `time`, the `name` of the entry, `tool`, the
characters of `system`, `prompt` and `answer`, `seconds`, and `outcome`, which is `answered`, `busy`, `too_long`,
`failed`, or `gone` for a client that went away. No text of a question or an answer, no token and no hash is in it, and
the program writes no file. A request that is refused with 401 leaves no line. When what reads stdout goes away,
the program goes on answering, without a log. What the model server
logs or keeps is its own matter.

**Who can reach the address:** every account of the machine itself, and every device that the network lets
through to it. The token is what refuses them: a request without the token of an entry, or past its last day, gets 401
before its body is read, under any path. A body over 4 MiB is refused with 413. The program speaks plain
HTTP: use an address of the tailnet, where Tailscale encrypts the traffic between machines; on another
network the token and the notes can be read on the way. The model server has no such guard: accounts of its machine
can ask it directly, and a program that takes its port while it is not running gets the questions.

## Generated from `packages/api`

The command line (`packages/cli`) and the server of the Host's operations are both generated from the table
in `packages/api/src/index.ts`. Neither names an operation, so they cannot drift: an
operation added to the table appears in both. `tests/mcp.test.ts` fails if that server
misses one, and `packages/cli/tests/cli.test.ts` if the command line does.

## Tests

`tests/mcp.test.ts` starts the real entry as a child process on stdio against a
stand-in Host on a real socket in a temporary `SYSTEM_HOME`, and speaks JSON-RPC to
it (`tests/support/client.ts`). Against a real Host it runs in
[`packages/host/tests/work.test.ts`](../host/tests/work.test.ts). The comparison
with the command line, of answers and errors, is
`packages/cli/tests/sync.test.ts`.

`tests/row.test.ts` mounts the row over a stand-in for `tailscale` and compares what its address
answers with the stdio server, and [`packages/host/tests/mcp.test.ts`](../host/tests/mcp.test.ts)
changes the settings of a running Host under it.

`tests/gateway.test.ts` runs `bin/gateway.ts` as its own process beside a stand-in for
`llama-server` on loopback. No test runs the real `llama-server`.

The tests drive the 2025 `initialize` handshake. The newer stateless form, 2026-07-28, is driven only over
HTTP, by the test of `tests/gateway.test.ts` on a client that goes away and on the time limit.
