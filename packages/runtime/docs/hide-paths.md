---
summary: How to keep your own files from Workers with denyRead, and why an entry or a row is refused
related: ["[[packages/runtime/docs/confinement]]", "[[packages/runtime/docs/settings]]"]
---
# Hide paths with `denyRead`

Part of [runtime](../README.md). Code: `src/claude-code.ts`, `unhidden` and `checkProgram` in `src/codex.ts`. `denyRead` lists absolute paths. A directory is hidden with all that is in it.

| Row | Sandbox off | `sandbox: true` |
| --- | --- | --- |
| `claude-code` | Refused to the Read and Edit tools. **Hides nothing from commands** | Hidden from commands too |
| `codex` | **Hides nothing**: the field has no effect | Hidden from commands |

An entry may lie in another one, hold the Host home, a login or sockets, or not exist. A path of `allowWrite` or the `commandHome` inside an entry stays open. The CLI itself still reads its login. An entry that goes away during a turn can fail a command.

**On `claude-code` no entry is checked**: name the real path, without `*`, `?`, `[`, `]`, `{` or `}`, which the CLI may read as a pattern. On `codex` an entry may be a symlink; the place it leads to is hidden.

## Why an Attempt is refused

On either row (on `codex` only with the sandbox on) an entry that holds the worktree fails the Attempt: set `root` elsewhere. With the sandbox on, `codex` also refuses, and names what to change:

- an entry that is, or lies in, a path of `allowWrite` or the `commandHome`, and one with a symlink there on the way to it. A command could rename the directory or point the link elsewhere, and the next command would read the entry;
- an entry whose real path has one of `*?[]{}\`. `notes[1]` would hide `notes1` and leave the file `notes[1]` open. Name the directory it is in.

## Why the Codex row is refused

The Codex CLI starts itself again inside the sandbox of each command, so its program must not lie in a hidden path: an entry, a Host home, a login, `/tmp`, or a directory of the machine's sockets. Otherwise no command starts. The row is then refused, and the reason names both. It is refused on macOS too, where this is untried.

- The standalone installer puts the program in `~/.codex/packages`. With `~/.codex` in the list, or as the `home` of an Account, install the CLI elsewhere, or name what is beside `packages`, such as `~/.codex/auth.json`.
- While the Codex row serves with its sandbox on, a `claude-code` row that adds a login directory holding the program is refused too. To move the program and put a login in its old place, change the `codex` row first.
- **Known limit**: where `command` is a script that starts a program elsewhere, as an npm install is, a hidden path that holds only that program is not refused, and no command starts.
- A turn does not look again: a program moved into a hidden path while the row serves is not noticed.
