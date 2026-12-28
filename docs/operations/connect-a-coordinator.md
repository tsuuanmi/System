---
summary: How to give Claude Code or Antigravity the tools and skills of System, and have it ask before a command
related: ["[[docs/operations/connect-codex]]", "[[docs/operations/mcp-over-tailnet]]", "[[docs/operations/coordinator-notes]]", "[[packages/mcp/README]]"]
---
# Connect a Coordinator

A Coordinator is a session of a client on the Host's machine. It needs the MCP server, the skills `system` and `intent` ([what they hold](../../packages/mcp/README.md#what-is-here)) and a setting that makes the client ask before it runs a command. You need an [installed Host](install.md). Do this once for each client, then [begin the notes](coordinator-notes.md#begin-in-a-project) in each project.

| Client | Where |
| --- | --- |
| Claude Code | [Below](#claude-code) |
| Antigravity CLI | [Below](#antigravity-cli) |
| Codex CLI | [Connect Codex](connect-codex.md) |
| Any, on another device | [A token at an HTTPS address of your tailnet](mcp-over-tailnet.md), or [an SSH key](connect-with-an-ssh-key.md) without Tailscale |

It worked when the client lists the tools of the server `system` and `status` answers.

## Claude Code

```sh
claude mcp add --scope user system -- ~/.local/bin/system mcp
```

To be asked before a command, start in Manual mode, with this in `~/.claude/settings.json` ([permission modes](https://code.claude.com/docs/en/permission-modes)):

```json
{ "permissions": { "defaultMode": "default" } }
```

## Antigravity CLI

[Sign in](#sign-in-to-the-antigravity-cli), then register the server, which writes `~/.gemini/config/mcp_config.json`:

```sh
agy mcp add system ~/.local/bin/system mcp
```

**Without settings the CLI can start in the mode `auto`, which can run commands outside its sandbox without asking.** With these in `~/.gemini/antigravity-cli/settings.json` a command asks first, and each allow rule lets one reading tool run without asking ([settings](https://antigravity.google/docs/cli/settings/)):

```json
{
  "agentMode": "",
  "toolPermission": "request-review",
  "enableTerminalSandbox": true,
  "permissions": { "allow": ["mcp(system/work_show)", "mcp(system/work_list)"] }
}
```

In print mode, where nobody can answer, a command or tool that asks is refused.

### Sign in to the Antigravity CLI

As a Coordinator's client, which can also read pull requests, the CLI has no Account number. The operator signs in. By its [install page](https://antigravity.google/docs/install/?tab=cli), read 2026-12-23:

| Command | What it does |
| --- | --- |
| `agy login` | Signs in through a browser. |
| `agy login --no-browser` | For SSH or a machine without a browser: prints an address to open on another computer, then takes the authorization code. |
| `agy login --status` | Exits 0 when signed in, 1 otherwise. |
| `agy logout` | Signs out. |

`agy login --help` of 1.6.3 lists `--no-browser` and `--status`; no sign-in was run for this text. No documented way to keep two Google logins at once was found.

The login is kept in the operating system's keyring. For a machine without one, the [troubleshooting page](https://antigravity.google/docs/cli/troubleshooting/) speaks of a D-Bus session and a keyring daemon. On a Host's machine without a desktop, version 1.6.3 has a login file, `~/.gemini/antigravity-cli/antigravity-oauth-token`: a secret like the others.

## The skills

They need no step of yours. With the Host home `~/.system`, the install and each update, also one to an earlier release, link them where the clients look ([Antigravity's](https://antigravity.google/docs/skills/)):

| Link | For |
| --- | --- |
| `~/.agents/skills/<name>` | Codex and Antigravity |
| `~/.claude/skills/<name>` | Claude Code, when `~/.claude` is there |
| `~/.gemini/config/skills/<name>` | Antigravity, when `~/.gemini/config` is there |
| `~/.agents/AGENTS.md` | The [common instructions](../../.agents/shared/AGENTS.md) that Workers get too |

The names are `system`, `intent` and each other skill of `packages/mcp/skills`, and `test` and `verify`, which [Workers of other repositories get](../../packages/work/README.md#what-system-gives-every-worker). The links lead through `current`, so what they open follows each update.

| When | Then |
| --- | --- |
| You install a client later, or updated from a release that made no links | `system update --to "$(basename "$(readlink ~/.system/current)")"` makes them, without a move to another release |
| Something of yours stands at such a path | It stays as it is, and the update names it. To have the link, move it away and update again |
| A link opens nothing | An update removes it, only when it leads into `~/.system/current` ([host](../../packages/host/README.md#the-install)) |
| The Host home is another | Nothing is linked. Make each link: `mkdir -p ~/.agents/skills && ln -s <Host home>/current/packages/mcp/skills/system ~/.agents/skills/system` |

Your sessions are offered `test` and `verify` in every repository. Where a repository has its own, as this one has, the client decides which one a session follows, and that can be the linked one ([Claude Code's order](https://code.claude.com/docs/en/skills)): not tried. A Worker gets the repository's own.

A Claude Code Worker is offered no personal skill, and the Host [turns off each one](../../packages/runtime/README.md#personal-skills-and-codex) for a Codex Worker. An Antigravity Worker [may be offered them](../../packages/runtime/README.md#the-antigravity-row): not tried.
