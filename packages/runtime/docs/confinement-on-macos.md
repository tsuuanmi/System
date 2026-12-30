---
summary: What confines a Worker on a Mac, where the login must be, and what a command can still read there
related: ["[[packages/work/README]]", "[[packages/runtime/docs/confinement]]", "[[packages/runtime/docs/process-namespace]]", "[[docs/operations/install-on-macos]]"]
---
# Confinement on macOS

Part of [runtime](../README.md). Code: `packages/work/src/macos.ts`, `packages/work/bin/macos-namespace.ts`. **Not yet run on a Mac with a real login.** Work there only on repositories you trust.

## A job in place of the namespace

Each command runs in a launchd job of its own. The kernel puts all that a job starts in one coalition, which a process cannot leave.

- **A command sees every process of the machine and can read the environment of the Host user's other processes** (`ps -E`), with any login or token in it. No rule stops this.
- A command can signal its own children, escaped ones too, and no other process. That is the Host's `sandbox-exec` profile. A CLI with its own sandbox on starts without it, and its sandbox then sets the limit.
- When the command ends, what is left in its coalition is killed. When that cannot be proven the run ends with 125.
- `namespaces/` in the Host home holds a record of each running job. **A record that cannot be read keeps the Slot of the Attempt**: the Host names the file on its stderr, once. So does a failure of `ps`, `perl`, `sysctl` or `launchctl`.
- **Known limit**: what the Host starts [outside a job](process-namespace.md#what-the-host-starts-outside), such as a git filter, has no coalition. One that is Apple's own program is not found when it is left behind, and the settlement can confirm the Attempt while it still runs. What another service starts for a command does not end with it either.

## Where the login is

With the sandbox on **no login may be in an environment**, because every command of the user can read it there.

- **Claude Code**: `tokenRef` is refused. The CLI signs in with `.credentials.json` in the `configDir` of the Account ([how to make it](../../../docs/operations/add-an-account.md#claude-code-for-the-sandbox-on-macos)); without it the Account is `signed-out`. A login in the Keychain does not count, because no setting hides it. The same holds for a row without Accounts.
- **Codex**: as on Linux.

## What `sandbox: true` closes

| Refused | Claude Code | Codex |
| --- | --- | --- |
| Reads | The Host homes, [every login](confinement.md#the-logins-that-are-hidden) and `denyRead` | The same and `/tmp` |
| Writes | All but the worktree, `allowWrite`, `commandHome`, the Attempt's temporary directory and parts of the repository's git directory | The same, and the whole git directory |
| Network | All but `allowedDomains` | All |
| Sockets | Unix sockets, and listening on a loopback port | All |

- **Keep the `commandHome` of `claude-code` outside** the Host home and every entry of `denyRead`.
- **Set a short `root`**, such as `/Users/me/.sw`, for Claude Code: the path of [its temporary directory](sockets-and-temporary-directories.md#temporary-directories) has at most 40 bytes there, `/private` counted, and the default is too long. Keep the `root` of `codex` out of `/tmp`.
- `mktemp` without a template ignores `TMPDIR` and is refused to Claude Code: write `mktemp "$TMPDIR/x.XXXXXX"`. `ps` is refused to both.

## What stays open

- Every process and its environment, so a token of another program, or of a Check or a row with the sandbox off.
- Most of the disk, and perhaps the Keychain.
- **The git directory, more than on Linux**: only `refs`, `HEAD`, `packed-refs`, `config`, `config.worktree`, `hooks` and `info` are denied, and only where they were there when the Attempt began. A command of Claude Code can write the rest.
