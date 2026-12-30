---
summary: What must be there before System can take a Work, and how to try an environment that is new here
related: ["[[docs/operations/write-a-task]]", "[[docs/operations/setup]]"]
---
# Before you submit

1. **The Host is on this machine.** A session elsewhere needs [a token for its device](mcp-over-tailnet.md) or [an SSH key](connect-with-an-ssh-key.md#before-a-key-that-submits). When the tools are missing, try `system host status`. When a call says `not connected`, ask again for a minute or longer, then tell the operator and stop.
2. **The repository is approved**, for `development`, `investigate` and `engineering`: the operator approves the row and the restart ([Add a Project](add-a-project.md)). **It holds no sensitive data**, with a sandbox or without ([why](../architecture/development-phase.md#what-is-on-and-off)).
3. **The Check passes before the first `development` Task.** [Run it by hand](prove-a-check.md), which runs the repository's code with the operator's access.
4. **The work is committed.** A Worker starts from the commit `ref`, by default `HEAD`, and sees nothing uncommitted.

## Try a new environment

Before real material goes to an environment or runtime that is new here, try it with made-up input in a disposable workspace: a whole Work, reading its evidence back, recovery after a restart, and the refusal of an unauthorized change. Report what was run, where, and what does not work. A listed device has no permission by that to be enrolled.
