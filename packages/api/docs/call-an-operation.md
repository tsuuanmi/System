---
summary: How names, times and pages work through both routes, what another machine may ask, and the socket
covers: [packages/api/src/index.ts, packages/api/src/socket.ts]
related: ["[[packages/api/docs/failures]]", "[[packages/cli/README]]", "[[packages/mcp/README]]"]
---
# Call an operation

Part of [api](../README.md).

## Names

| | MCP | Command line |
| --- | --- | --- |
| Operation `work.show` | the tool `work_show` | `system work show` or `system work.show` |
| Parameter `maxBytes` | the argument `maxBytes` | the flag `--maxBytes <value>` ([values](../../cli/README.md#values)) |

`since` and `until` take a date alone, which is the start of that day in UTC, or a date and a time that ends with `Z` or an offset.

## Lists in pages

When there are more entries, the result has `next`: send it as `after`, with the same filters, for those that follow. A result without `next` is the last.

| Operation | Without `limit` | At most | Order |
| --- | --- | --- | --- |
| `work.list` | 50 | 200 | newest first |
| `research.list`, `evolution.list` | 20 | 100 | newest first |
| `research.findings` | 50 | 100 | Topic, then number |
| `todo.list` | 50 | 200 | the file |

`work.list` cuts a `title` at 200 characters and a `reason` at 1,000; `work.show` gives the whole.

## A session on another machine

A request can name the machine it is made for. The [submit mode](../../mcp/docs/connect-a-client.md#modes) of the MCP server sends that name; no parameter does. For such a request the Host:

- answers only while [its settings](../../host/docs/other-machines.md) list the name, read at each request;
- allows `machineOperations`: every operation that changes nothing except `account.list`, and `work.submit`, `todo.add`, `todo.change`, `project.add` and `topic.add`, but no [Workflow that runs outside every sandbox](../../host/docs/other-machines.md);
- admits a Work only [for an item of the work list and within a limit](../../work/docs/submit-a-work.md#from-another-machine).

Anything else is `refused` with the reason.

## The socket

JSON-RPC 2.0, one JSON object a line, over `host.sock` in the Host home: `SYSTEM_HOME`, or `~/.system`. It has mode 600 whatever the umask and the mode of the home.

- A request line over 1 MiB is `invalid_params` and ends the connection: neither it nor what follows it runs. A reply over 1 MiB is `internal` at the client, so read a long Artifact in parts.
- The field `machine` names another machine. A value that is no text is refused: read as no machine, it would have every operation.
- A socket path over 100 bytes is refused.
