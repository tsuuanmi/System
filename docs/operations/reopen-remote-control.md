---
summary: Reopen the `claude remote-control` server of each project on a Linux machine, so that it runs the installed Claude Code
covers: [scripts/reopen-remote-control.sh]
related: ["[[docs/operations/begin-project-notes]]"]
---
# Reopen Remote Control

For use after an update of Claude Code, or when a thread of a Claude Project does not wake.

## Three rules

- **`~/.local/bin/claude` stays the link** the installer made, never a wrapper script.
- **Never start a server with `--no-create-session-in-dir`**: by the vendor's documentation, it then archives its sessions when it stops. The script does not check for it: end such a server by hand.
- **Sessions come back only within about four hours of a stop**, by [documentation](https://code.claude.com/docs/en/remote-control).

## Once, on each machine

With Linux, `tmux`, `pgrep` and a System checkout, write `remote-control.txt` in the Host home: one absolute path of a project on a line, the one you work through last.

## Before

Have each project's threads save their work: **a stop interrupts what runs.**

## Run

In your terminal, not these servers' sessions:

```sh
bash <checkout>/scripts/reopen-remote-control.sh
```

Directories given as arguments replace the list. For each, it stops the server, if one runs, and starts plain `claude remote-control` in the tmux session `claude-rc`. At an `ERROR` it goes no further: end by hand extra or stuck servers, and start a missing one within the four hours. The script has run only against stand-ins.

## Another version

```sh
ln -sfn ~/.local/share/claude/versions/<version> ~/.local/bin/claude
```

Then run the script. A new project's thread [runs commands without asking](begin-project-notes.md#a-thread-of-a-claude-project).
