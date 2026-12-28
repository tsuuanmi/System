---
summary: What an error code or an exit status means, and whether the same request may be sent again
covers: [packages/api/src/socket.ts]
related: ["[[packages/api/docs/call-an-operation]]", "[[docs/operations/work-and-clients]]"]
---
# Failures

Part of [api](../README.md). Code: `ApiError` in `src/index.ts`, and `src/socket.ts`, whose client side raises `not_connected` and `not_answering`.

Both routes give one line, `<code>: <message>`; only `not_connected` is written `not connected: <message>`. The command line prints it on stderr. MCP gives it in a result with `isError`, so that a model can read it and correct itself, and the code at `_meta["system/errorCode"]`.

## Codes

| Code | Meaning | Was anything done? |
| --- | --- | --- |
| `invalid_params` | The parameters do not fit the schema: correct them | No |
| `unknown_operation` | The Host offers no operation of this name | No |
| `not_found` | No Work, Artifact or evolution run of this ID, or no such Project, `TODO.yml` or item | No |
| `refused` | The Host will not do it as things stand. It succeeds only once what the message names has changed | No |
| `internal` | The Host or the route failed | Perhaps, in part or whole |
| `not_connected` | No Host is listening, or it closed before it answered. One that just started can take a minute or longer | Perhaps, when it was sent |
| `not_answering` | No reply within 30 seconds, or sooner near the limit of a `work wait` | Perhaps |

## Send it again

After a "No" the same request is safe. After a "Perhaps":

| Operation | The same request again |
| --- | --- |
| Every read, `work.publish`, `research.change`, `research.clean`, `evolution.start` | Safe |
| `todo.add`, `todo.change` | Safe. An addition that was carried out is then `refused` for its `id`, and a removal is `not_found` |
| `work.cancel` | Safe. If it ended the Work, it is then `refused`, and the message says `cancelled` |
| `research.record` | An entry without an `id` gets a new number each time: look first with `research.findings` or `research.insights`. Only a finding from a result that the first marked is `refused`. After `internal`, follow the message |
| `work.submit` | As below |

For `work.submit`, wait until a Host answers and follow the message ([after a late answer](../../../docs/operations/submit-and-follow.md#after-a-late-answer)). The request stays one Work when it has a `key`, names no repository and no pull request, or has a full commit ID as `ref`. Then send exactly the same again. Otherwise, or if that fails too:

1. Do not send it, and submit no new Work to recover an old one.
2. Look with `work.list` among the Works admitted since you first sent it: by its `title`, then by its Task (`work.show`, `artifact.read`).
3. If it is not there, look again, because the Host may still be admitting it. Then ask the operator.

## Exit statuses

| Status | Meaning |
| --- | --- |
| 0 | Done |
| 1 | The operation failed with any code but `not_connected`. `work wait` ends with `not_answering` only if no call was answered before its limit |
| 2 | Usage: the command line cannot send this. The message names what is wrong, and for an unknown operation or flag the valid ones |
| 3 | Not connected. A Host that stops ends a waiting command this way |
| 4 | The Work being waited for failed |
| 5 | The limit of a wait passed while the Work still ran |
| 6 | The Work being waited for was cancelled |
