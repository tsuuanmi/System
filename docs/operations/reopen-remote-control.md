---
summary: Move the `claude remote-control` server of every project on a Linux machine to the installed Claude Code with one command
covers: [scripts/reopen-remote-control.sh]
related: ["[[docs/operations/remote-control-errors]]", "[[docs/operations/remote-control-servers]]", "[[docs/operations/open-a-project-directory]]"]
---
# Reopen Remote Control

`scripts/reopen-remote-control.sh` moves the `claude remote-control` server of each listed project to the Claude Code that `~/.local/bin/claude` leads to, one project at a time. Do it when:

- Claude Code was updated: a running server stays on the program it started from;
- a suspended thread of a Claude Project does not wake, while open threads go on. An update can remove the program file a server started from, and the server then fails with "program not found" each time it opens a session;
- [another version](#go-to-another-version) is wanted.

## Three rules

- **`claude` stays a link.** The installer makes `~/.local/bin/claude` a link to the program of one version. Never replace it with a wrapper script.
- **Never start a server with `--no-create-session-in-dir`.** Claude Code archives the sessions of such a server when it stops. The script refuses to stop one.
- **Sessions come back only within about four hours of the stop.** Do not leave a project stopped.

The last two are [only documented](remote-control-servers.md#what-is-known-and-from-where), not tried here.

## Once, on each machine

You need Linux, `tmux`, `python3`, `flock`, `pgrep` and a checkout of System. Write `remote-control.txt` in the Host home (`$SYSTEM_HOME`, else `~/.system`): each project's directory, one absolute path on a line, the one to move last at the end. Put there the project you are working through, when you work through one.

```text
/home/someone/projects/first-project
/home/someone/projects/last project
```

## Before

1. Tell the threads of every listed project to save their work: commits and notes. **A stop interrupts what runs in them.**
2. Wait for running merges, and for any other command that changes something outside the machine.
3. End by hand a server that [the script does not find](remote-control-servers.md#which-servers-it-does-not-move) in a listed directory: it would start a second one beside it.

## Run

```sh
bash <checkout>/scripts/reopen-remote-control.sh
```

Type it in a terminal of your own. It attaches to the tmux session `claude-rc`: the window `move` shows the run, and the window `rc` has one pane for each server it started, labelled with its directory. The run goes on when the terminal closes. Without a terminal, as in an agent's shell, it ends with `open terminal failed: not a terminal` and the run goes on all the same: read it with `tmux -u capture-pane -p -S -100 -t claude-rc:move`.

For each directory the script:

1. finds the server that works there, and leaves one that runs the installed version alone;
2. copies its [record](remote-control-servers.md#the-record) to `~/.local/share/claude-backup/rc-<time>-<process>/<line, from 0>.json`;
3. stops the server with one SIGINT;
4. starts plain `claude remote-control`, with the environment of the tmux server, also when there was none to stop. A pane of an earlier run is used again, its history cleared;
5. waits until the new server is ready, its record shows the threads that were open, and it still runs.

## What right looks like

```text
/home/someone/projects/first-project: stopping the old server <process>
/home/someone/projects/first-project: done, 3 open threads are back; suspended threads missing: 0
/home/someone/projects/last project: runs the installed version, left alone
DONE
```

- `N open threads are back`: the new record names each thread that was open. One that came back suspended is counted too.
- `done` without a count: no open thread was waited for.
- `suspended threads could not be checked`: the server has no running session, and its record cannot be read, is missing, is another directory's or is older than 3.5 hours. The run goes on.

Then wake one suspended thread from the Claude app. A line that begins with `ERROR` ends the run: [what to do](remote-control-errors.md).

**Not brought back:** the options and environment the old server had, a command that ran in a session at the stop, and maybe a session that the record of its server does not name.

## Go to another version

The script never chooses a version. Point the link at an installed one, then run it:

```sh
ls ~/.local/share/claude/versions
ln -sfn ~/.local/share/claude/versions/<version> ~/.local/bin/claude
```

An update of Claude Code moves the link again.
