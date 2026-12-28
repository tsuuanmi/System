---
summary: What confines a Worker on a Mac, where the login must be, and what a command can still read there
related: ["[[packages/work/README]]", "[[packages/runtime/docs/confinement]]", "[[packages/runtime/docs/process-namespace]]", "[[docs/operations/setup]]"]
---
# Confinement on macOS

Part of [runtime](../README.md). Code: `packages/work/src/macos.ts` and `packages/work/bin/macos-namespace.ts` for the job, `src/claude-code.ts` and `src/codex.ts` for the sandbox. **Not yet run on a Mac with a real login.** Work there only on repositories you trust.

## A job in place of the namespace

macOS has no process namespace. Each command runs in a launchd job of its own, in the domain `user/<uid>`. The kernel puts all that a job starts in one coalition, which a process cannot leave. With the CLI's sandbox off, `sandbox-exec` lets a command signal its own children and nothing else. A [contained Check](../../verification/docs/containment-on-macos.md) adds rules of its own.

- **A command sees every process of the machine and can read the environment of the Host user's other processes** (`ps -E`), with any login or token in it: that of the Host, of other Attempts and of Checks. No rule stops this.
- When the command ends, what is left in its coalition is killed. When that cannot be proven the run ends with 125 after at most 92 seconds, without the rest of the output.
- `namespaces/` in the Host home holds a record of each running job of an Attempt, by which the [settlement](after-a-restart.md) ends what a killed Host left. **A record that cannot be read keeps the Slot of the Attempt**: the Host names the file on its stderr, once while it runs. So does a failure of `ps`, `perl`, `sysctl` or `launchctl`.

Known limits:

- The coalition is read by `/usr/bin/perl` with a system call Apple does not document. A Host that cannot use it does not start.
- The mark of an Attempt is not found on Apple's own programs, such as `/bin/sleep`. Their coalition is.
- **What the Host starts [outside a job](process-namespace.md#what-the-host-starts-outside) has no such coalition**: `git`, `rm`, `chmod`, a filter, a hook that git still runs. One of these that is Apple's own program, or the `/bin/sh` of a filter or hook, is not found when it is left behind, and the settlement can confirm the Attempt while it still runs.
- What another service starts for a command, such as a launchd job of its own, does not end with it.

## Where the login is

With the sandbox on **no login may be in an environment**, because every command of the user can read it there.

- **Claude Code**: `tokenRef` is refused. The CLI signs in with `.credentials.json` in the `configDir` of the Account ([how to make it](../../../docs/operations/setup.md#a-claude-code-account-for-the-sandbox-on-macos)). Without that file the Account is `signed-out` before the CLI starts. The CLI puts a login in the Keychain where it can, and in the file where the Keychain refuses, as over SSH ([authentication](https://code.claude.com/docs/en/authentication)). One in the Keychain does not count, because no setting hides it. The same holds for a row without Accounts.
- **Codex**: `auth.json` in `home`, as on Linux.

## What `sandbox: true` closes

It is the CLI's own sandbox, Seatbelt. macOS starts no sandbox inside another, so the CLI runs in its job without `sandbox-exec`.

| Refused | Claude Code | Codex |
| --- | --- | --- |
| Reads | The Host homes, [every login](confinement.md#the-logins-that-are-hidden) and `denyRead` | The same and `/tmp` |
| Writes | All but the worktree, `allowWrite`, `commandHome`, the temporary directory of the Attempt and the git directory of the repository. In that, `refs`, `HEAD`, `packed-refs`, `config`, `config.worktree`, `hooks` and `info` are denied where they are there | All but the worktree, `allowWrite`, `commandHome` and a `TMPDIR` of the Attempt |
| Network | All but `allowedDomains` | All |
| Sockets | Unix sockets, and listening on a loopback port | All |

- `allowLocalSockets` is refused: a command has no network of its own, so its sockets would be the machine's. So is `allowNestedNamespaces`: there are no namespaces.
- What [the repository's settings](settings-of-the-repository.md) name is taken back as on Linux.
- **Set a short `root`**, such as `/Users/me/.sw`, for Claude Code. The path of [the CLI's temporary directory](sockets-and-temporary-directories.md#temporary-directories) has at most 40 bytes there, `/private` counted, and the default under `/var/folders` is too long. The 40 is worked out from the 44 of Linux, not measured; one of 36 bytes worked. Keep the `root` of `codex` out of `/tmp`, which is hidden from its commands.
- **`mktemp` without a template ignores `TMPDIR`** and is refused in the sandbox of Claude Code. Write `mktemp "$TMPDIR/x.XXXXXX"`.
- `ps` is refused in both sandboxes. A command of Claude Code can commit; one of Codex cannot.

## What stays open

- Every process of the machine and its environment, so a token of another program, or of a Check or a row with the sandbox off.
- Most of the disk, as on Linux.
- The Keychain: what a command can ask of it is not known.
- **The git directory, more than on Linux**: a part that is not named above, or was not there when the Attempt began, can be written by a command of Claude Code.

## Tried

On GitHub's macOS 15 and 26, 2026-12-23, with made-up logins: a command read no login file, also through a symlink, wrote only where the table says, reached no network but an allowed domain of Claude Code, and could not signal the Host. That was Claude Code 2.1.357 in a turn whose model was a stand-in, and the commands of Codex 0.180.0 through `codex sandbox` with the row's own arguments. Both sandboxes, without the rows, also refused `launchctl submit`.
