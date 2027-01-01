---
summary: The client contract - the one table of operations a client can ask of a Host, their schemas, errors and transport
covers: [packages/api/src/evidence.ts, packages/api/src/merge-answers.ts, packages/api/src/questions.ts, packages/api/src/index.ts]
---
# api

The client contract: one table of the operations a client can ask of a Host, with their schemas and errors.

## How it works

A route sends an operation and its parameters as one line of JSON over `host.sock`, a Unix socket in the Host home. `perform` checks both the parameters and the answer of the handler in [`host`](../host/src/handlers.ts) against the schema.

## Contract

- The [MCP server](../mcp/README.md) and the [command line](../cli/README.md) offer the one table `operations`.
- Parameters that do not fit never reach a handler. A result that does not fit is `internal`, not an answer.
- `work.submit` sent again without a `key` [can start a second Work](../../docs/operations/submit-and-follow.md#after-a-late-answer).
- No operation asks for a confirmation or an Approval: a client runs each directly.
- A Work's `acceptance` is always `unverified`: a passing Check is not a verified outcome.
- `work.show` gives with the Attempt of a review its `reading`: the commit that was read and the [criterion verdicts](../work/docs/review.md#the-criterion-verdicts) of its reader. They are not the Verdict of the Check in `check`, and decide no merge.
- Only the user of the Host, and root, can open the socket, from the moment it exists.
- A request from another machine gets only `machineOperations`, and `noteOperations` for the Projects that [its entry names](../host/docs/other-machines.md#whose-notes-a-machine-gets). None of the first is marked `local`, as the [directions of research](../research/docs/directions.md), the [notes of a Project](../../docs/operations/coordinator-notes.md#read-and-add-through-system) and the Accounts are. One from a read-only session gets only `readOnlyOperations`, and [no question to the operator or answer](../host/docs/other-machines.md#a-read-only-session).
- Both routes pass on fields and texts of a newer Host that the client does not know.

## Find what you need

| You want to | Read |
| --- | --- |
| List or change Schedules and Questions | [Schedules and Questions](docs/schedules.md) |
