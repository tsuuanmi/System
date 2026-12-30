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

## Find what you need

| You want to | Read |
| --- | --- |
| List or change Schedules and Questions | [Schedules and Questions](docs/schedules.md) |
