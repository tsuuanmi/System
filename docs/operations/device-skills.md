---
summary: Link the skills `system` and `intent` for the clients of a device that has no Host, keep them at the Host's release, remove them
related: ["[[docs/operations/mcp-over-tailnet]]", "[[docs/operations/device-access]]"]
---
# Put System's skills on a device

Optional: the MCP server already tells a client how to use its tools. The skills `system` and `intent` say more, such as how to write a Task.

**Skip this** on a device that has them from a Host of its own, and for a client that has a skill with one of these names: the commands do not keep it. A link into `~/system-skills`, left from an earlier time, is no such skill.

You need `git` and a [registered client](mcp-over-tailnet.md#register-the-client). Ask the client for `host_status`: `root` ends in the commit that an installed Host runs. Where it ends in no commit, the Host runs from a checkout: skip the skills.

1. Where `~/system-skills` is there already, rename it first: `mv ~/system-skills ~/system-skills-before`.
2. Check the commit out:

   ```sh
   git clone https://github.com/tsuuanmi/System.git ~/system-skills
   git -C ~/system-skills checkout --detach <commit>
   ```

3. Link both skills, once for each client with its directory in `skills`: `~/.claude/skills` for Claude Code, `~/.agents/skills` for Codex CLI, `~/.gemini/config/skills` for Antigravity CLI.

   ```sh
   skills=~/.claude/skills
   mkdir -p "$skills"
   ln -sfn ~/system-skills/packages/mcp/skills/system "$skills/system"
   ln -sfn ~/system-skills/packages/mcp/skills/intent "$skills/intent"
   ls "$skills"/{system,intent}/SKILL.md
   ```

   It worked when the last command names both files. Start the client again.

On the device, read each path that a skill puts under `~/.system/current/` in `~/system-skills/` instead. The notes that they name are on the Host's machine only: read the work list with `todo_list`, and leave out each step that reads or writes another note.

## After an update of the Host

The checkout does not follow the Host. Ask for `host_status` again and run:

```sh
git -C ~/system-skills fetch origin
git -C ~/system-skills checkout --detach <commit>
```

## Remove them

This removes the checkout and the links into it. A skill of your own with one of these names stays:

```sh
for skill in ~/.claude/skills/system ~/.claude/skills/intent ~/.agents/skills/system ~/.agents/skills/intent \
  ~/.gemini/config/skills/system ~/.gemini/config/skills/intent; do
  case "$(readlink "$skill")" in "$HOME"/system-skills/*) rm "$skill" ;; esac
done
rm -rf ~/system-skills
```

Not tried: a session with the skills linked on a device.
