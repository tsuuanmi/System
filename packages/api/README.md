---
summary: The client contract - the one table of operations a client can ask of a Host, their schemas, errors and transport
covers: [packages/api/src/evidence.ts, packages/api/src/questions.ts]
related: ["[[packages/mcp/README]]", "[[packages/cli/README]]", "[[packages/host/README]]", "[[docs/decisions/ADR-0009-development-phase]]"]
---
# api

The client contract: one table of the operations a client can ask of a Host, with the schema of the parameters and the result of each, and the errors. The [MCP server](../mcp/README.md) and the [command line](../cli/README.md) are generated from it.

## How it works

1. A client names an operation and its parameters, through a tool or a command.
2. The route sends them as one line of JSON over `host.sock`, a Unix socket in the Host home.
3. `perform` checks the parameters against the schema and fills in the defaults.
4. The handler in [`host`](../host/src/handlers.ts) asks the row that owns the answer.
5. `perform` checks the result against its schema.
6. Both routes give the same result, or the same line `<code>: <message>`.

## Contract

- Both routes offer the same operations, from the one table `operations`.
- Parameters that do not fit never reach a handler. A result that does not fit is `internal`, not an answer.
- No operation asks for a confirmation or an Approval: in the Development phase a client runs each directly.
- A Work's `acceptance` is always `unverified`: a passing Check is not a verified outcome.
- Only the user of the Host can open the socket, from the moment it exists. Root can too.
- A request from another machine gets only `machineOperations`.
- A newer Host may give fields and texts that the client does not know. Both routes pass them on.

## Find what you need

| You want to | Read |
| --- | --- |
| Find the operation for a task | [Operations](docs/operations.md) |
| Know names, values, times, pages, other machines and the socket | [Call an operation](docs/call-an-operation.md) |
| Read an error or an exit status, or know whether to send again | [Failures](docs/failures.md) |
| Read how System is doing | [The status](docs/status.md) |
| Read or change the work list of a Project | [The work list](docs/work-list.md) |
| Read the fields of a research result | [A research result](docs/research-results.md) |
| Read what Works cost and why they failed | [The report](docs/report.md) |
| Read how each Schedule did, and which due times were missed | [The Schedules of the report](docs/report-schedules.md) |
| Read what an Account lost at the reset of a week | [The weeks of the report](docs/weeks.md) |

## Code

| Path | Holds | Held by |
| --- | --- | --- |
| `src/index.ts` | The schemas, the table `operations`, `perform`, `ApiError`, and `errorLine` and `everyWork` for both routes. It names no transport | `tests/api.test.ts` |
| `src/socket.ts` | The transport: `serve` for the Host, `call` (typed) and `request` for a client | `tests/api.test.ts` |
| `src/evidence.ts` | `@system/api/evidence`: the one reader of the last line of a [review](../work/README.md#review) and of the short part above it, for the Host, `evolution` and [`gate`](../gate/README.md) | The tests of those packages |
| `src/questions.ts` | `@system/api/questions`: the one reader of a directory of [Questions](../schedule/README.md#settings-and-questions), for `schedule` and `reports`, which may both import this package. The caller gives the YAML parser | The tests of those packages |

To add an operation, add its row to the table and its handler to `packages/host/src/handlers.ts`. Both routes then offer it. `packages/mcp/tests/mcp.test.ts` and `packages/cli/tests/cli.test.ts` fail if one does not, and `packages/cli/tests/sync.test.ts` compares their answers and errors.

Test it: `node --test packages/api/tests/api.test.ts`. It runs the contract over a real socket in a temporary directory.

## Connected

Called by [mcp](../mcp/README.md), [cli](../cli/README.md), [reports](../reports/README.md) and [gate](../gate/README.md); answered by [host](../host/README.md). What it is built on: [packages](../README.md#built-on). Why nothing asks for a confirmation: [ADR-0009](../../docs/decisions/ADR-0009-development-phase.md).
