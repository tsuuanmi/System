---
summary: The command line of a Host - how `system <operation>` turns flags into parameters, and what it refuses to send
covers: [packages/cli/src/index.ts, packages/cli/bin/system.ts]
---
# cli

`system <operation>` runs one operation of the [client contract](../api/README.md) and prints the result as JSON.

## How it works

`system help` lists the operations, and `system help work.submit` the parameters of one. Each flag becomes a parameter, by its type in the schema. Only the result goes to stdout, messages go to stderr. The [exit status](src/index.ts) says how it ended.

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

- It refuses what it would cut or drop, with exit 2 and before the Host is called: an unknown or repeated flag, a missing or unusable value, a file that is no YAML map, a value cut by a comment.
- When the answer to `work submit` is lost, [do what the error says](../../docs/operations/submit-and-follow.md#after-a-late-answer).

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| `SYSTEM_HOME` | `~/.system` | The environment variable that names the Host home, where the socket is. The installed `system` sets it to [its own home](../host/docs/host-home.md), whatever the shell has |
