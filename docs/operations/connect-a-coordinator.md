---
summary: How to give a client the tools, skills and common instructions of System
---
# Connect a Coordinator

Each client needs the MCP server of an [installed Host](install.md), [the skills](#the-skills), [the common instructions](#the-common-instructions) and a setting that makes it ask before a command. It worked when the client lists the tools of `system` and `status` answers. Then [begin the notes](begin-project-notes.md) in each project.

## The skills

On the Host's machine each update of `~/.system` links them where the clients look, and leaves what is yours there.

- **You installed a client later:** `system update --to "$(basename "$(readlink ~/.system/current)")"` makes its links, without a move to another release.
- **The Host home is another:** make each link: `mkdir -p ~/.agents/skills && ln -s <Host home>/current/packages/mcp/skills/system ~/.agents/skills/system`.

### On a device without a Host

**There is nothing to copy or to link.** The MCP server gives the skills `system`, `intent`, `test` and `verify`, and the pages that they name, as the release of the Host has them: [how a client gets them](../../packages/mcp/docs/connect-a-client.md#the-skills). To try it, ask the client to read the skill `system` with `skill_read`.

**A device with a clone in `~/system-skills`** keeps its old texts until you remove it:

1. `find ~/.claude ~/.codex ~/.agents ~/.gemini -type l -lname '*system-skills*' 2>/dev/null` prints the links that lead into it. `rm` each.
2. Look for what only the clone has. Keep elsewhere what these print, then delete the directory:
   - `git -C ~/system-skills status --short`: changes without a commit.
   - `git -C ~/system-skills log --oneline --all --reflog HEAD --not --remotes`: commits that were never pushed, also those on no branch.
   - `git -C ~/system-skills stash list`: stashes.
3. Start the client again, and [tell it of the common instructions](#the-common-instructions).

## The common instructions

[One text](../../.agents/shared/AGENTS.md) holds in every project. System gives it to each Worker, and each update of `~/.system` links it for the clients whose directory is there:

| Client | Directory | Link |
| --- | --- | --- |
| Claude Code | `~/.claude` | `~/.claude/rules/AGENTS.md` |
| Codex CLI | `~/.codex` | `~/.codex/AGENTS.md` |
| Antigravity CLI | `~/.gemini/config` | `~/.gemini/config/AGENTS.md` |

It also makes `~/.agents/AGENTS.md`, which none of these three reads. **A file of yours at one of these paths stays**, and the update names it: that client then reads yours alone. For a client you installed later, run the [command for the skills](#the-skills).

**On a device without a Host**, a file of one line in place of the link has the client read the text of the Host's release, so it never grows old. `file` is the link of the table. The command refuses when something is there already; then add the line to your file yourself:

```sh
file=~/.claude/rules/AGENTS.md
mkdir -p "$(dirname "$file")"
(set -C; echo 'Before other work, read the page .agents/shared/AGENTS.md with the tool skill_read of the MCP server system, and follow it.' > "$file")
```

**For another Host home** make the link: `ln -s <Host home>/current/.agents/shared/AGENTS.md "$file"`. Claude Code does not load a link that leads outside your home directory.

To take either back, `rm "$file"`, or only the line in a file of yours.

## Claude Code

```sh
claude mcp add --scope user system -- ~/.local/bin/system mcp
```

To be asked before a command, put this in `~/.claude/settings.json` ([permission modes](https://code.claude.com/docs/en/permission-modes)):

```json
{ "permissions": { "defaultMode": "default" } }
```

### Your own login

`claude remote-control` uses it. **It has two end dates, and using it extends neither**: sign in again before the earlier one, with `claude auth login`. `claude auth status` prints `loginExpiresAt`, and your email: keep the output out of anything public. A token of `claude setup-token` cannot serve Remote Control. A Worker on this login that is marked `signed-out` stays so until its rest ends or the Host restarts.

## An unattended session

It stops where it would ask, so allow only the tools it needs. For `work_list`: `claude -p … --allowedTools mcp__system__work_list`, `codex exec -c 'mcp_servers.system.tools.work_list.approval_mode="approve"' …` or `agy -p … --settings '{"permissions":{"allow":["mcp(system/work_list)"]}}'`.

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
