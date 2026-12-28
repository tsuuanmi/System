---
summary: Which Remote Control servers the script finds and which not, the record it reads, and what is known of Claude Code from where
covers: [scripts/reopen-remote-control.sh]
related: ["[[docs/operations/reopen-remote-control]]", "[[docs/operations/remote-control-errors]]"]
---
# Which servers are moved, and from what record

For [Reopen Remote Control](reopen-remote-control.md). A server is found when it is a process of yours named `claude`, whose first argument is `remote-control`, that works in a listed directory, under the name the directory has now.

## Which servers it does not move

- One in a directory that is not listed.
- One started under another program name, such as by the path of a version file, or with anything before `remote-control`.
- One whose directory was renamed or removed. When a directory of the same name is listed, the script stops at it as long as its record names that server.
- One of another user. An interactive `claude --remote-control` is no server and is never touched.

**In the listed directory of a server it does not find, the script starts a second one beside it**, unless the directory's record names that server: end such a server by hand first.

It reads records under `~/.claude` only, also when `CLAUDE_CONFIG_DIR` is set. It is made for the installer's link: where the link leads to a script, every run moves every server again.

## The record

A server's record is `~/.claude/projects/<directory>/bridge-pointer.json`, where `<directory>` is the path with every character other than an ASCII letter or digit written as `-`, so two paths can have one record name. **No documentation describes this file**, and a later Claude Code may change it; the script then stops. It reads:

| Field | Holds |
| --- | --- |
| `pid`, `procStart` | The process, and as a string its start time in `/proc/<pid>/stat` (field 22): together they name one process |
| `dir` | The directory the server was started in. A record counts for a listed directory only when this is that directory |
| `projectThreadSessionIds` | The open threads. An empty list is left out |
| `parkedProjectThreadSessionIds` | The suspended ones, in the same way |

Idle servers wrote their record again once an hour, so the script takes one older than 3.5 hours as one that its server no longer keeps.

## What is known, and from where

- **One real run** of this way of moving, on a Linux machine with six servers: each old server ended on one SIGINT, and the threads named in each record came back, the open ones as sessions of the new version. One idle session that was not in its server's record did not.
- **Only the word of the [official documentation](https://code.claude.com/docs/en/remote-control)** ("Resume sessions after stopping the server"): a new server in the same directory brings back every session of the stopped one, for about four hours, when no other `claude remote-control` ran there and the old one had no `--no-create-session-in-dir`.
- **Read from real records and running servers**, on one machine: the form of the record and its hourly writing.
- **The script has not run against real Claude Code servers.** How it finds servers and when it refuses is shown by tests with stand-ins for `claude` and `tmux`, and by a real `tmux` with stand-in servers.
- **Not tried with Claude Code:** a stop halfway, a record that is too old, a renamed directory.
