---
summary: How to keep your own files from Workers with denyRead, and why an entry or a row is refused
related: ["[[packages/runtime/docs/confinement]]", "[[packages/runtime/docs/settings]]"]
---
# Hide paths with `denyRead`

Part of [runtime](../README.md). `denyRead` lists absolute paths. A directory is hidden with all that is in it.

| Row | Sandbox off | `sandbox: true` |
| --- | --- | --- |
| `claude-code` | Refused to the Read and Edit tools. **Hides nothing from commands** | Hidden from commands too |
| `codex` | **Hides nothing** | Hidden from commands |

A path of `allowWrite` or the `commandHome` inside an entry stays open. An entry that holds the worktree fails the Attempt: set `root` elsewhere.

**On `claude-code` no entry is checked**: name the real path, without `*?[]{}`, and keep it out of `allowWrite` and `commandHome`. A command could rename the directory around it, and the next command would read it. With its sandbox on, `codex` refuses such an entry and names what to change.

## Why the Codex row is refused

The Codex CLI starts itself again inside the sandbox, so its program must not lie in a hidden path: an entry, a Host home, a login, `/tmp`, or a directory of the machine's sockets. The row is then refused, and the reason names both.

- The standalone installer puts the program in `~/.codex/packages`. To hide `~/.codex`, or use it as the `home` of an Account, install the CLI elsewhere, or name what is beside `packages`, such as `~/.codex/auth.json`.
- While that row serves, a `claude-code` row that adds a login directory holding the program is refused too. Change the `codex` row first.
- **Known limit**: a program that `command` starts from elsewhere, as an npm install does, or that is moved later is not noticed, and no command starts.
