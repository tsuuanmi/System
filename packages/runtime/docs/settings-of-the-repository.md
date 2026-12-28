---
summary: Which Claude Code settings, skills, plugins and instruction files of a repository count in an Attempt, and which are refused
related: ["[[packages/runtime/docs/confinement]]", "[[packages/runtime/docs/tried-with-the-real-clis]]"]
---
# Settings of the repository

Part of [runtime](../README.md). Code: `withoutPrograms`, `refusePlugins` and `instructionsAbove` in `src/claude-code.ts`. The CLI loads the repository's `.claude/settings.json`: without it a Worker has neither the repository's skills nor its `CLAUDE.md`. The CLI would run what that file names itself, outside its sandbox.

**With the sandbox off nothing is taken back or refused**: a command has the operator's access anyway.

## Taken back with the sandbox on

- **No hook of the repository runs** (`disableAllHooks: true`).
- `apiKeyHelper` is empty.
- Each variable that its `env` names gets the value it has without that file, or an empty one.

A settings file that is not JSON, has an `env` that is no object, is over 1 MiB or is no regular file fails the Attempt before the CLI starts.

Tried with the real CLI: these, and that the settings and arguments of the row keep the helpers for AWS, Google Cloud and a proxy, and the MCP servers of `.mcp.json`, of agents and of plugins, from running. A key that is not named here was not tried. The version and the day of the second trial were not recorded.

## A plugin is refused with the sandbox on

**An Attempt on a repository that brings or enables a Claude Code plugin fails before the CLI starts.** The reason says what was found and where. No setting turns this off. Refused are, as the worktree is when the turn starts:

- anything at `.claude-plugin/plugin.json` in a directory directly in `.claude/skills`;
- in `.claude/settings.json`, an `enabledPlugins` with a value other than `false`, an `extraKnownMarketplaces` that is not empty, and either key with a value that is no object or list;
- an entry of `.claude/skills` that is listed and not found under its name, as one that is not valid UTF-8;
- a place on the way to a plugin file that cannot be read, is no regular file or directory, or is a link. Only `.claude` and the entries of `.claude/skills` may be links; one that leads to nothing is refused.

Any other skill reaches the Worker.

## Instruction files above the worktree

The CLI also looks in the directories above the one it starts in. With the sandbox on or off, and in a quota reading, these are left out (`claudeMdExcludes`) in each directory up to `/`: `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md`, `.claude/CLAUDE.md` and everything in `.claude/rules`. They are named by the real path, by the path through `root` as written, and by the place a link leads to. No file inside the worktree is meant.

**A `root` inside the `.claude/rules` of a directory above is refused**, because the CLI would read the worktree's Markdown files as rules. Set `root` elsewhere. A quota reading then gives nothing and says it on the stderr of the Host.

Tried by hand with 2.1.358: a `?` in place of `[` and `]` in a path leaves the files out, and a link inside a `.claude/rules` above is not read at all. The settings do not name where such a link leads. Not tried: the `?` in place of any other character, and the settings of a quota reading.
