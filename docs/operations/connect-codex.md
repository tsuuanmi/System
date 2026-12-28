---
summary: How to make Codex CLI a Coordinator's client that cannot read the logins, and what it then cannot do
related: ["[[docs/operations/connect-a-coordinator]]", "[[docs/operations/add-an-account]]", "[[packages/mcp/README]]"]
---
# Connect Codex as a Coordinator

You need an [installed Host](install.md). It links [the skills](connect-a-coordinator.md#the-skills) in `~/.agents/skills`, where Codex finds them. With a Host home other than `~/.system`, put the real one in its place in everything below.

Verified as a Coordinator with Codex CLI 0.171.0 and 0.179.0 on 2026-12-22, except what is named as not tried.

## Steps

1. **Register the server:**

   ```sh
   codex mcp add system -- ~/.local/bin/system mcp
   ```

2. **Close what a command may reach.** In `~/.codex/config.toml`, select a [permission profile](https://learn.chatgpt.com/docs/permissions). `:read-only` alone forbids every write and still lets a command read the login files, so this one opens the notes and denies the logins. Apps and plugins are off because connected apps, such as a GitHub app, act outside the sandbox. The first line goes above every table, without a `sandbox_mode` beside it ([keys](https://learn.chatgpt.com/docs/config-file/config-reference)):

   ```toml
   default_permissions = "coordinator"

   [permissions.coordinator]
   extends = ":read-only"

   [permissions.coordinator.filesystem]
   "~/.system/projects" = "write"
   "~/.system/.credentials.yaml" = "deny"
   "~/.system/accounts" = "deny"
   "~/.ssh" = "deny"
   "~/.claude" = "deny"
   "~/.gemini" = "deny"
   "~/.config/gh" = "deny"

   [features]
   apps = false
   plugins = false
   ```

3. **Have the tools that write ask first** ([MCP](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)). In the table `[mcp_servers.system]` that step 1 wrote, add `default_tools_approval_mode = "writes"`.

4. **Have commands ask.** Mark each directory you coordinate in as untrusted, and set no `approval_policy`, which would override it:

   ```toml
   [projects."/path/to/project"]
   trust_level = "untrusted"
   ```

   Commands then ask unless an execution-policy rule allows them, and the project's own `.codex/` configuration is not loaded ([approvals](https://learn.chatgpt.com/docs/agent-approvals-security)). A session asking before a command has not been tried.

It worked when Codex lists the tools of `system` and `status` answers.

## What the profile opens and closes

- **The `write` line** covers the notes of every Project: also each `memory.md`, which reaches Workers, and the Task files of [Schedules](execution-and-portability.md#schedule-as-a-coordinator). For a session that keeps one Project's notes, name `~/.system/projects/<name>` instead. Not tried in a session: this line.
- **Only the listed paths are denied.** Any other login file on the machine needs a line of its own.
- **A change to the repository**, `AGENTS.md` included, goes through a Work or another client.
- **In `codex exec`**, which is not interactive, a tool that needs approval, such as `work_submit`, is refused.
- **`gh` is blocked** by the read-only sandbox, so the session cannot inspect or merge a GitHub pull request.

## Which login it uses

**One of its own** keeps the Coordinator apart from the Workers, which have [another `CODEX_HOME`](add-an-account.md#a-codex-account). Its `~/.codex/auth.json` is a file that a command can read unless the filesystem table also has `"~/.codex/auth.json" = "deny"`. Not tried: that line in an interactive session, and whether Codex stays logged in with it.

### Share the login of an Account

Link the `auth.json` of a [Codex Account](add-an-account.md#a-codex-account), never copy it, where `~/.codex` holds none:

```sh
ln -s ~/.system/accounts/codex/1/auth.json ~/.codex/auth.json
```

- The Coordinator and the Workers of that Account share its quota, and logging out in one signs out the other.
- Codex stays logged in while its commands cannot read the target, which the deny on `~/.system/accounts` covers.
- **Deny the target, never `~/.codex` or the link**, so leave out the line above. A deny on `~/.codex` stops Codex from starting its sandbox, and one on the link makes the sandbox fail.

## Without the links to the skills

Name `system` in `~/.codex/AGENTS.md`, which Codex reads from its own home ([AGENTS.md](https://learn.chatgpt.com/docs/agent-configuration/agents-md)) and no update writes. Tell the Coordinator to read `~/.system/current/packages/mcp/skills/system/SKILL.md` before it gives work to System; that skill leads to `intent`.
