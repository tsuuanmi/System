# cli

The command-line route to a Host: `system <operation>` asks the running Host for one
operation of the client contract in `packages/api` and prints the result as JSON.

## What is here

| File | What it does |
| --- | --- |
| `src/index.ts` | `run(argv, io)`: finds the operation in the table, turns flags into its parameters, calls the Host through `io.call` and returns the exit status; the table’s optional `cliWait` declares repeated reads and outcome exit statuses; one `work wait` call to the Host waits at most 20 seconds, and a late one is sent again. Flags, types, defaults and help are all read from the schema of the operation's parameters. |
| `bin/system.ts` | The entry. It reaches the Host through the socket in the Host home (`SYSTEM_HOME`, default `~/.system`). In the repository, `pnpm system ...` runs it. |

## Use

```sh
system help                       # every operation with its summary
system help work.submit           # its parameters: type, default, required, description
system host status
system work submit --repository /path/to/repo --task task.yml
cat task.yml | system work submit --repository /path/to/repo --task -
system work show --work w-0123456789abcdef
system work wait --work w-0123456789abcdef --limit 7200
system work list
system work report --since 2026-12-01T00:00:00Z
system artifact read --artifact <id> --offset 0 --maxBytes 4096
```

An operation is written `work.submit` or `work submit`. Each parameter is a flag of
the same name (`--maxBytes`, not `--max-bytes`); a value is converted to a number
when the schema says so. Every object parameter reads a YAML file (for example
`--task task.yml`), or YAML from standard input with `--task -`. The top level must
be a map. The operation help explains this object parameter convention. Invalid YAML, a non-map or an unreadable file is refused by name before
calling the Host. Task fields and reports follow the
[Workflow declaration](../work/README.md#the-task-and-criterion-report). `--<parameter> -` reads that one value from standard input. Only
the result is printed on stdout; messages go to stderr.

For waiting through either route and its limits, see [Wait for a Work](../../docs/operations/work-and-clients.md#wait-for-a-work).

Submit a Work once and keep the Work ID. Reopen it with `work show`; do not submit
again to recover it. When `work submit` ends with `not_answering`, do what the error
says ([after a late answer](../../docs/operations/work-and-clients.md#after-a-late-answer)).

## Exit status

| Status | Meaning |
| --- | --- |
| 0 | Done. |
| 1 | The Host refused or failed the operation. One stderr line, prefixed with the error code (`not_found`, `invalid_params`, `refused`, `internal`, `not_answering`). `work wait` ends with `not_answering` only if no call was answered before its limit. |
| 2 | Usage: unknown operation or flag, missing or unusable value. The message names the valid operations or flags. |
| 3 | Not connected: no Host is listening. The message starts `not connected`. A Host that stops ends a waiting command this way. Do not submit a new Work to recover an old one. |
| 4 | The Work being waited for failed. |
| 5 | The wait limit passed while the Work still ran. |

The Host validates operation parameters, so a missing `--task` is exit 1 with
`invalid_params`. For a repeated read, the CLI also validates its parameters
locally to fill in defaults and bound the overall wait.

## Generated from `packages/api`

This route and the MCP server (`packages/mcp`) are both generated from the operation
table in `packages/api/src/index.ts`, so the two always offer the same operations.
`tests/sync.test.ts` starts both as child processes and compares their operations
with the table.

## Tests

`tests/cli.test.ts` runs the real entry as a child process against a stand-in Host
on a real socket in a temporary `SYSTEM_HOME`. Against a real Host it runs in
[`packages/host/tests/work.test.ts`](../host/tests/work.test.ts). Run both routes'
tests with `node --test packages/mcp/tests/*.test.ts packages/cli/tests/*.test.ts`.

`system work publish --work <id>` retries publishing a passed Work. The JSON
result keeps the Work's status and shows publishing outcomes separately, including
the existing pull request when found. See [review and repairs](../../docs/operations/work-and-clients.md#from-a-work-to-dev).
