---
summary: What a Worker and its commands can and cannot reach, with the sandbox off and on
covers: [packages/runtime/src/index.ts, packages/runtime/src/claude-code.ts]
related: ["[[packages/runtime/docs/hide-paths]]", "[[packages/runtime/docs/sockets-and-temporary-directories]]", "[[packages/runtime/docs/process-namespace]]", "[[docs/decisions/ADR-0009-development-phase]]"]
---
# Confinement

Part of [runtime](../README.md). Code: `src/index.ts`, `settingsFor` in `src/claude-code.ts`. The CLI's own sandbox for commands is **off by default** ([ADR-0009](../../../docs/decisions/ADR-0009-development-phase.md)): a command then has the operator's own access to disk and network, which lets it install and run a repository's toolchain. `sandbox: true` on the row turns it on. The `sandbox` row of the Profile stays disabled and is another thing.

**With the sandbox off a command can read and write whatever the operator can**, the Host home and the credentials file included. Use only approved workspaces that hold nothing sensitive.

This page is about `claude-code`, and about `codex` where it says so. See also [Codex](codex.md), [Antigravity](antigravity.md#what-a-run-can-reach) and [macOS](confinement-on-macos.md).

## With the sandbox on or off

| What | How |
| --- | --- |
| Reads of the Host home, `~/.dsh`, the CLI's login file, the login directory of the Account and `denyRead` | Refused to the Read and Edit tools. With the sandbox on, to commands too |
| The operator's own setup | No hooks, plugins, personal skills or MCP servers of the operator. The repository's skills and those built into the CLI reach a Worker, and its `CLAUDE.md` and `AGENTS.md`; [not those of the directories above](settings-of-the-repository.md#instruction-files-above-the-worktree) |
| The CLI's tools | `Bash`, `Read`, `Edit`, `Write`, `Skill`, `Task` (subagents) and `StructuredOutput`. No other, one that a later CLI adds included. This limits tools, not commands |
| Push, stash, GitHub CLI | Denied by rule; `GIT_SSH_COMMAND` refuses. A precaution against accident: a Worker can get past it |
| Environment | `PATH`, `HOME`, `LANG`, `LC_ALL`, `TZ`, System's commit identity and the `GIT_CONFIG_` entries by which git [flushes to the disk](../../git/docs/call-git.md#what-is-flushed-to-the-disk). Nothing else of the Host's. `HOME` is the operator's for every Account, so a command finds the same toolchain; with the sandbox on it can be `commandHome` |
| The token of an Account | The CLI gets it. Its commands do not: a file named by `CLAUDE_ENV_FILE` unsets it before each. With the sandbox off a command can still read the credentials file |

## With `sandbox: true`

| What | How |
| --- | --- |
| Reads | Every login below is hidden from commands and tools too |
| Writes of commands | Only the worktree, `allowWrite`, `commandHome` and the temporary directory of the Attempt. `/tmp/claude-<uid>`, which all Claude Code sessions share, is [denied](sockets-and-temporary-directories.md#temporary-directories) |
| Network | None but `allowedDomains`, through the CLI's proxy. A command has a loopback of its own; the machine's is out of reach |
| Unix sockets | Refused, and the directories of the machine's sockets are hidden: [Sockets](sockets-and-temporary-directories.md) |
| Programs that the repository's `.claude/settings.json` names | [Taken back, or refused](settings-of-the-repository.md) |

## The logins that are hidden

With the sandbox on, both rows hide one list, on Linux and macOS; `antigravity` always does:

- the login directory of every Account that a row lists;
- the operator's `~/.claude/.credentials.json`, `~/.codex/auth.json` and `~/.gemini/antigravity-cli/antigravity-oauth-token`;
- `~/.ssh` and `~/.config/gh`.

**Any other login goes in [`denyRead`](hide-paths.md)**, also that of the GitHub command line where `GH_CONFIG_DIR` or `XDG_CONFIG_HOME` puts it elsewhere.

- **Keep every login out of the paths that commands may write** (`allowWrite`, `commandHome`). A command could rename a directory around it, and the next command would read it under the new name. No row checks this.
- Keep `*?[]{}\` out of the path of a login: the CLI reads them as a pattern, and no row checks this either.
- A login that is hidden as a single file is the file that was there when the command started. What a program puts in its place later is not covered.
- A login directory joins the list when its row is accepted. One that only a refused config names, outside the Host home, is not hidden. A refused config leaves no directory that it made.

## The git directory of the repository

On Linux with the sandbox on, both rows mount it read-only as a whole: `refs`, `HEAD`, `config`, `hooks`, the worktrees of other Attempts, and parts that are not there yet. It holds for the CLI itself too.

- **Open to commands of Claude Code** are `objects`, `lfs` and the worktree's own directory without its `commondir` and `gitdir`. So `git add` and `git commit` work; a branch, a tag, a stash or another worktree cannot be made. Codex opens no part to its commands.
- `lfs` is made before the CLI starts, for a repository whose configuration, or the operator's, names that filter. Another filter that writes in the git directory fails, and so does an `lfs.storage` elsewhere that commands may not write.
- **It needs git 2.31 or later.** With an older one the Attempt fails and names the reason.
- **Known limit**: the directories above are not guarded. Keep the repository out of every directory that commands may write: a path of `allowWrite`, the `commandHome` and `/tmp`.
- **Known limit**: a cherry-pick or rebase that was resolved and committed can still show as in progress in `git status`. The commit is made, and the capture takes it.

## What stays reachable with the sandbox on

- **Reading most of the disk**: other projects, worktrees of other Attempts, `~/.claude`, and without `allowLocalSockets` the shared directory of the Claude Code sessions. Put secrets in `denyRead`.
- Writing `/var/tmp` and the command home.
- [Some sockets](sockets-and-temporary-directories.md#what-the-hiding-misses).
- The CLI itself and its Read and Edit tools are not in the sandbox. The rules for tools match text, and the CLI's documentation says its sandbox is no hard security boundary.

## Known limits

- **Without an Account the Worker uses the operator's own Claude Code login.** Its Read and Edit tools are refused the login file.
- The mark of an Attempt is no containment, and [some processes are not found by it](../../work/docs/how-a-work-moves.md#what-runs-at-once).
- With the sandbox off, a file in `node_modules` can be a hard link into pnpm's store. An edit in place changes it in every checkout linked to that store, also in one that a Check reads, until pnpm installs the package anew. An install that finds a checkout up to date does not mend it.
- Only the change of a Worker is pinned in the repository, not the base commit of the Work. When no branch holds that commit, because its branch was rewritten or a repair or review fetched it, git may remove it. No test covers it.
- A Codex Worker is offered a web tool and image generation; a Claude Code Worker has neither.
- No Worker of these two rows is offered a skill of a plugin from the operator's setup.
