---
summary: Reopen the `claude remote-control` server of each project on a Linux machine, so that it runs the installed Claude Code
covers: [scripts/reopen-remote-control.sh]
related: ["[[docs/operations/begin-project-notes]]"]
---
# Reopen Remote Control

For a Claude Code update, or a thread that does not wake.

## Three rules

- **`~/.local/bin/claude` stays the installer's link**, never a wrapper script.
- **Never start a server with `--no-create-session-in-dir`**: by the vendor's documentation, it then archives its sessions when it stops.
- **Sessions come back only within about four hours of a stop**, by [documentation](https://code.claude.com/docs/en/remote-control).

## Once, on each machine

With Linux, `tmux`, `pgrep` and System's checkout, write `remote-control.txt` in the Host home: one absolute project path on a line, the one you work through last.

## Before

Have threads save their work: **a stop interrupts what runs, and the new server lacks the old one's options and environment.** So a server started [to ask before acting](begin-project-notes.md#a-thread-of-a-claude-project) would no longer ask: keep it off the list.

## Run

Not from these servers' sessions:

```sh
bash <checkout>/scripts/reopen-remote-control.sh
```

Directory arguments replace the list. Each server is stopped and plain `claude remote-control` started in tmux session `claude-rc`. `reopened` only means it runs: check its window for questions.

At an `ERROR` it goes no further: end extra, stuck or `--no-create-session-in-dir` servers by hand, and start missing ones within four hours. After a cut-off run, run again; all restart. Only tested against stand-ins.

## Another version

```sh
ln -sfn ~/.local/share/claude/versions/<version> ~/.local/bin/claude
```

Then run it.
