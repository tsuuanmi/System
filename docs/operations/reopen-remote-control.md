---
summary: Restart each project's `claude remote-control` server by hand
related: ["[[docs/operations/begin-project-notes]]"]
---
# Reopen Remote Control

On Linux, after updating Claude Code, or when a suspended thread won't wake.

- **A stop interrupts what runs there:** save first, and work from a terminal outside Remote Control.
- **`~/.local/bin/claude` stays a link.** Other version: `ln -sfn ~/.local/share/claude/versions/<version> ~/.local/bin/claude`
- **Never use `--no-create-session-in-dir`:** ending such a server archives its sessions ([vendor](https://code.claude.com/docs/en/remote-control), untried).
- **Sessions return only within [about four hours](https://code.claude.com/docs/en/remote-control).**

One project at a time, the one you work through last:

1. Find its server:
   ```sh
   pgrep -u "$USER" -af 'claude remote-control'
   readlink /proc/<pid>/cwd
   ```
   After the PID it reads `claude remote-control` or `…/claude remote-control`, and it runs in the project's directory. Leave other lines. None: go to 4.
2. Note its options, then end each such server: `kill -INT <pid>`
3. Repeat step 1 until none is there.
4. Start it, repeating the options after `remote-control`. Without its `--settings` it may [run commands unasked](begin-project-notes.md#a-thread-of-a-claude-project). Double each `#` in the directory.
   ```sh
   tmux new-window -t claude-rc: -c '<directory>' '~/.local/bin/claude remote-control; exec bash'
   ```
   No `claude-rc` session: `tmux new-session -d -s claude-rc …`
5. `tmux attach -t claude-rc`: go on only once it reports ready, with no shell prompt after. Else read what it printed there, and start it again. Then look that its threads are back.
