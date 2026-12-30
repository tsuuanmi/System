---
summary: How to serve a commit on a temporary home and repository, and what differs from the installed Host
covers: [packages/host/src/scratch.ts]
<<<<<<< HEAD
related: ["[[docs/operations/rehearse-a-release]]"]
=======
>>>>>>> 04d38eabad5eb2fe03519eed81dac32c589c28cc
---
# A scratch Host

It serves the code it is run from beside the installed Host, which it does not touch, to try a change or [rehearse a release](../../../docs/operations/rehearse-a-release.md).

```sh
pnpm --silent host scratch --accounts <ref>[,<ref>...] [--works <n>]
SYSTEM_HOME=<home> pnpm --silent system status    # ask it
```

It prints its `home`, `repository` and `attempts`, reads the installed settings and differs in this:

| Part | On the scratch Host |
| --- | --- |
| Home, store, Attempts | New and empty, in the temporary directory |
| Accounts | Only those of `--accounts` |
| Logins and tokens | **The installed ones, used in place** |
| The installed home | Hidden from the CLI Workers by [`denyRead`](../../runtime/docs/confinement.md#hide-paths-with-denyread). **Without the sandbox of their row, their commands can still read it** |
| Workspace | One new repository, whose Check is `node --test`. Nothing is published |
| Schedules, Memory, dashboard, [other machines](other-machines.md) | None |
| Works | At most `--works`. **Without it there is no limit** |

## When it does not work

- **An Account is refused**: it is not in the settings, or its Runtime is neither Claude Code nor Codex.
- **An Attempt asks for a shorter `root`**: start the command with `TMPDIR=/tmp`.
- **Each Codex Attempt fails**: an `allowWrite` of the row holds the installed home.

## Stop it

SIGTERM, SIGINT or closing its terminal stops it, `nohup` or not. It then removes its home, repository and Attempts; the installed logins stay. After a SIGKILL [delete them yourself](../../../docs/operations/rehearse-a-release.md).
