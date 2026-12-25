---
type: operations
status: active
summary: Move the `claude remote-control` server of every project on a Linux machine to the installed Claude Code with one command, and read what it says.
covers: [scripts/reopen-remote-control.sh]
verified-by: [packages/host/tests/remote-control.test.ts]
---

# Reopen Remote Control

`scripts/reopen-remote-control.sh` moves the `claude remote-control` server of each listed
project to the Claude Code that `~/.local/bin/claude` leads to, one project at a time.

## When

- Claude Code was updated: a running server stays on the program it started from.
- A suspended thread of a Claude Project does not wake, while open threads go on. An update
  can remove the program file a server started from, and the server then fails with
  "program not found" each time it opens a session.
- Another version is wanted ([how](#go-to-another-version)).

## Three rules

- **`claude` stays a link.** The installer makes `~/.local/bin/claude` a link to the program
  of one version. Never replace it with a wrapper script.
- **Never start a server with `--no-create-session-in-dir`.** Claude Code archives the
  sessions of such a server when it stops. The script refuses to stop one.
- **Sessions come back only within about four hours of the stop.** Do not leave a project
  stopped.

## Once, on each machine

It needs Linux, `tmux`, `python3`, `flock`, `pgrep` and a checkout of System. Write
`remote-control.txt` in the Host home (`$SYSTEM_HOME`, else `~/.system`): each project's
directory, one absolute path on a line, the one to move last at the end. Put there the
project you are working through, when you work through one.

```text
/home/someone/projects/first-project
/home/someone/projects/last project
```

## Before

1. Tell the threads of every listed project to save their work: commits and notes. A stop
   interrupts what runs in them.
2. Wait for running merges, and for any other command that changes something outside the
   machine.

## Run

```sh
bash <checkout>/scripts/reopen-remote-control.sh
```

Type it in a terminal of your own. It attaches to the tmux session `claude-rc`: the window
`move` shows the run, and the window `rc` has one pane for each server it started, labelled
with its directory. The run goes on when the terminal closes. Where there is no terminal,
as in an agent's shell, it ends with `open terminal failed: not a terminal` and the run goes
on all the same: read it with `tmux -u capture-pane -p -S -100 -t claude-rc:move`.

A new server is started as plain `claude remote-control`, with the environment of the tmux
server.

For each directory the script finds the server: a process of yours named `claude`, whose
first argument is `remote-control`, that works in the directory or that the directory's
record names (a directory renamed under its server). It copies the record to
`~/.local/share/claude-backup/rc-<time>/<line, from 0>.json`, stops the server with one
SIGINT, starts a new one and waits until the record shows the threads that were open. With
no server to stop, it starts one.

## What right looks like

```text
/home/someone/projects/first-project: stopping the old server <process>
/home/someone/projects/first-project: done, 3 open threads are back; suspended threads missing: 0
/home/someone/projects/last project: runs the installed version, left alone
DONE
```

`done` without a count means that no open thread was waited for. Then wake one suspended
thread from the Claude app. A second run leaves every server that runs the installed version
as it is.

## An ERROR line

The run ends there, and the projects after the one named are not touched. Fix the cause and
run the command again.

**A project whose new server runs is left alone by the next run, its threads unchecked.**
After `not ready` or `does not show every thread`, read its pane in the window `rc` and look
for its threads in the Claude app first.

| The line says | What to do |
| --- | --- |
| `another run has not ended` | Wait for it: read the window `move` |
| `is not a link to an installed program` | Run the `ln` command it prints, with one of the versions it lists. It replaces what is there: keep a copy of a wrapper you still need |
| `no directory to move`, `not an absolute path` | Correct `remote-control.txt` |
| `more than one server` | End all but one by hand |
| `--no-create-session-in-dir` | Ending this server archives its sessions. Have them finish and save their work first, then end it by hand and start it without the option |
| `cannot be read, or does not have the form` | The record is not as [below](#the-record). Do not stop the server until you know what changed |
| `older than 3.5 hours` | Its open threads may not come back. Stop it by hand only when their work is saved |
| `running sessions and no record` | Nothing says which threads it serves. Stop it by hand only when their work is saved |
| `did not end within 60 seconds`, `another server is there` | Find what holds or restarts the server, a service for example |
| `the record could not be copied`, `no pane could be opened` | Fix the disk or tmux. After `no pane` the server may be stopped: start it again within four hours |
| `not ready after 60 seconds` | Read the pane. Start `claude remote-control` there by hand if it ended |
| `does not show every thread that was open` | Compare the record with the copy the line names, and look in the Claude app |

With a server already stopped, as after a run that was interrupted, the next run starts one.
It waits for the open threads only when the record is at most 3.5 hours old.

## Go to another version

The script never chooses a version. Point the link at an installed one, then run it:

```sh
ls ~/.local/share/claude/versions
ln -sfn ~/.local/share/claude/versions/<version> ~/.local/bin/claude
```

An update of Claude Code moves the link again.

## What is not brought back

- A session that the record of its server does not name may stay away.
- The options and environment the old server had.
- Do not count on a command that ran in a session at the stop: save first.

The script does not move a server in a directory that is not listed, and never touches an
interactive `claude --remote-control`. It does not find a server started under another
program name, such as by the path of a version file, and then starts a second one beside it:
end such a server by hand first. It reads records under `~/.claude` only, also when
`CLAUDE_CONFIG_DIR` is set. It is made for the installer's link: where the link leads to a
script, every run moves every server again.

## The record

A server's record is `~/.claude/projects/<directory>/bridge-pointer.json`, where
`<directory>` is the path with every character other than a letter or digit written as `-`.
The script reads `pid`, `dir`, `projectThreadSessionIds` (open threads) and
`parkedProjectThreadSessionIds` (suspended ones). **No documentation describes this file.** A
later Claude Code may change it; the script then stops.

## What is known, and from where

- **One real run** of this way of moving, on a Linux machine with six servers: each old
  server ended on one SIGINT, a plain `claude remote-control` started in the same directory,
  and the project threads named in each server's record came back, the open ones as sessions
  of the new version. One idle session that was not in the record of its server did not come
  back.
- **Only the word of the
  [official documentation](https://code.claude.com/docs/en/remote-control)** ("Resume sessions
  after stopping the server"): after Ctrl+C, `claude remote-control` in the same directory
  brings back every session the server was serving, for about four hours, when no other
  `claude remote-control` ran in that directory and the server was not started with
  `--no-create-session-in-dir`.
- **Tests with stand-ins** for `claude` and `tmux` show how the script finds servers and when
  it refuses. They say nothing of what Claude Code does.
- **Not tried with Claude Code:** a stop halfway, a record that is too old, a renamed
  directory.
