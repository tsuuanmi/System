---
summary: What a contained Check can and cannot reach on macOS, and what differs from Linux
covers: [packages/verification/src/contain.ts]
related: ["[[packages/verification/docs/containment]]", "[[packages/runtime/README]]"]
---
# Containment on macOS

Part of [verification](../README.md). Code: `containRules` in `src/contain.ts`. With `sandbox: true` the Check runs in [its launchd job](../../runtime/docs/confinement-on-macos.md#a-job-in-place-of-the-namespace) under one `sandbox-exec` profile. `true` runs under it first. The Check does not run, and there is no Verdict, when the profile cannot be applied, a path in `readable` or `writable` is not there, or a hidden path lies in a `writable` one.

**Leave it off for a Check that uses `sandbox-exec` or `launchctl` itself**, as the tests of this repository do: neither works inside, and no pseudo-terminal can be opened.

## What it closes

The rules hold for the real path of a file, so also through a symlink.

- **Refused**, to read, write, run or link: every directory in `/` that is not of the system, `/Users` and `/Volumes` among them; the shared temporary directories; the operator's home, the Host home, the login directory of every Account that signs in from a file; and `hide`. An access fails with `Operation not permitted`, where Linux shows an empty directory.
- **Read again:** the tools on `PATH`, the git directory of the repository and `readable`. A hidden path inside a `readable` one stays hidden, unlike on Linux; one named in both is open.
- **Written:** the scratch directory with the checkout, `HOME` and `TMPDIR`, `writable`, and `/dev/null`, `/dev/zero` and what a process has open. A hard link to a file outside is refused.
- **Network:** `network: false` refuses every address, the loopback one included. Unix sockets are open only in the scratch directory and `writable`, or when `readable` names one.
- The Check cannot ask another application to act, attach a debugger to a process that is not its own, or run `top`.

## Temporary files

There is no private `/tmp`: `TMPDIR` is `<scratch>/tmp`, unless `env` sets another. `mktemp` without a template does not read `TMPDIR` and is refused, so a script writes `mktemp "$TMPDIR/x.XXXXXX"`. The path is long. The address of a Unix socket has room for about 100 bytes, so name a socket there by a relative path, or give a short directory in `writable`.

## What it does not close

- **The environment of other processes of the same user can be read.** Keep tokens out of the environment of your programs, and turn on the sandbox of the row `claude-code` too: with it off, the token of an Account stands in the environment of its CLI.
- `/System`, `/Library`, `/Applications`, `/usr`, `/opt` and most of `/private`, `/etc` among it, are readable. Add secret places in them to `hide`.
- The `configDir` of a Claude Code Account with a `tokenRef` is readable where it lies outside the directories above. Its token is in the Host home and stays closed. Name the directory in `hide` when it holds a login too.
- With `network: true`, every port of the machine.
- System services asked by a Mach message, the Keychain among them. What they give a Check is not known.
- Shared memory of the same user's programs, the files directly in `/`, and any limit of resources.

## Tried

The tests ran on GitHub's macOS 15 and 26 in December 2026. The Check of a real project on a Mac was not tried. On Linux the tests read the rules, and a Check runs in a job of stand-ins that enforce nothing.
