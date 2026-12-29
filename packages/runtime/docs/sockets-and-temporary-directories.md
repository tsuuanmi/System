---
summary: What allowLocalSockets opens and hides, and why root must be short with the sandbox of Claude Code on
related: ["[[packages/runtime/docs/confinement]]", "[[packages/runtime/docs/this-repository-in-the-sandbox]]", "[[packages/runtime/docs/codex]]"]
---
# Sockets and temporary directories

Part of [runtime](../README.md). This is about the sandbox on Linux. A socket is a way out of it: whoever connects to that of Docker can write anywhere, and those of the Host, the session bus, an editor or an ssh agent act for the operator.

## What `allowLocalSockets` does

| | `false` | `true` |
| --- | --- | --- |
| Unix sockets | Refused to Claude Code. The Codex row is refused | **All open**: no CLI can tell one path from another |
| Hidden | `/run`, `~/.docker/run`, `~/.docker/desktop`, the Host homes | These, `/tmp`, and the directory of every other socket that a program holds and the operator may open, unless commands may write it |

Commands have a loopback of their own, not the machine's.

- Git's fsmonitor daemon keeps its socket in the git directory, which would be hidden. Run `git fsmonitor--daemon stop` in a repository whose Works run with `allowLocalSockets`.
- A socket directly in the home, or in a directory above it, fails the Attempt: stop the program that holds it, or have it keep its sockets elsewhere.
- The vendor of Claude Code says to rely on no restriction against a malicious command once `allowNestedNamespaces` is on.

### What the hiding misses

The sockets are listed once, when the turn starts. **Not hidden** is one made later, one bound to a relative path, and one with a line break in its path. Name its directory in [`denyRead`](hide-paths.md), never the socket: with bubblewrap before 0.5.0 that makes every command fail.

### Codex: when no command starts

- A hidden directory that goes during the turn can fail a command: `bwrap: Can't mkdir <path>: Read-only file system`.
- Where `allowWrite` or `commandHome` opens a directory between two hidden ones, and one more writable directory holds the outer one, no command starts.

## Temporary directories

Every Claude Code session of a user keeps scripts in `/tmp/claude-<uid>`. A command that can write there could change a script that a session outside any sandbox runs next. So with the sandbox on that directory is denied for writing, and the CLI gets one of the Attempt, `<root>/<9 characters>`.

- **The path of `<root>/<9 characters>/claude-<uid>` has at most 44 bytes.** With a longer one the CLI would use the shared directory, so the Attempt fails and the reason says how long `root` may be: 22 bytes for a user ID of 4 digits, 20 for one of 6, its symlinks resolved.
- **A shared directory that is a link into a writable path stays writable.** With `allowLocalSockets`, an `allowWrite` that holds it, such as `/tmp`, opens it for reading.
