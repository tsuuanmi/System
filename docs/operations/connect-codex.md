---
summary: How to make Codex CLI a Coordinator's client that cannot read the logins
---
# Connect Codex as a Coordinator

Put another Host home in place of `~/.system` in everything below.

## Steps

1. **Register the server:** `codex mcp add system -- ~/.local/bin/system mcp`

2. **Close what a command may reach**, by a [permission profile](https://learn.chatgpt.com/docs/permissions) in `~/.codex/config.toml`. `:read-only` alone lets a command read the logins, and connected apps act outside the sandbox. The first line goes above every table, without a `sandbox_mode` beside it:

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

   **Only the listed paths are denied:** any other login file needs a line of its own. The `write` line reaches each `memory.md`, which Workers get; name `~/.system/projects/<name>` for one Project.

3. **Have the tools that write ask.** In the table `[mcp_servers.system]`, add `default_tools_approval_mode = "writes"`.

4. **Have commands ask.** Mark each directory you coordinate in as untrusted, and set no `approval_policy`, which would override it:

   ```toml
   [projects."/path/to/project"]
   trust_level = "untrusted"
   ```

   An execution-policy rule still allows its commands. A session asking before a command has not been tried.

It worked when Codex lists the tools of `system` and `status` answers. It cannot change the repository, use `gh` or, in `codex exec`, call a tool that asks.

## Which login it uses

One of its own, apart from the [Workers'](add-an-account.md#a-codex-account). A command can read its `~/.codex/auth.json` unless you deny that file too, which was not tried.

### Share the login of an Account

Link its `auth.json`, never copy it, where `~/.codex` holds none:

```sh
ln -s ~/.system/accounts/codex/1/auth.json ~/.codex/auth.json
```

Both share its quota, and a logout in one signs out the other. **Deny the target**, as the profile does, **never `~/.codex` or the link**: with those the sandbox fails.
