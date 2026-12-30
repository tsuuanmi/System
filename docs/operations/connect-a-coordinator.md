---
summary: How to give a client the tools and skills of System
related: ["[[docs/operations/connect-codex]]", "[[packages/mcp/README]]"]
---
# Connect a Coordinator

A Coordinator is a session of a client on the Host's machine. Each client needs the MCP server of an [installed Host](install.md), [the skills](#the-skills) and a setting that makes it ask before a command. It worked when the client lists the tools of `system` and `status` answers. Then [begin the notes](begin-project-notes.md) in each project.

See also [Codex](connect-codex.md) and [other devices](mcp-over-tailnet.md).

## The skills

Each update of `~/.system` [links them where the clients look](../../packages/host/docs/update.md#links-to-the-skills), and leaves what is yours there. Where a repository has a skill of its own with one of these names, the client decides which of the two a session follows.

- **You installed a client later:** `system update --to "$(basename "$(readlink ~/.system/current)")"` makes its links, without a move to another release.
- **The Host home is another:** make each link: `mkdir -p ~/.agents/skills && ln -s <Host home>/current/packages/mcp/skills/system ~/.agents/skills/system`.

## Claude Code

```sh
claude mcp add --scope user system -- ~/.local/bin/system mcp
```

To be asked before a command, put this in `~/.claude/settings.json` ([permission modes](https://code.claude.com/docs/en/permission-modes)):

```json
{ "permissions": { "defaultMode": "default" } }
```

## Antigravity CLI

[Sign in](#sign-in-to-the-antigravity-cli), then register the server:

```sh
agy mcp add system ~/.local/bin/system mcp
```

**Without settings the CLI can run commands outside its sandbox without asking.** With these in `~/.gemini/antigravity-cli/settings.json` it asks, but for the two reading tools ([settings](https://antigravity.google/docs/cli/settings/)):

```json
{
  "agentMode": "",
  "toolPermission": "request-review",
  "enableTerminalSandbox": true,
  "permissions": { "allow": ["mcp(system/work_show)", "mcp(system/work_list)"] }
}
```

### Sign in to the Antigravity CLI

The operator runs `agy login`, or over SSH `agy login --no-browser`. `agy login --status` exits 0 when signed in.

The login is in the system's keyring or, without a desktop, in `~/.gemini/antigravity-cli/antigravity-oauth-token`: a secret like the others.
