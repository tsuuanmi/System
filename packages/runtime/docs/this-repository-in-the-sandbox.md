---
summary: How to prepare a command home and a package store so that Workers can install and test this repository in the sandbox
related: ["[[docs/operations/turn-on-the-sandbox]]", "[[packages/runtime/docs/sockets-and-temporary-directories]]", "[[packages/runtime/docs/settings]]"]
---
# This repository in the sandbox

Part of [runtime](../README.md). The config is in the [setup guide](../../../docs/operations/turn-on-the-sandbox.md). The whole suite passes in the sandbox of Claude Code. It does not in that of Codex, nor on macOS.

## Make the command home

Once, under your own home and not under `/var/tmp`. On Linux it may also lie [in the Host home](hide-paths.md#a-commandhome-in-the-host-home): put its path for `~/system-worker`. Run the install in a checkout of this repository that has no `node_modules`:

```sh
mkdir -p -m 700 ~/system-worker ~/system-worker/.config/pnpm
echo "storeDir: $HOME/system-worker/store" > ~/system-worker/.config/pnpm/config.yaml
HOME=$HOME/system-worker corepack pnpm install --frozen-lockfile
```

- **The store must be named** and writable: pnpm cannot link from one on another mount, and would download.
- **All Attempts and Accounts of the rows that name the home share it.** What one Worker leaves there runs in the next one's sandbox. Use it for nothing else.
- **Never install again in a home that Workers have written.** [Make it anew](../../../docs/operations/turn-on-the-sandbox.md#after-pnpm-lockyaml-changed).

## When a package or the lockfile changes

pnpm checks a changed lockfile with the registry, even when the store has every package. Without it the install fails after minutes with `ERR_PNPM_META_FETCH_FAIL`.

- `claude-code`: set `allowedDomains: [registry.npmjs.org]`.
- `codex` has no such field: make the home anew with the new lockfile.
