---
summary: What must be there before System can take a Work, and what to do when it is not
related: ["[[docs/operations/work-and-clients]]", "[[docs/operations/write-a-task]]", "[[docs/operations/setup]]"]
---
# Before you submit

Four things must hold. Each says what to do when it does not.

## 1. The Host is on this machine

The MCP server reaches the Host through a local socket. A session elsewhere, such as a cloud session, cannot call it, except with [a token for its device](mcp-over-tailnet.md) or, for a Host's machine without Tailscale, [an SSH key](setup.md#submit-from-another-device).

- The tools are missing: try `system host status`.
- A call says `not connected`: ask again first, because a Host that was just started can say so for a minute or longer. Then tell the operator and stop.

## 2. The repository is approved, where the Workflow needs it

| Workflow | Needs |
| --- | --- |
| `development`, `investigate`, `engineering` | A repository the operator listed on the Host |
| `review`, `diff-review` | A Work that opened a pull request |
| `research`, `attest`, `sort`, `brainstorm` | Nothing, unless `project` is given: that names an approved one. A Schedule always gives it |

To register a repository, follow [Add a Project](setup.md#add-a-project): you prepare the row and try it; the operator approves it and the restart. To take one off: [Remove a Project](setup.md#remove-a-project).

**An approved repository holds no sensitive data**, with a sandbox (`status`, `host.sandbox`) or without ([ADR-0009](../decisions/ADR-0009-development-phase.md)). If this one does, [no Work reads or changes it](../../packages/mcp/skills/system/SKILL.md#what-may-a-task-say): work without System.

## 3. The Check passes before the first Task

Before a repository's first `development` Task, run the block of [Add a Project](setup.md#add-a-project), step "Prove the Check", and repair what it reports. A red Check found on a Worker's result reads as the Worker's fault. The block runs the repository's code with the operator's access.

## 4. The work is committed

A Worker starts from a commit: `ref`, by default `HEAD` of the repository path you give. It sees nothing uncommitted.

When all four hold, [write the Task](write-a-task.md).
