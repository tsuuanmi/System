---
summary: Which Claude Code settings, skills, plugins and instruction files of a repository count in an Attempt, and which are refused
related: ["[[packages/runtime/docs/confinement]]"]
---
# Settings of the repository

Part of [runtime](../README.md). Code: `withoutPrograms`, `refusePlugins` and `instructionsAbove` in `src/claude-code.ts`. Claude Code loads the repository's `.claude/settings.json`, and with it the skills and `CLAUDE.md`. It would run what that file names itself, outside its sandbox.

**With the sandbox off nothing is taken back or refused**: a command has the operator's access anyway.

## Taken back with the sandbox on

- No hook of the repository runs, and `apiKeyHelper` is empty.
- Each variable that its `env` names gets the value it has without that file, or an empty one.
- The helpers for cloud logins and a proxy, and the MCP servers of the repository, do not run either. **Another key that names a program may not be covered**: look when the CLI adds one.

A settings file that cannot be read as such fails the Attempt before the CLI starts.

## A plugin is refused with the sandbox on

**An Attempt on a repository that brings or enables a Claude Code plugin fails before the CLI starts.** The reason says what was found and where. No setting turns this off. Refused are:

- a `.claude-plugin/plugin.json` in a directory of `.claude/skills`;
- in `.claude/settings.json`, an `enabledPlugins` with a value other than `false`, and an `extraKnownMarketplaces` that is not empty;
- a place on the way to a plugin file that cannot be read or is a link. Only `.claude` and the entries of `.claude/skills` may be links.

## Instruction files above the worktree

With the sandbox on or off, `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md`, `.claude/CLAUDE.md` and `.claude/rules` of the directories above the worktree are left out.

**A `root` inside the `.claude/rules` of a directory above is refused**, because the CLI would read the worktree's Markdown files as rules.
