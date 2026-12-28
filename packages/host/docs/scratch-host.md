---
summary: How to serve a commit on a temporary home and repository, and what differs from the installed Host
covers: [packages/host/src/scratch.ts]
related: ["[[docs/operations/recovery-and-releases]]", "[[packages/runtime/README]]"]
---
# A scratch Host

Part of [host](../README.md). Code: `src/scratch.ts`. It serves the code it is run from without touching the installed Host: to try a change, or to [rehearse a release](../../../docs/operations/recovery-and-releases.md#rehearse-a-release-on-a-machine).

```sh
pnpm --silent host scratch --accounts <ref>[,<ref>...] [--works <n>]
SYSTEM_HOME=<home> pnpm --silent system status    # ask it
```

Its line of output adds `home`, `repository` and `attempts` to that of `serve`. It reads the settings of the Host home and boots with these differences:

| Part | On the scratch Host |
| --- | --- |
| Home and store | A new directory `system-scratch-*` under the temporary directory, with an empty store |
| Attempts | In `sysa-*` beside it |
| Accounts | Only those of `--accounts`, with their settings. A row with none of them is disabled |
| Logins and tokens | **The installed ones, used in place**: `accounts` is a link, and `.credentials.yaml` is read where it is |
| Reads | The installed home is added to [`denyRead`](../../runtime/README.md#paths-of-your-own-denyread) of `claude-code`, and of `codex` with `sandbox` on. Without its sandbox `codex` hides nothing |
| Workspace | One new git repository, whose Check is `node --test`. Nothing is published |
| Schedules, Memory, dashboard, MCP over HTTP, [other machines](other-machines.md) | None |
| Works | At most `--works`. Without it there is no limit |

## When it does not work

- **An Account is refused, and nothing starts**: it is not in the settings, or its Runtime row runs neither `@system/runtime/claude-code` nor `@system/runtime/codex`. The [`antigravity` row](../../runtime/README.md#the-antigravity-root) is such a row: it takes no paths to hide, and fails when its `root` is below a directory that every user can write.
- **An Attempt fails and asks for a shorter `root`**: with `sandbox: true` the [sandbox of Claude Code](../../runtime/README.md#temporary-directories) takes no long path. Start the command with `TMPDIR=/tmp`.
- **Each Codex Attempt fails**: an `allowWrite` of the row holds the installed home.

## Stop it

SIGTERM, SIGINT and SIGHUP stop it. SIGHUP comes when its terminal is closed, and `nohup` does not keep it from that. It then removes the home, the repository and the Attempts; the installed logins stay. A directory that it cannot remove is named on stderr, with the exit status unchanged. A SIGKILL leaves them all: [what to delete then](../../../docs/operations/recovery-and-releases.md#rehearse-a-release-on-a-machine).
