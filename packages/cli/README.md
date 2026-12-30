---
summary: The command line of a Host - how `system <operation>` turns flags into parameters, and what it refuses to send
covers: [packages/cli/src/index.ts, packages/cli/bin/system.ts]
related: ["[[packages/api/README]]", "[[packages/mcp/README]]", "[[docs/operations/work-and-clients]]"]
---
# cli

The command-line route to a Host: `system <operation>` runs one operation of the [client contract](../api/README.md) and prints the result as JSON.

## How it works

1. `work submit` or `work.submit` names an operation. `system help` lists them, and `system help work.submit` its parameters.
2. Each flag becomes a parameter, by its type in the schema.
3. The Host is asked through the socket in its home.
4. Only the result goes to stdout, messages go to stderr. The [exit status](../api/docs/failures.md#exit-statuses) says how it ended.

`work wait` repeats step 3 up to its `--limit` ([Wait for the end](../../docs/operations/submit-and-follow.md#wait-for-the-end)).

```sh
system work submit --repository /path/to/repo --item csv-export --task task.yml
```

### Values

| Type | How it is written |
| --- | --- |
| boolean | `true` or `false` |
| list | Commas between its values: `--pulls 12,15` |
| object, such as `task` | The path of a YAML file whose top level is a map |
| any | `-` reads the value from standard input |

### Comments in a Task file

In YAML a space and `#` begin a comment, which would not reach the Host. So a plain value with a comment after it on its line is refused. Write a text that holds `#` as a block with a vertical bar, and a comment on a line of its own.

**Two cuts are not seen, and the text is dropped without a word:** a plain text that is wrapped and whose last line begins with `#`, and a `#` right after the `[` or a `,` of a list in brackets.

## Contract

- Operations, flags, defaults and help come from the table in `packages/api`, as those of the [MCP server](../mcp/README.md) do.
- It refuses what it would cut or drop, with exit 2 and before the Host is called: an unknown or repeated flag, a missing or unusable value, a file that is no YAML map, a value cut by a comment.
- When the answer to `work submit` is lost, [do what the error says](../../docs/operations/submit-and-follow.md#after-a-late-answer).

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| `SYSTEM_HOME` | `~/.system` | The environment variable that names the Host home, where the socket is. The installed `system` sets it to [its own home](../host/docs/host-home.md), whatever the shell has |

In the repository, run `pnpm system ...`.

## Code

| Path | Holds | Held by |
| --- | --- | --- |
| `src/index.ts`, `bin/system.ts` | From the arguments to the exit status; the entry | `tests/cli.test.ts`; `tests/sync.test.ts` compares the answers with those of the MCP server |

## Connected

Called by the operator, scripts, and sessions without the MCP server. The fields of a Task: [each Workflow](../../docs/operations/write-a-task.md#the-fields-of-each-workflow).
