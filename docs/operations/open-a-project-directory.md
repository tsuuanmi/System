---
summary: Give a project whose Claude threads run on the Host's machine a directory with a Remote Control server of its own
related: ["[[docs/operations/reopen-remote-control]]", "[[docs/operations/coordinator-clients]]"]
---
# Open a new project directory

For a project whose threads are to run in a directory of its own on the Host's machine. You need [Remote Control](reopen-remote-control.md) there, and the MCP server of System registered for the user ([Connect a Coordinator](setup.md#connect-a-coordinator)): then no directory needs a setting of its own for the tools.

1. Make the directory.
2. Start plain `claude remote-control` in it, inside the `tmux` session that holds the other servers, under the [three rules](reopen-remote-control.md#three-rules). The first start in a new directory can ask whether to trust it. **A thread there can run commands without asking**: [how to be asked](coordinator-clients.md#a-thread-of-a-claude-project).
3. Add its absolute path to [`remote-control.txt`](reopen-remote-control.md#once-on-each-machine), above the line of the project you work through, which stays last. The next run then moves this server too.

It worked when a real session in the new directory calls `status` and gets the answer. Reading the configuration is not the check.

A directory for a project whose data must stay elsewhere holds only generally worded questions and links to results ([ask the machine that holds the data](private-data.md)).

These steps were done once, on 2026-12-26 on a Linux machine.
