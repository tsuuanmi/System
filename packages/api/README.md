---
summary: The client contract - the one table of operations a client can ask of a Host, their schemas, errors and transport
covers: [packages/api/src/evidence.ts, packages/api/src/questions.ts, packages/api/src/index.ts]
---
# api

The client contract: one table of the operations a client can ask of a Host, with their schemas and errors. The [MCP server](../mcp/README.md) and the [command line](../cli/README.md) are generated from it.

## How it works

1. A client names an operation and its parameters, through a tool or a command.
2. The route sends them as one line of JSON over `host.sock`, a Unix socket in the Host home.
3. `perform` checks the parameters against the schema and fills in the defaults.
4. The handler in [`host`](../host/src/handlers.ts) gets the answer, and `perform` checks it against its schema.
5. The route gives the result, or one line that names the error.

## Contract

- Both routes offer the one table `operations`.
- Parameters that do not fit never reach a handler. A result that does not fit is `internal`, not an answer.
- `work.submit` sent again without a `key` [can start a second Work](../../docs/operations/submit-and-follow.md#after-a-late-answer).
- No operation asks for a confirmation or an Approval: a client runs each directly.
- A Work's `acceptance` is always `unverified`: a passing Check is not a verified outcome.
- Only the user of the Host, and root, can open the socket, from the moment it exists.
- A request from another machine gets only `machineOperations`.
- Both routes pass on fields and texts of a newer Host that the client does not know.
<<<<<<< HEAD

## Find what you need

| You want to | Read |
| --- | --- |
| Find the operation for a task | [Operations](docs/operations.md) |
| Call it: names, pages, other machines, the socket | [Call an operation](docs/call-an-operation.md) |
| Read an error, or send again | [Failures](docs/failures.md) |
| Read how System is doing | [The status](docs/status.md) |
| Read or change the work list of a Project | [The work list](docs/work-list.md) |
| List or change Schedules and Questions | [Schedules and Questions](docs/schedules.md) |
| See or add Projects and research topics | [Projects and topics](docs/projects-and-topics.md) |
| Read the fields of a research result | [A research result](docs/research-results.md) |
| Read what Works cost and why they failed, how Schedules did, what Accounts lost | [The report](docs/report.md) |

## Code

| Path | Holds | Held by |
| --- | --- | --- |
| `src/index.ts` | The schemas, the table `operations`, `perform`, `ApiError` | `tests/api.test.ts` |
| `src/socket.ts` | The transport: `serve` for the Host, `call` and `request` for a client | `tests/api.test.ts` |
| `src/evidence.ts` | The one reader of the last line of a [review](../work/docs/review.md) and the short part above it | The tests of [`work`](../work/README.md) and [`gate`](../gate/README.md) |
| `src/questions.ts` | The one reader of a directory of [Questions](../schedule/docs/a-firing.md#questions) | The tests of `schedule` and `reports` |

A new operation needs its row in the table and its handler in `host`.

## Connected

Called by [mcp](../mcp/README.md), [cli](../cli/README.md), [reports](../reports/README.md) and [gate](../gate/README.md); answered by [host](../host/README.md). Why nothing asks for a confirmation: [the Development phase](../../docs/architecture/development-phase.md#what-is-on-and-off).
=======
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8
