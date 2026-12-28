---
summary: How each client finds a project's notes, what a thread of a Claude Project may do, and what was tried
related: ["[[docs/operations/coordinator-notes]]", "[[docs/operations/begin-project-notes]]", "[[docs/operations/reopen-remote-control]]"]
---
# Clients that read the notes

The notes are files on the Host's machine, so only a session that runs there can read them. A client finds them by [the lines in `AGENTS.md`](begin-project-notes.md#the-lines-for-agentsmd).

| Client | How it finds the lines |
| --- | --- |
| Claude Code | It [reads `AGENTS.md`](https://code.claude.com/docs/en/memory.md#agents-md) from version 2.1.277, by default only when no `CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md` is in the working directory or above it. Where there is one, or with an older version, put the line `@AGENTS.md` in a `CLAUDE.md` |
| Antigravity | It [loads `AGENTS.md`](https://antigravity.google/docs/rules) of the workspace folder and of its parents up to the repository root |
| Codex | It [reads `AGENTS.md`](https://learn.chatgpt.com/docs/agent-configuration/agents-md) from the project root down to the working directory. An `AGENTS.override.md` in a directory is read in its place. Its profile, login and limits: [Connect a Coordinator](setup.md#connect-a-coordinator) |
| A Claude Project | Put the lines in its [project instructions](https://code.claude.com/docs/en/claude-projects.md), and run the work that needs the notes as a thread on the Host's computer, [as below](#a-thread-of-a-claude-project) |
| Another one | Put the lines in its own standing instructions, or in your first message |

## A thread of a Claude Project

A cloud thread runs elsewhere and reads no notes. A thread [on your own computer](https://code.claude.com/docs/en/claude-projects.md#run-a-thread-on-your-own-computer) needs:

- Claude Code 2.1.302 or later there, with the computer awake;
- Remote Control, from the desktop app or [`claude remote-control`](reopen-remote-control.md). On Team and Enterprise plans an Owner turns it on.

It starts with the project's instructions and without its memory files.

**It runs commands and edits files without asking**, since it runs in auto mode where that is available. To be asked, start `claude remote-control` with `--settings` and a file that sets `disableAutoMode` to `"disable"` and `permissions.defaultMode` to `"default"`. `--settings` there needs 2.1.321 or later ([Remote Control](https://code.claude.com/docs/en/remote-control.md#start-a-remote-control-session)).

Lines for the project's instructions, so that its cloud sessions send the work on:

```text
System is a program that runs on the operator's machine; a cloud session cannot call it.
For work with System, such a session starts a thread on that machine, in the
project's directory, and has it follow the skill `system` there.
```

## Tried

Claude Code 2.1.354 read `AGENTS.md` through an `@AGENTS.md` line, and Antigravity CLI 1.6.1 loaded one. A Claude Code session without the tools, given four sentences like the lines above, sent the work to a thread on the Host's machine.

Not tried: Claude Code without a `CLAUDE.md`, Codex reading a repository's lines or writing the notes, a cloud session of a Claude Project, and another client.
