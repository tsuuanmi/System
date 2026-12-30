---
summary: Restart each project's `claude remote-control` server by hand on the installed Claude Code
related: ["[[docs/operations/begin-project-notes]]"]
---
# Reopen Remote Control

On Linux, after a Claude Code update, or when a suspended thread does not wake.

- **A stop interrupts what runs there.** Have threads save their work first.
- **`~/.local/bin/claude` stays a link,** never a wrapper script. For another version: `ln -sfn ~/.local/share/claude/versions/<version> ~/.local/bin/claude`
- **Never use `--no-create-session-in-dir`:** by the vendor's [documentation](https://code.claude.com/docs/en/remote-control), not tried here, ending such a server archives its sessions.
- **Sessions come back only within [about four hours](https://code.claude.com/docs/en/remote-control).**

For each project, one after the other, the project you work through last:

1. Find its server. Skip `tmux` and `-c` lines:
   ```sh
   pgrep -u "$USER" -af 'claude remote-control'
   readlink /proc/<pid>/cwd   # its directory
   ```
2. End it:
   ```sh
   kill -INT <pid>
   ```
3. Run step 1 again: see that it is gone.
4. Start it. For the first, if no `claude-rc` session exists:
   ```sh
   tmux new-session -d -s claude-rc -c <directory> '~/.local/bin/claude remote-control; exec bash'
   ```
   Otherwise:
   ```sh
   tmux new-window -t claude-rc: -c <directory> '~/.local/bin/claude remote-control; exec bash'
   ```
