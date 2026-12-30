---
summary: What an error code or an exit status means, and whether the same request may be sent again
covers: [packages/api/src/socket.ts]
related: ["[[packages/api/docs/call-an-operation]]", "[[docs/operations/work-and-clients]]"]
---
# Failures

Part of [api](../README.md). Both routes give one line, `<code>: <message>`; only `not_connected` is written `not connected: <message>`. MCP gives it in a result with `isError`.

## Codes

| Code | Meaning | Was anything done? |
| --- | --- | --- |
| `invalid_params` | The parameters do not fit the schema: correct them | No |
| `unknown_operation` | The Host offers no operation of this name | No |
| `not_found` | What the request names does not exist | No |
| `refused` | The Host will not do it until what the message names has changed | No |
| `internal` | The Host or the route failed | Perhaps, in part or whole |
| `not_connected` | No Host is listening, or it closed before it answered. One that just started can take a minute or longer | Perhaps, when it was sent |
| `not_answering` | No reply within 30 seconds | Perhaps |

## Send it again

After a "No" the same request is safe. After a "Perhaps":

| Operation | The same request again |
| --- | --- |
| Every read, `work.publish`, `research.change`, `research.clean` | Safe |
| `todo.add`, `todo.change`, `work.cancel` | Safe. If the first was carried out, an addition is `refused`, a removal `not_found`, and a cancel `refused` once the Work has ended |
| `schedule.change`, `question.change` | Safe. If the first was carried out, a new Schedule is `refused` as used twice, a delete or a move of a Question is `not_found`, and `replaced` has the text of the first |
| `project.add`, `topic.add` | Safe. If the first was carried out, it is `refused` as there already |
| `work.submit` | **Can start a second Work**: follow the message and [After a late answer](../../../docs/operations/submit-and-follow.md#after-a-late-answer). Submit no new Work to recover an old one |

## Exit statuses

| Status | Meaning |
| --- | --- |
| 0 | Done |
| 1 | The operation failed with any code but `not_connected` |
| 2 | Usage: the command line cannot send this |
| 3 | Not connected. A Host that stops ends a waiting command this way |
| 4 | The Work being waited for failed |
| 5 | The limit of a wait passed while the Work still ran |
| 6 | The Work being waited for was cancelled |
