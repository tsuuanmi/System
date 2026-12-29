---
summary: What a contained Check can and cannot reach on macOS, and what differs from Linux
covers: [packages/verification/src/contain.ts, packages/verification/src/checks.ts]
related: ["[[packages/verification/docs/containment]]", "[[packages/runtime/README]]"]
---
# Containment on macOS

Part of [verification](../README.md). A Check runs in [a launchd job](../../runtime/docs/confinement-on-macos.md#a-job-in-place-of-the-namespace) in place of the process namespace. One that ignores the interrupt at its limit has status 124, not 137. With `sandbox: true` a `sandbox-exec` profile contains it. A path in `readable` or `writable` that is not there, or a hidden path in a `writable` one, stops the Check without a Verdict.

**Leave the sandbox off for a Check that uses `sandbox-exec` or `launchctl` itself**, as the tests of this repository do, or opens a pseudo-terminal: none works inside.

## What it closes

- **Refused**, to read, write, run or link: `/Users`, `/Volumes` and every other directory in `/` that is not of the system; the shared temporary directories; the operator's home, the Host home, the login directory of every Account that signs in from a file; and `hide`.
- **Read again:** the tools on `PATH`, the git directory of the repository and `readable`. A hidden path inside a `readable` one stays hidden, unlike on Linux; one named in both is open.
- **Written:** the scratch directory, which holds the checkout, `HOME` and `TMPDIR`, and `writable`.
- **Other programs:** it may not ask one to open something, send it an Apple event or attach a debugger to a process that is not its own, and may not run `top`.
- **Network:** `network: false` refuses every address, the loopback one included. Unix sockets are open only in the scratch directory and `writable`, or when `readable` names one.

## Temporary files

A contained Check has no private `/tmp`: `TMPDIR` is `<scratch>/tmp`, unless `env` sets another. `mktemp` needs a template: `mktemp "$TMPDIR/x.XXXXXX"`. Name a Unix socket there by a relative path, as the whole one is too long.

## What it does not close

- **The environment of other processes of the same user can be read.** Keep tokens out of the environment of your programs, and turn on the sandbox of the row `claude-code` too: with it off, the token of an Account stands in the environment of its CLI.
- `/System`, `/Library`, `/Applications`, `/usr`, `/opt` and most of `/private`, `/etc` among it, are readable, and so are files directly in `/`. Add secret places to `hide`.
- The `configDir` of a Claude Code Account with a `tokenRef` is readable where it lies outside the refused directories. Name it in `hide` when it holds a login too.
- With `network: true`, every port of the machine.
- System services such as the Keychain: what they give a Check is not known.
- Shared memory of the same user's programs, and the use of resources.

## When it is removed

The [removal of a scratch directory](run-a-check.md#what-could-not-be-removed) goes by name: a link that takes its place after the last look is followed.
