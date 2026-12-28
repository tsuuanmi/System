---
summary: Prove a new environment or runtime with made-up input before real material goes there
related: ["[[docs/operations/execution-and-portability]]", "[[docs/decisions/ADR-0004-authorization-and-isolation]]", "[[docs/architecture/component-boundaries]]"]
---
# Try a new environment

Before real material goes to an environment or a runtime that is new here, try it with made-up input in a disposable workspace:

1. intake and completion of a Work;
2. reading the evidence back;
3. recovery after a restart;
4. the refusal of an unauthorized change.

Report the release, the platform, the transport and what was run. It worked when all four did. Otherwise report what does not work, and do not call an experiment a full Host.

- An MCP session that works does not show that a Host or its Check there does.
- A cloud environment may not permit listening sockets, Unix sockets or a user service.
- A device that is listed has no permission by that to be enrolled.
- A queued Work or an open tab is no proof of progress.

Keep installable code apart from the Host's stores.
