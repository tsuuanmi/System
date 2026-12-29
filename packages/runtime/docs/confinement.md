---
summary: What a Worker and its commands can and cannot reach, with the sandbox off and on
covers: [packages/runtime/src/index.ts, packages/runtime/src/claude-code.ts]
related: ["[[packages/runtime/docs/hide-paths]]", "[[packages/runtime/docs/sockets-and-temporary-directories]]", "[[packages/runtime/docs/process-namespace]]", "[[docs/architecture/development-phase]]"]
---
# Confinement

Part of [runtime](../README.md). The CLI's own sandbox for commands is **off by default** ([the Development phase](../../../docs/architecture/development-phase.md#what-is-on-and-off)). `sandbox: true` on the row turns it on.

**With the sandbox off a command can read and write whatever the operator can**, the Host home and the login files included, and reach the network. Use only approved workspaces that hold nothing sensitive.

This page is about `claude-code` and `codex` on Linux. See also [Antigravity](antigravity.md#what-a-run-can-reach) and [macOS](confinement-on-macos.md).

## With the sandbox on or off

- **Environment**: `PATH`, `HOME`, `LANG`, `LC_ALL`, `TZ`, System's commit identity and git settings, and nothing else of the Host's. `HOME` is the operator's, or `commandHome` with the sandbox on.
- **Push** over SSH is refused. Claude Code is also denied `git push`, `git stash` and `gh`. A precaution against accident: a Worker can get past it.
- **The token of a Claude Code Account** is unset before each command. With the real command line only a stand-in variable was tried.
- **The operator's own setup**: no hooks, plugins, personal skills or MCP servers reach a Worker. The repository's skills and instruction files do.

## With `sandbox: true`

| | Claude Code | Codex |
| --- | --- | --- |
| Reads | The Host homes, every login below and [`denyRead`](hide-paths.md) are hidden | The same, and `/tmp`, but for [the repository's own git directory](#the-git-directory-of-the-repository) |
| Writes | Only the worktree, `allowWrite`, `commandHome` and the temporary directory of the Attempt | The same |
| Network | None but `allowedDomains` | None |
| [Unix sockets](sockets-and-temporary-directories.md) | Refused without `allowLocalSockets` | Needs `allowLocalSockets` |
| Programs that the repository's settings name | [Taken back, or refused](settings-of-the-repository.md) | [See Codex](codex.md#what-the-repository-can-bring) |

## The logins that are hidden

With the sandbox on, and by `antigravity` always:

- the login directory of every Account that a row lists;
- the operator's `~/.claude/.credentials.json`, `~/.codex/auth.json` and `~/.gemini/antigravity-cli/antigravity-oauth-token`;
- `~/.ssh` and `~/.config/gh`.

**Any other login goes in [`denyRead`](hide-paths.md)**, also that of `gh` where `GH_CONFIG_DIR` or `XDG_CONFIG_HOME` puts it elsewhere. No row checks these rules:

- **Keep every login out of the paths that commands may write** (`allowWrite`, `commandHome`). A command could rename a directory around it, and the next command would read it.
- Keep `*?[]{}\` out of the path of a login: the CLI reads them as a pattern.
- A login hidden as a single file is the file that was there when the command started. What a program puts in its place later is not covered.
- A login directory that only a refused config names, outside the Host home, is not hidden.

## The git directory of the repository

With the sandbox on it is mounted read-only, for the CLI itself too. **It needs git 2.31 or later.**

- Commands of Claude Code may write `objects`, `lfs` and most of the worktree's own directory. So they can commit, and cannot make a branch, a tag, a stash or a worktree. Commands of Codex may write none of it.
- **Commands can read all of it, `config` too**: keep no token in the URL of a remote or in `http.extraheader`.
- **Where a path that `codex` hides holds it**, such as the Host home, its commands on Linux still read this one git directory, read-only: it is mounted once more below `system-git` in the temporary directory of the Attempt, and the worktree's `.git` leads there. Not done for one that is itself a hidden path, or that holds one or a program's socket when the turn starts.
- **Known limit**: the directories above are not guarded. Keep the repository out of `/tmp` and every other directory that commands may write.
- **Known limits of `system-git`**: a relative path in the git directory with enough `../` leads out of it, to where commands may write. A command can connect to a socket that a program makes in the git directory during the turn, as git's fsmonitor daemon does, or bound by a relative name. With `allowWrite` over the `root` of the Attempts, a command can move its Attempt directory away and make a false git directory at the old path, which a git outside the sandbox that kept the old directory would read.

## Known limits

With the sandbox on these stay open:

- **Reading most of the disk**: other projects, worktrees of other Attempts, `~/.claude`. Put secrets in `denyRead`.
- Writing `/var/tmp`, and [some sockets](sockets-and-temporary-directories.md#what-the-hiding-misses).
- The CLI itself, which is not in its sandbox. The vendor of Claude Code calls that sandbox no hard security boundary.

And always:

- **Without an Account a Claude Code Worker uses the operator's own login.**
- [Some processes](../../work/docs/after-a-restart.md) are not found by the mark of an Attempt.
- With the sandbox off, an edit in place of a file in `node_modules` can change it in every checkout that shares the package store, also in one that a Check reads, until the package is installed anew.
- The base commit of a Work is not pinned. When no branch holds it any more, git may remove it.
- A Codex Worker has a web tool. A Claude Code Worker is offered only `Bash`, `Read`, `Edit`, `Write`, `Skill` and `Task`, the subagent tool: none that searches the web, asks the operator, schedules or publishes. This limits its tools, not what a command reaches.
