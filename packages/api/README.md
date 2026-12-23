# api

The client contract: one table of the operations a client can ask a Host for, with
the schema of each one's parameters and result, and the errors. The
[MCP server](../mcp/README.md) and the [command line](../cli/README.md) are both
generated from this table, so the two always offer the same operations. Built on
[zod](https://zod.dev), which validates and gives each route its JSON Schema.

## Operations

| Operation | Changes state | What it does |
| --- | --- | --- |
| `host.status` | No | Whether the Host is ready, the rows its Profile mounted, how many Works it holds, and its Schedules with next times, last Work status, retry flag, reason and optional trouble list, plus `settings.pendingRestart` for row edits awaiting a restart and `settings.reason` for a refused settings edit. |
| `work.submit` | Yes | Admits a Work: `task` (an object matching its Workflow), `workflow` (`development` by default, or `brainstorm`, `review`, `investigate`, `research`, `attest`, `sort`, `engineering`), `tier` (`economy`, `standard` or `frontier`), `reports` (how many reports a `research` asks for), `key`. Development requires `repository`, with optional `ref` (default `HEAD`); its receipt names the exact base. Investigate and engineering also require an approved `repository`, pin `ref` (default `HEAD`) and read its files, with the tree shown as `source` and no base in its receipt. Research asks several Accounts, preferably of different providers, for web reports and synthesizes the checked reports; attest checks a report given in its Task against its sources. Brainstorm, research, attest and sort refuse `repository` and `ref`, accept an optional approved workspace name as `project` for its Memory, and have no base in their receipts; a `research` Task with `round` needs that `project`, and the Host posts its result on the round's pull request. The same request again returns the same Work with `duplicate: true`: with a `key` always, without one only while the commit it pins has not moved. |
| `work.show` | No | One Work by its ID: status, the tier it was submitted with, what it waits for, its steps and Attempts (including each change Attempt’s criterion `report`), its Project name when pinned, the candidate or text `result`, the Check result, the integration and the events. A prose Work has no repository, base, candidate or Check Verdict; an investigate Work shows the tree it reads as `source`; each Attempt names its text Artifact as `output`, and the last step's output is the Work's `result`, with `integration.state: none`. |
| `work.wait` | No | A wait of at most 20 seconds for a Work’s ID, status and optional reason; the command line repeats calls up to its own limit. See [waiting](../../docs/operations/work-and-clients.md#wait-for-a-work). |
| `work.publish` | Yes | Tries the publication of a finished Work again, returning the Work with its publishing outcome: the draft pull request of a candidate that passed its Check, the comment of a review, or the comment of a research Work on the pull request of its round. |
| `work.list` | No | The Works, newest first, [in pages](#lists-in-pages): of each its ID, `status`, `title` (of its Task), `workflow` (the ID of its Workflow), `project` when it has one, `repository` when it changes one, `admittedAt`, and the `reason` of one that ended with a reason. |
| `work.report` | No | What the Works of a period cost and how they ended, from the Work records and the git host, and what became of the due times of each Schedule (`dueTimes`); `since` and `until` (times) bound the period by admission, and nothing is stored. See [the report](../../docs/operations/work-and-clients.md#read-the-report). |
| `worker.list` | No | The Workers ready on the Host: what each offers, what it offers only as a stand-by (`standby`), its `state` (`headroom`, `blind`, `over` the quota ceiling, `signed-out` or `resting` after an overloaded answer), the last Quota reading, and `until` when it is over, resting or signed out and the end is known. |
| `account.list` | No | The website Accounts of the Host: the `email` the operator declared, the `reportedEmail` the website gives, the `state` (`signed-in`, `signed-out` or `unknown`) and `warnings`. Each website that can say is asked at the call. See [which login an Account holds](../website/README.md#which-login-an-account-holds). |
| `artifact.read` | No | The text of an Artifact, in parts: `offset`, `maxBytes`, and `next` when there is more. |

No operation asks for a confirmation or an Approval: the Development phase lets a
client run each one directly
([ADR-0009](../../docs/decisions/ADR-0009-development-phase.md)). A Work's
`acceptance` is always `unverified`: a passing Check is not a verified outcome.

## The contract

These rules hold for every operation, through either route.

### Names

| | MCP | Command line |
| --- | --- | --- |
| Operation `work.show` | the tool `work_show` | `system work show` or `system work.show` |
| Parameter `maxBytes` | the argument `maxBytes` | the flag `--maxBytes <value>` |

The command line converts a value to a number when the schema says so, reads an
object parameter such as `task` as a YAML map from a file, and reads any value
given as `-` from standard input.

### Answers

An answer is the operation's result, the same through both routes: MCP gives it as
`structuredContent` and as JSON text, the command line prints that text on stdout.

### Errors

A failed operation has one code. Both routes give one line, `<code>: <message>`,
except that `not_connected` is written `not connected: <message>`. MCP gives the
line in a result with `isError`, so that a model can read it and correct itself, and
the code at `_meta["system/errorCode"]`. The command line prints it on stderr.

| Code | Meaning | Sending the same request again |
| --- | --- | --- |
| `invalid_params` | The parameters do not fit the operation's schema. Nothing was done. | Safe, with the same answer: correct the parameters. |
| `unknown_operation` | The Host offers no operation of this name. Nothing was done. | Safe, with the same answer. |
| `not_found` | The Host holds no Work or Artifact of this ID. Nothing was done. | Safe, with the same answer. |
| `refused` | The Host will not carry out the request as things stand. This request changed nothing. | Safe; it succeeds only once what the message names has changed. |
| `internal` | The Host or the route failed. A write may have been carried out in part or whole. | Safe for a read and for `work.publish`. Before another `work.submit`: sending exactly the same request again is safe when it has a `key`, names no repository and no pull request, or has a full commit ID as `ref` ([it stays one Work](../../docs/operations/work-and-clients.md#after-a-late-answer)). Otherwise, or if that fails too, do not send it: find the Work with `work.list` among those admitted since you first sent it, by its `title` and then its Task (`work.show`, `artifact.read`); if it is not there, look again, then ask the operator. |
| `not_connected` | No Host is listening, or it closed before it answered. A write sent to it may have been carried out. | Safe for a read and for `work.publish`. Before another `work.submit`, wait until a Host answers, then do as the row `internal` says: send the same request again only if it stays one Work, and otherwise find the Work with `work.list`. Submit no new Work to recover an old one. |
| `not_answering` | No reply within 30 seconds. A write may have been carried out. | Safe for a read and for `work.publish`. For `work.submit` follow the message ([after a late answer](../../docs/operations/work-and-clients.md#after-a-late-answer)). |

### Exit statuses

| Status | Meaning |
| --- | --- |
| 0 | Done. |
| 1 | The operation failed with any code but `not_connected`. `work wait` ends with `not_answering` only if no call was answered before its limit. |
| 2 | Usage: the command line cannot send this (an unknown operation or flag, a missing or unusable value). The message names the valid operations or flags. |
| 3 | Not connected. A Host that stops ends a waiting command this way. |
| 4 | The Work being waited for failed. |
| 5 | The limit of a wait passed while the Work still ran. |

### Lists in pages

`work.list` gives at most `limit` Works (50 without one, at most 200), newest
first. When there are more, the result has `next`: pass it as `after`, with any
`limit`, for the ones that follow. A result without `next` is the last. Following
`next` to the end gives each Work once; a Work admitted meanwhile is newer than the
pages still to come, so list again from the start to see it. A `title` holds at
most the first 200 characters, and is absent only when the Task cannot be read or
parsed. In code, `everyWork` follows the pages for a
caller that needs every Work.

## What is here

| File | What it is |
| --- | --- |
| `src/index.ts` | The schemas, the `operations` table, `perform(handlers, name, params, signal?)`, which validates the parameters before the handler runs and the result after, and what both routes and their callers share: `errorLine` and `everyWork`. It names no transport. |
| `src/socket.ts` | The local transport: JSON-RPC 2.0 over a Unix socket, `host.sock` in the Host home, one JSON object per line. A handler’s abort signal ends when its connection closes or the server stops. An error that cannot be sent as a reply is written to the Host's stderr and closes that connection. `serve` is the Host's side; `call` (typed) and `request` are the client's. |

In code an error is an `ApiError` with one of the [codes](#errors); the transport
raises `not_connected` and `not_answering`.

To add an operation, add its row to the table and its handler to
[`packages/host/src/handlers.ts`](../host/src/handlers.ts). Both routes then
offer it; `packages/cli/tests/sync.test.ts` fails if one does not, and compares
the answers and errors of the two.

`task` is an object of fields declared by its Workflow; its operation description
applies to both MCP and the command line. The Host validates all fields against the pinned Workflow,
with one refusal naming every wrong path and the declared fields. Task Artifacts
hold canonical JSON; `artifact.read` returns its JSON text. The declaration and
report rules live in [work](../work/README.md#the-task-and-criterion-report).

## Tests

`node --test packages/api/tests/api.test.ts` runs the contract over a real socket
in a temporary directory.

`work.show` returns durable publishing attempts and the recorded destination, pushed commit,
number and URL, with current pull request state read from GitHub for that response.
An unreachable GitHub gives unknown with the reason; it does not hide the Work.
