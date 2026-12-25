# cli

The command-line route to a Host: `system <operation>` asks the running Host for one
operation of the client contract in `packages/api` and prints the result as JSON.

## What is here

| File | What it does |
| --- | --- |
| `src/index.ts` | `run(argv, io)`: finds the operation in the table, turns flags into its parameters, calls the Host through `io.call` and returns the exit status; the table’s optional `cliWait` declares repeated reads and outcome exit statuses; one `work wait` call to the Host waits at most 20 seconds, and a late one is sent again; each call has what is left of the limit and 2 seconds more to be answered, at most 30 seconds. Flags, types, defaults and help are all read from the schema of the operation's parameters. |
| `bin/system.ts` | The entry. It reaches the Host through the socket in the Host home (`SYSTEM_HOME`, default `~/.system`). In the repository, `pnpm system ...` runs it. The installed `system` sets `SYSTEM_HOME` to [its own home](../host/README.md#the-host-home), whatever the shell has. |

## Use

```sh
system help                       # every operation with its summary
system help work.submit           # its parameters: type, default, required, description
system status                     # how System is doing, in one answer
system host status
system todo add --project <name> --id csv-export --title "Exports open in a spreadsheet" --when now
system todo change --project <name> --id csv-export --pulls 12,15 --before <another id>
system work submit --repository /path/to/repo --task task.yml
cat task.yml | system work submit --repository /path/to/repo --task -
system work show --work w-0123456789abcdef
system work wait --work w-0123456789abcdef --limit 7200
system work list
system work list --after w-0123456789abcdef --limit 20
system work report --since 2026-12-01T00:00:00Z
system artifact read --artifact <id> --offset 0 --maxBytes 4096
```

How names, values, answers, errors, exit statuses and lists in pages work is the
[client contract](../api/README.md#the-contract), shared with the MCP server. An
object parameter reads a YAML file (for example `--task task.yml`), or YAML from
standard input with `--task -`; the top level must be a map. Invalid YAML, a non-map
or an unreadable file is refused by name before calling the Host. Task fields and
reports follow the [Workflow declaration](../work/README.md#the-task-and-criterion-report).
In a Task file, a space and `#` begin a comment, and what follows would not reach the
Host. The CLI therefore refuses a plain value with a comment after it on its line
(exit 2) and names the field: `goal: The report of PR #252 is wrong` has to be quoted
or written as a block with `|`. An empty value with a comment after it (`known: # none
yet`) is refused too, also when a plain value follows on the lines below: the first line
of `goal: #252 is wrong`, wrapped, would be dropped. For that, a number or a boolean the
message says to move the comment to a line of its own, because quoting would make it a
text. A comment on a line of its own, and one after a quoted text or after the `|` of a
block, are fine.

One cut is not seen: where a plain text is wrapped and its next line begins with `#`,
that line is a comment on a line of its own. If the text ends there, the line is dropped
without a word. Nor is a `#` right after the `[` or a `,` of a list in brackets. Write a
text that may hold `#` as a block with `|`.

A flag given twice, and a second `-`, are refused too: there is one value for a flag and
one standard input.

Only the result is printed on stdout; messages go to stderr. The CLI checks nothing
but what it cannot send: validating the parameters is the Host's job, so a missing
`--task` is `invalid_params`. A repeated read is the exception: the CLI validates its
parameters too, to fill in defaults and bound the whole wait.

For waiting through either route and its limits, see [Wait for a Work](../../docs/operations/work-and-clients.md#wait-for-a-work).

Submit a Work once and keep the Work ID. Reopen it with `work show`; do not submit
again to recover it. When `work submit` ends with `not_answering`, or because the Host
closed the connection before it answered, do what the error says ([after a late answer](../../docs/operations/work-and-clients.md#after-a-late-answer)).

## Generated from `packages/api`

This route and the MCP server (`packages/mcp`) are both generated from the operation
table in `packages/api/src/index.ts`, so the two always offer the same operations.
`tests/cli.test.ts` compares the operations of the help with the table, and
`packages/mcp/tests/mcp.test.ts` the tools. `tests/sync.test.ts` starts both routes as
child processes and sends the same calls through both.

## Tests

`tests/cli.test.ts` runs the real entry as a child process against a stand-in Host
on a real socket in a temporary `SYSTEM_HOME`. Against a real Host it runs in
[`packages/host/tests/work.test.ts`](../host/tests/work.test.ts). Run both routes'
tests with `node --test packages/mcp/tests/*.test.ts packages/cli/tests/*.test.ts`.
