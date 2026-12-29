---
summary: How to keep your own files from Workers with denyRead, how a command home may lie in a hidden path, and why an entry or a row is refused
related: ["[[packages/runtime/docs/confinement]]", "[[packages/runtime/docs/settings]]"]
---
# Hide paths with `denyRead`

Part of [runtime](../README.md). `denyRead` lists absolute paths. A directory is hidden with all that is in it, but on Linux commands of Codex can read [the git directory of the Attempt's own repository](confinement.md#the-git-directory-of-the-repository) in it.

| Row | Sandbox off | `sandbox: true` |
| --- | --- | --- |
| `claude-code` | Refused to the Read and Edit tools. **Hides nothing from commands** | Hidden from commands too |
| `codex` | **Hides nothing** | Hidden from commands |

A path of `allowWrite` or the `commandHome` inside an entry stays open, on `claude-code` [with limits](#a-commandhome-in-the-host-home). An entry that holds the worktree fails the Attempt: set `root` elsewhere.

**On `claude-code` no entry is checked**: name the real path, without `*?[]{}`, and keep it out of `allowWrite` and `commandHome`. A command could rename the directory around it, and the next command would read it. With its sandbox on, `codex` refuses such an entry and names what to change.

## A `commandHome` in the Host home

On Linux the `commandHome` of the `claude-code` and `codex` rows, also that of a [machine](other-machines.md), may be a directory in the Host home, such as `~/.system/workers`, or in an entry of `denyRead`. Commands can write there. The rest stays hidden from them.

**Name a directory that nothing else uses**: commands can write all of it, so not `projects/` or `releases/`, and none that holds [a login](confinement.md#the-logins-that-are-hidden), such as `accounts/`.

For `claude-code`:

- Only commands use it: the Read and Edit tools are refused it, as all of the Host home.
- One that is itself an entry of `denyRead` stays closed.
- A path of `allowWrite` in a hidden path is open to commands too, but only where each hidden path around it also holds the `commandHome`.
- **Not on macOS**: keep it outside the Host home and every entry of `denyRead`.

It rests on how Claude Code reads a deny rule that is a glob (`editRules` in `src/claude-code.ts`). Tried with both real command lines on Linux: commands wrote and installed there, and the rest of the Host home could not be opened. Not tried: a path of `allowWrite` in the Host home, a `commandHome` in a directory that only `denyRead` names or on another machine, and whether the globs refuse the tools without the `Read` rules beside them.

## Why the Codex row is refused

The Codex CLI starts itself again inside the sandbox, so its program must not lie in a hidden path: an entry, a Host home, a login, `/tmp`, or a directory of the machine's sockets. The row is then refused, and the reason names both.

- The standalone installer puts the program in `~/.codex/packages`. To hide `~/.codex`, or use it as the `home` of an Account, install the CLI elsewhere, or name what is beside `packages`, such as `~/.codex/auth.json`.
- While that row serves, a `claude-code` row that adds a login directory holding the program is refused too. Change the `codex` row first.
- **Known limit**: a program that `command` starts from elsewhere, as an npm install does, or that is moved later is not noticed, and no command starts.
