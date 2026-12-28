---
summary: How to prepare a command home and a package store so that Workers can install and test this repository in the sandbox
related: ["[[docs/operations/setup]]", "[[packages/runtime/docs/sockets-and-temporary-directories]]", "[[packages/runtime/docs/settings]]"]
---
# This repository in the sandbox

Part of [runtime](../README.md). The tests of this repository listen on Unix sockets and loopback ports, start bubblewrap, write `/var/tmp` and, where the Check runner has its own sandbox off, write in `HOME`. The [setup guide](../../../docs/operations/setup.md#turn-the-sandbox-on-or-off) has the config that opens that.

## Make the command home

Make it once, under your own home and not under `/var/tmp`, where a test of `verification` finds it unhidden. Name a package store in it, and fill it by one install in a checkout of this repository that has no `node_modules`:

```sh
mkdir -p -m 700 ~/system-worker ~/system-worker/.config/pnpm
echo "storeDir: $HOME/system-worker/store" > ~/system-worker/.config/pnpm/config.yaml
HOME=$HOME/system-worker corepack pnpm install --frozen-lockfile
```

- **The store must be named.** pnpm cannot hard link from a store on another mount, which every writable path of the sandbox is; it then ignores the default store and downloads. A read-only store fails the same way.
- **The home is shared by all Attempts and Accounts of the rows that name it.** What one Worker leaves there, such as a changed package, runs in the next one's sandbox. Use it for nothing else.
- **Never install again in a home that Workers have written.** Make it anew, as step 2 of the [setup guide](../../../docs/operations/setup.md#turn-the-sandbox-on-or-off) says.

## When a package or the lockfile changes

| Row | Do |
| --- | --- |
| `claude-code` | Set `allowedDomains: [registry.npmjs.org]` for a repository whose lockfile can change |
| `codex`, which has no such field | Make the home anew after each change of the lockfile, with the new one |

A changed lockfile needs the registry even when every package is in the store: pnpm checks one it has not verified yet, and remembers those it has in `.cache/pnpm/lockfile-verified.jsonl` of the command home. Without the registry the install fails after minutes with `ERR_PNPM_META_FETCH_FAIL`.

## What passes

- The whole suite passed in the sandbox of Claude Code.
- **It does not pass in that of Codex.** With a `root` in `/tmp` a store cannot sync its hidden parent directory. With one in `/var/tmp` most tests that fail have a path too long for a socket.
- It does not pass on [macOS](confinement-on-macos.md), where sockets are refused.

Tried on a scratch Host with `sandbox`, `allowLocalSockets` and `commandHome`, 2026-12-23: turns installed the packages and passed the typecheck and the tests of their Task, `development` with Codex 0.171.0, and `development`, `review` and `investigate` with Claude Code 2.1.354. **Not tried with a real CLI**: a `review` or `investigate` turn of Codex, whose sandbox arguments do not depend on the step.
