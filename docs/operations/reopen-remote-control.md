---
summary: Reopen the `claude remote-control` server of each project on a Linux machine, so that it runs the installed Claude Code
covers: [scripts/reopen-remote-control.sh]
related: ["[[docs/operations/begin-project-notes]]"]
---
# Reopen Remote Control

For a Claude Code update or a sleeping thread.

## Three rules

- **`~/.local/bin/claude` stays the installer's link**, never a wrapper script.
- **Never start a server with `--no-create-session-in-dir`**: by the vendor's documentation, it then archives its sessions when it stops.
- **Sessions return only within about four hours of a stop**, by [documentation](https://code.claude.com/docs/en/remote-control).

## Once, on each machine

With Linux, `tmux`, `pgrep` and System's checkout, list absolute project paths in the Host home's `remote-control.txt`, one a line, yours last.

## Before

Save threads' work: **a stop interrupts what runs, and the new server lacks the old one's options and environment.** So one started [to ask first](begin-project-notes.md#a-thread-of-a-claude-project) would stop asking: keep it off the list.

The script finds only `claude remote-control …` working in the directory itself. End other servers by hand, lest a second start.

## Run

Not from these servers' sessions:

```sh
bash <checkout>/scripts/reopen-remote-control.sh
```

Directory arguments replace the list. It stops each server found and starts plain `claude remote-control` in tmux session `claude-rc`. `reopened` only means it runs: check its window for questions.

At an `ERROR` it goes no further: end extra, stuck or `--no-create-session-in-dir` servers by hand (ending the last kind archives its sessions); start missing ones. After a cut-off run, rerun; all restart. Tested only with stand-ins.

## Another version

```sh
ln -sfn ~/.local/share/claude/versions/<version> ~/.local/bin/claude
```

Then run it.
