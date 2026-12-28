---
summary: What allowLocalSockets opens and hides, and why root must be short with the sandbox of Claude Code on
related: ["[[packages/runtime/docs/confinement]]", "[[packages/runtime/docs/this-repository-in-the-sandbox]]", "[[packages/runtime/docs/codex]]"]
---
# Sockets and temporary directories

Part of [runtime](../README.md). Code: `listeningDirectories` in `src/index.ts`, `src/claude-code.ts`, `src/codex.ts`. This is about the sandbox on Linux.

A socket is a way out of a sandbox that only guards the disk. Whoever connects to that of Docker can start a container that writes anywhere; those of the Host, the session bus, `tmux`, an editor or an ssh agent act for the operator.

## What `allowLocalSockets` does

| | `false` | `true` |
| --- | --- | --- |
| Unix sockets | Refused to Claude Code. The Codex row is refused with its sandbox on | **All open**: neither CLI can tell one path from another |
| Loopback ports | Of the command's own network (Claude Code) | The same |
| Hidden | `/run`, `~/.docker/run`, `~/.docker/desktop`, the Host homes | These, `/tmp`, and the directory of every other socket below |

In the hidden `/tmp` the worktree, the temporary directory of the Attempt and, for Claude Code, the socket of its own proxy stay open. Whole directories are hidden, because bubblewrap before 0.5.0 cannot mount over a socket: denying `/run/docker.sock` itself makes every command fail.

**The directory of any other socket that a program holds and the operator may open is hidden whole too**, unless commands may write it.

- That can be a repository's git directory: git's fsmonitor daemon keeps its socket there, and `git` in the worktree needs that directory. Run `git fsmonitor--daemon stop` in a repository whose Works run with `allowLocalSockets`.
- A socket directly in the home, or in a directory above it, fails the Attempt: stop the program that holds it, or have it keep its sockets elsewhere.
- `allowNestedNamespaces` uncovers nothing (tried with the library below). Claude Code's documentation still says to rely on no restriction against a malicious command once it is on.

### What the hiding misses

The sockets are listed once, when the turn starts. Not hidden is one made later, one bound to a relative path, and one with a line break in its path. Name its directory in [`denyRead`](hide-paths.md).

### Codex: when no command starts

- **Known limit: a listed directory that goes during the turn can fail a command.** The Worker sees `bwrap: Can't mkdir <path>: Read-only file system`. The Worker may run it again, or end blocked or with a criterion unmet.
- The row names a hidden directory by its real path and leaves out one inside another, because Codex starts no command with both. Where `allowWrite` or `commandHome` opens a directory between the two, the inner one stays hidden. **Known limit**: with one more writable directory around the outer hidden one, no command starts.
- A path that is itself hidden stays hidden when `allowWrite` or `commandHome` names it too.

With `allowLocalSockets` no rule refuses a command of Codex bubblewrap. With neither `allowLocalSockets` nor `allowNestedNamespaces` a command of Claude Code is refused it ("No permissions to creating new namespace"), and every Unix socket ("Operation not permitted"). Found on 2026-12-22 with Claude Code's sandbox library (`@anthropic-ai/sandbox-runtime` 0.0.84) and in the [source of Codex 0.171.0](https://github.com/openai/codex/tree/rust-v0.171.0/codex-rs/linux-sandbox), not with the CLIs.

## Temporary directories

Every Claude Code session of a user keeps scripts in `/tmp/claude-<uid>`. A command that can write there could change a script that a session outside any sandbox runs next. So with the sandbox on the row gives the CLI a temporary directory of the Attempt, `<root>/<9 characters>`. The CLI makes `claude-<uid>` in it, which commands get as `TMPDIR`.

- **The path of `<root>/<9 characters>/claude-<uid>` has at most 44 bytes** (measured with 2.1.354). With a longer one the CLI would use the shared directory. So the Attempt fails before the CLI starts, and the reason says how long `root` may be: 22 bytes for a user ID of 4 digits, 20 for one of 6, its symlinks resolved. The default `/tmp/system-attempts` has 20. With a longer user ID, or a longer `TMPDIR` of the Host, set `root`.
- It has mode 0700. Anything that has its name already fails the Attempt. It is removed when the turn ends; one that cannot be [costs the turn nothing](files-that-stay.md#a-directory-that-could-not-be-removed).
- To find that of an Attempt: `printf %s <Attempt ID> | sha256sum | cut -c1-9`.
- A `root` inside the shared directory fails the Attempt.

The shared directory is denied for writing wherever a command could reach it, and made when it is not there. Two gaps:

- **One that is a link into a writable path stays writable**, through the place it leads to.
- With `allowLocalSockets`, an `allowWrite` that holds it, such as `/tmp`, opens it for reading.

A Codex Worker gets a `TMPDIR` in the directory of the Attempt.
