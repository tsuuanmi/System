---
summary: What a Worker can reach with the sandbox off and on, how to hide a path, and what is not hidden
covers: [packages/runtime/src/index.ts, packages/runtime/src/claude-code.ts, packages/runtime/src/codex.ts]
---
# Confinement

<<<<<<< HEAD
Part of [runtime](../README.md). The CLI's own sandbox for commands is **off by default** ([the Development phase](../../../docs/architecture/development-phase.md#what-is-on-and-off)). `sandbox: true` on the row turns it on.

**With the sandbox off a command can read and write whatever the operator can**, the Host home and the login files included, and reach the network. Use only approved workspaces that hold nothing sensitive.

This page is about `claude-code` and `codex` on Linux. See also [Antigravity](antigravity.md#one-run) and [macOS](confinement-on-macos.md).
=======
**With the sandbox off, the default, a command can read and write whatever the operator can**, the Host home and the logins included. `sandbox: true` turns on the CLI's own sandbox for commands: [the steps, and what each can then reach](../../../docs/operations/turn-on-the-sandbox.md). On Linux; see [Antigravity](antigravity.md#what-a-run-can-reach) and [macOS](confinement-on-macos.md).
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8

## With the sandbox on or off

- A push over SSH, and for Claude Code `git push`, `git stash` and `gh`, are refused, but a Worker can get past that.
- The Read and Edit tools of Claude Code are refused the Host homes, `denyRead` and the logins. With the sandbox off a command is not.
- **Without an Account a Claude Code Worker uses the operator's own login.**
- The operator's hooks, plugins, skills and MCP servers stay out, but for a Codex skill more than six directories down or beyond the first 2000 directories.
- With the sandbox off, an edit in place in `node_modules` changes every checkout that shares the package store.

## The process namespace

A command sees and signals only the processes of its own Attempt. **It is no file or network containment**, and the mark `SYSTEM_ATTEMPT` contains no hostile process.

**Git's filter drivers, credential helpers and ssh commands run outside it**, as git's configuration names them. With the sandbox off a command can write that of the repository. A driver whose command is a path in the repository runs the file as the Worker left it: name one outside.

## The logins that are hidden

<<<<<<< HEAD
With the sandbox on:
=======
With the sandbox on: the login directory of every listed Account, `~/.claude/.credentials.json`, `~/.codex/auth.json`, `~/.gemini/antigravity-cli/antigravity-oauth-token`, `~/.ssh` and `~/.config/gh`. **Any other login goes in `denyRead`.** Not hidden:
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8

- one in `allowWrite` or `commandHome`: a command can rename a directory around it;
- one with `*?[]{}\` in its path, which the CLI reads as a pattern;
- what a program puts in the place of a login file later;
- a login directory outside the Host home that only a refused config names.

## Hide paths with `denyRead`

- **With the sandbox off it hides nothing from commands.**
- `claude-code` checks no entry: name the real path, without `*?[]{}`, outside what commands may write.
- An entry that holds the worktree fails the Attempt.
- The program of `codex` must not lie in a hidden path. One that `command` starts from elsewhere, as with npm, is not noticed, and no command starts.

### A `commandHome` in the Host home

It may lie there or in an entry of `denyRead`. Commands can write all of it: name a directory that nothing else uses and that holds no login. For `claude-code`, one that is itself an entry stays closed.

## What stays open with the sandbox on

- **Most of the disk can be read**: other projects, other Attempts, `~/.claude`.
- `/var/tmp` can be written.
- The CLI itself is not in its sandbox. Claude Code's vendor calls it no hard security boundary.
- Codex has a web tool.

## Sockets and temporary directories

A socket (Docker, ssh agent) acts for the operator. `allowLocalSockets: true`, which Codex needs, opens **all** sockets and hides `/tmp` and the directory of each held as the turn starts. **Not hidden** is one made later, one bound to a relative path or with a line break in its path: put its directory in `denyRead`, never the socket. Nor is one where commands may write: move it.

- A socket directly in the home, or above it, fails the Attempt. Stop git's fsmonitor daemon in the repository.
- With `allowNestedNamespaces`, no restriction holds against a malicious command.
- **For Claude Code `<root>/<9 characters>/claude-<uid>` has at most 44 bytes**, else the Attempt fails: `root` has 22 for a user ID of 4 digits.
- A shared `/tmp/claude-<uid>` that is a link into a writable path stays writable. An `allowWrite` that holds it opens it for reading.

## The git directory

It is read-only, but for `objects`, `lfs` and most of the worktree's own directory with Claude Code. Codex cannot commit.

- **Commands can read all of it, `config` too**: keep no token in a remote's URL or in `http.extraheader`.
- The directories above it are not guarded: keep the repository out of `/tmp` and what commands may write.
- Codex reads it at `system-git` also where a hidden path holds it. A relative path in it with enough `../` leads out to where commands may write; a socket made in it during the turn can be reached; with `allowWrite` over `root` a command can put a false git directory in its place.

## What the repository brings

With the sandbox on, its hooks, `apiKeyHelper`, `env`, login helpers and MCP servers for Claude Code are taken back, and **a repository with a plugin is refused**. Another key that names a program may not be covered. Off, nothing is. Codex ran no program of `.codex`: try again when it changes.

## This repository in the sandbox

In a checkout without `node_modules`, make the command home:

```sh
mkdir -p -m 700 ~/system-worker ~/system-worker/.config/pnpm
echo "storeDir: $HOME/system-worker/store" > ~/system-worker/.config/pnpm/config.yaml
HOME=$HOME/system-worker corepack pnpm install --frozen-lockfile
```

**All Attempts share it**, and what one leaves there runs in the next: never install in it again, [make it anew](../../../docs/operations/turn-on-the-sandbox.md#after-pnpm-lockyaml-changed).
