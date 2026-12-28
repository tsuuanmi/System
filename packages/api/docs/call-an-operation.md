---
summary: How names, values, answers, times and pages work through both routes, what another machine may ask, and the socket
covers: [packages/api/src/index.ts, packages/api/src/socket.ts]
related: ["[[packages/api/docs/failures]]", "[[packages/cli/README]]", "[[packages/mcp/README]]"]
---
# Call an operation

Part of [api](../README.md). Code: `src/index.ts`, `src/socket.ts`. These rules hold for every operation.

## Names

| | MCP | Command line |
| --- | --- | --- |
| Operation `work.show` | the tool `work_show` | `system work show` or `system work.show` |
| Operation `status` | the tool `status` | `system status` |
| Parameter `maxBytes` | the argument `maxBytes` | the flag `--maxBytes <value>` |

How the command line turns a flag into a value, and what it refuses: [cli](../../cli/README.md#values).

`since` and `until` each take a date alone, which is the start of that day in UTC, or a date and a time that ends with `Z` or an offset. A day that its month does not have, such as `2026-02-30`, is `invalid_params`.

## Answers

MCP gives the result as `structuredContent` and as JSON text; the command line prints that text on stdout. A newer Host may give fields that the client does not know, and an unknown text in a field of fixed texts. Both routes pass them on.

## Lists in pages

When there are more entries, the result has `next`: send it as `after`, with any `limit`, for those that follow. A result without `next` is the last.

| Operation | Without `limit` | At most | Order |
| --- | --- | --- | --- |
| `work.list` | 50 | 200 | newest first |
| `research.list`, `evolution.list` | 20 | 100 | newest first |
| `research.findings` | 50 | 100 | Topic, then number |
| `todo.list` | 50 | 200 | the file; `after` and `next` are item IDs |

- Following `next` to the end of `work.list` gives each Work once. One admitted meanwhile is newer than the pages to come: list again from the start to see it. In code, `everyWork` follows the pages.
- For `research.list` send the same filters with `after`. The list goes on from the place of that result, also when it no longer fits them, so results can be marked between two pages.
- In `work.list` a `title` has at most the first 200 characters, and is absent only when the Task cannot be read or parsed. A `reason` has at most the first 1,000; `work.show` gives the whole.
- `reviews` is on the row of a `review` or `diff-review` Work, whatever its `status`: the pull request it was admitted to read, from its record, so listing asks the git host nothing.

## A session on another machine

A request can name the machine it is made for, beside its method and parameters. The [submit mode](../../mcp/docs/connect-a-client.md#modes) of the MCP server sends that name; no parameter does. For such a request the Host:

- answers only while [its settings](../../host/docs/other-machines.md) list the name, read at each request;
- allows `machineOperations`: every operation that changes nothing except `account.list`, and `work.submit`, `todo.add` and `todo.change`, but no [Workflow that runs outside every sandbox](../../host/docs/other-machines.md);
- admits a Work only [for an item of the work list and within a limit](../../work/docs/submit-a-work.md#from-another-machine).

Anything else is `refused` with the reason. `submittedFrom`, in `work.show` and in `running` and `ended.latest` of `status`, is the machine a Work came from; a Work of the Host's own machine has none.

## The socket

JSON-RPC 2.0, one JSON object a line, over `host.sock` in the Host home: `SYSTEM_HOME`, or `~/.system`. It has mode 600 whatever the umask and the mode of the home.

- A request line over 1 MiB is `invalid_params` and ends the connection: neither it nor what follows it runs. A reply over 1 MiB is `internal` at the client, so read a long Artifact in parts.
- The name of another machine is in the field `machine`. One that is no text is refused, because read as no machine it would have every operation.
- A socket path over 100 bytes is refused: use a shorter Host home.
- The abort signal of a handler ends when its connection closes or the server stops.
- An error that cannot be sent as a reply goes to the Host's stderr and closes that connection only.
