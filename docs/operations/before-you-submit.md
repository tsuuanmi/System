---
summary: What must be there before System can take a Work, and how to try an environment that is new here
related: ["[[docs/operations/write-a-task]]", "[[docs/operations/setup]]"]
---
# Before you submit

1. **The Host is on this machine.** A session elsewhere needs [a token for its device](mcp-over-tailnet.md) or [an SSH key](connect-with-an-ssh-key.md#before-a-key-that-submits). When the tools are missing, try `system host status`. When a call says `not connected`, ask again for a minute or longer, then tell the operator and stop.
2. **The repository is approved**, where the Workflow needs it.

   - `development`, `investigate` and `engineering` need a repository the operator listed on the Host.
   - `review` and `diff-review` need a Work that opened a pull request.
   - The others need none. `research` needs a [Project](../../packages/api/docs/projects-and-topics.md), which can be one without a repository.

   You prepare the row; the operator approves it and the restart: [Add a Project](add-a-project.md), [Remove a Project](add-a-project.md#remove-a-project).

   **An approved repository holds no sensitive data**, with a sandbox or without ([the Development phase](../architecture/development-phase.md#what-is-on-and-off)). If this one does, [no Work reads or changes it](../../packages/mcp/skills/system/SKILL.md#what-may-a-task-say).
3. **The Check passes before the first `development` Task.** [Run it by hand](prove-a-check.md), which runs the repository's code with the operator's access, and repair what it reports.
4. **The work is committed.** A Worker starts from the commit `ref`, by default `HEAD`, and sees nothing uncommitted.

## Try a new environment

Before real material goes to an environment or runtime that is new here, try it with made-up input in a disposable workspace: a whole Work, reading its evidence back, recovery after a restart, and the refusal of an unauthorized change. Report what was run, where, and what does not work. A listed device has no permission by that to be enrolled.
