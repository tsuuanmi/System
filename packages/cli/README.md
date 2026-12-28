---
summary: The command line of a Host - how `system <operation>` turns flags into parameters, and what it refuses to send
covers: [packages/cli/src/index.ts, packages/cli/bin/system.ts]
related: ["[[packages/api/README]]", "[[packages/mcp/README]]", "[[docs/operations/work-and-clients]]"]
---
# cli

The command-line route to a Host: `system <operation>` asks the running Host for one operation of the [client contract](../api/README.md) and prints the result as JSON.

## How it works

1. `work submit` or `work.submit` names an operation. `system help` lists them all, and `system help work.submit` the parameters of one.
2. Each flag becomes a parameter, by its type in the schema.
3. The Host is asked through the socket in its home, and checks the parameters.
4. The result goes to stdout, messages to stderr. The [exit status](../api/docs/failures.md#exit-statuses) says how it ended.

`work wait` repeats step 3 up to its `--limit`: one call waits at most 20 seconds, and a late one is sent again. Each call has what is left of the limit and 2 seconds more to be answered, at most 30 seconds. See [Wait for a Work](../../docs/operations/submit-and-follow.md#wait-for-the-end).

```sh
system status                     # how System is doing, in one answer
system host status
system todo add --project <name> --id csv-export --title "Exports open in a spreadsheet" --when now
system todo change --project <name> --id csv-export --pulls 12,15 --before <another id>
system work submit --repository /path/to/repo --task task.yml
cat task.yml | system work submit --repository /path/to/repo --task -
system work show --work w-0123456789abcdef
system work wait --work w-0123456789abcdef --limit 7200
system work list --after w-0123456789abcdef --limit 20
system work report --since 2026-12-01T00:00:00Z
system artifact read --artifact <id> --offset 0 --maxBytes 4096
```

### Values

| Type | How it is written |
| --- | --- |
| boolean | `true` or `false` |
| list | Commas between its values: `--pulls 12,15` |
| object, such as `task` | The path of a YAML file whose top level is a map |
| any | `-` reads the value from standard input, without its final newline unless it is an object |

### Comments in a Task file

In YAML a space and `#` begin a comment, and what follows would not reach the Host. So a plain value with a comment after it on its line is refused, and the message names the field.

| You wrote | Do |
| --- | --- |
| `goal: The report of PR #252 is wrong` | Quote the text, or write it as a block with a vertical bar |
| `known: # none yet`, or a number or a boolean before a comment | Move the comment to a line of its own: quoting would make the value a text |
| `goal: #252 is wrong`, with more on the lines below | Quote the whole text: its first line would be dropped |

A comment on a line of its own is fine, and so is one after a quoted text or after the bar of a block.

**Two cuts are not seen, and the text is dropped without a word:** a plain text that is wrapped and whose last line begins with `#`, and a `#` right after the `[` or a `,` of a list in brackets. Write a text that may hold `#` as a block.

## Contract

- Operations, flags, types, defaults and help come from the table in `packages/api`, so this route offers what the [MCP server](../mcp/README.md) does.
- Only the result is on stdout.
- It refuses what it would cut or drop, with exit 2 and before the Host is called: an unknown operation or flag, a flag given twice, a second `-`, a missing or unusable value, a file that is unreadable, invalid YAML or no map, a YAML value cut by a comment.
- It checks nothing else, so a missing `--task` is `invalid_params` from the Host. Only a repeated read is checked here too, to fill in its defaults and bound the whole wait.
- A Work is submitted once: keep its ID and reopen it with `work show`. When `work submit` ends with `not_answering`, or the connection closed before the answer, [do what the error says](../../docs/operations/submit-and-follow.md#after-a-late-answer).

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| `SYSTEM_HOME` | `~/.system` | The environment variable that names the Host home, where the socket is. The installed `system` sets it to [its own home](../host/docs/host-home.md), whatever the shell has |

In the repository, `pnpm system ...` runs the command line.

## Code

| Path | Holds | Held by |
| --- | --- | --- |
| `src/index.ts` | `run(argv, io)`: from the arguments to the exit status. `cliWait` in the table declares a repeated read and its exit statuses | `tests/cli.test.ts` |
| `bin/system.ts` | The entry, which reaches the Host | `tests/cli.test.ts` |

`tests/cli.test.ts` runs the real entry against a stand-in Host on a real socket. `tests/sync.test.ts` sends the same calls through this route and the MCP server and compares the answers. Against a real Host it runs in [`packages/host/tests/work.test.ts`](../host/tests/work.test.ts).

Test both routes: `node --test packages/mcp/tests/*.test.ts packages/cli/tests/*.test.ts`.

## Connected

Called by the operator, scripts, and sessions without the MCP server. Names, answers and pages, the same for both routes: [Call an operation](../api/docs/call-an-operation.md). The fields of a Task: [each Workflow](../../docs/operations/write-a-task.md#the-fields-of-each-workflow).
