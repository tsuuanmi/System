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

### On a device without a Host

**The commands do not keep a skill of yours named `system` or `intent`.** Skip a client that has a skill of one of these names, and rename a `~/system-skills` that is there already. `<commit>` is the end of `root` in the client's `host_status`; without one, skip the skills. `skills` is `~/.claude/skills` for Claude Code, `~/.agents/skills` for Codex CLI, `~/.gemini/config/skills` for Antigravity CLI.

```sh
git clone https://github.com/tsuuanmi/System.git ~/system-skills
git -C ~/system-skills checkout --detach <commit>
skills=~/.claude/skills
mkdir -p "$skills"
ln -sfn ~/system-skills/packages/mcp/skills/{system,intent} "$skills/"
```

Start the client again. There, read a `~/.system/current/` path of the skills in `~/system-skills/`, and leave out each step on notes but the work list. After an update of the Host, run `git -C ~/system-skills fetch origin` and the `checkout` with its new commit.

To remove them, look with `ls -l "$skills"`, `rm` the links that lead into `~/system-skills`, then that directory.

## Claude Code

```sh
claude mcp add --scope user system -- ~/.local/bin/system mcp
```

To be asked before a command, put this in `~/.claude/settings.json` ([permission modes](https://code.claude.com/docs/en/permission-modes)):

```json
{ "permissions": { "defaultMode": "default" } }
```

### Your own login

Your sessions and `claude remote-control` use it, and stop when it ends. **It has two end dates, and using it extends neither**: sign in again before the earlier one, with `claude auth login`. `claude auth status` prints `loginExpiresAt`, and your email: keep the output out of anything public. A token of `claude setup-token` cannot serve Remote Control. A Worker on this login that is marked `signed-out` stays so until its rest ends or the Host restarts.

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
