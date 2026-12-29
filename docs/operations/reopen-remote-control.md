---
summary: Move the `claude remote-control` server of every project on a Linux machine to the installed Claude Code, and act on an ERROR of that run
covers: [scripts/reopen-remote-control.sh]
related: ["[[docs/operations/begin-project-notes]]"]
---
# Reopen Remote Control

`scripts/reopen-remote-control.sh` moves the `claude remote-control` server of each listed project to the Claude Code that `~/.local/bin/claude` leads to, one project at a time. Do it after an update of Claude Code, since a running server stays on its old program, or when a suspended thread of a Claude Project does not wake.

## Three rules

- **`~/.local/bin/claude` stays the link** that the installer made. Never replace it with a wrapper script.
- **Never start a server with `--no-create-session-in-dir`.** By the vendor's documentation, not tried here, it then archives its sessions when it stops.
- **Sessions come back only within about four hours of the stop**, by the [documentation](https://code.claude.com/docs/en/remote-control). Do not leave a project stopped.

## Once, on each machine

You need Linux, `tmux`, `python3`, `flock`, `pgrep` and a checkout of System. Write `remote-control.txt` in the Host home: each project's directory, one absolute path on a line, the project you are working through last.

## Before

1. Have the threads of every listed project save their work: commits and notes. **A stop interrupts what runs in them.**
2. Wait for running merges, and for any other command that changes something outside the machine.
3. End by hand a server that the script [does not find](#which-servers-it-does-not-move): it would start a second one beside it.

## Run

```sh
bash <checkout>/scripts/reopen-remote-control.sh
```

It runs in the tmux session `claude-rc`, on after your terminal closes: the window `move` shows the run, the window `rc` each new server. Without a terminal it prints `open terminal failed` and goes on: read it with `tmux -u capture-pane -p -S -100 -t claude-rc:move`.

It leaves a server of the installed version alone. Otherwise it copies the server's [record](#which-servers-it-does-not-move) to `~/.local/share/claude-backup/rc-<time>-<process>/`, stops the server, starts plain `claude remote-control`, also where none ran, and waits until the open threads are back. **Not brought back:** the old server's options and environment, a command that ran in a session, and maybe a session that the record does not name.

The run ends with `DONE`. Then wake a suspended thread in the Claude app, and look there for the threads of a project whose line names missing ones or no count.

## When it ends with ERROR

The projects after the one named are not touched. Fix the cause and run it again. **The next run does not check the threads of a new server that runs:** after `not ready` or `does not show every thread`, look for them in the Claude app first.

| The line says | What to do |
| --- | --- |
| `--no-create-session-in-dir` | Ending this server archives its sessions. Have them save their work, end it by hand, start it without the option |
| `does not have the form` | Do not stop the server until you know what changed in the record |
| `would not come back here` | The directory was renamed since the server started, or the record is another's. Give it its old name for the move, or end the server by hand when its threads have finished |
| `names process …, which still runs` | A second server would serve the same threads. Have them save their work and end that process by hand |
| `older than 3.5 hours`, `running sessions and …` | The threads may not come back. Stop the server by hand only when their work is saved |
| `did not end`, `another server is there` | Find what holds or restarts the server |
| `no pane could be opened`, `new server ended`, `not ready` | The old server may be stopped: read the pane and, where no server runs, start `claude remote-control` within the four hours |

## Which servers it does not move

It finds your processes named `claude`, with `remote-control` as first argument, that work in a listed directory under its present name. It misses one started in another way or in a directory renamed since. A server's record, `~/.claude/projects/<directory>/bridge-pointer.json`, names its process, directory and threads. It is read under `~/.claude` only, also when `CLAUDE_CONFIG_DIR` is set. **It is undocumented**: when a later Claude Code changes its form, the script stops. **The script has run only against stand-ins, not against real Claude Code servers.**

## Go to another version

Point the link at an installed version, then run the script:

```sh
ls ~/.local/share/claude/versions
ln -sfn ~/.local/share/claude/versions/<version> ~/.local/bin/claude
```

## Open a new project directory

1. Make the directory and start plain `claude remote-control` in it, inside the tmux session of the other servers. **A thread there can run commands without asking**: [how to be asked](begin-project-notes.md#a-thread-of-a-claude-project).
2. Add its path to [`remote-control.txt`](#once-on-each-machine), above the last line.
3. With System's MCP server [registered for the user](connect-a-coordinator.md), have a session there call `status`.

Where a project's [data must stay elsewhere](private-data.md), the directory holds none of it.
