---
summary: How to end a Work that is no longer wanted, and what stays of it
related: ["[[docs/operations/submit-and-follow]]", "[[packages/work/README]]"]
---
# Cancel a Work

```sh
system work cancel --work <id>     # MCP: work_cancel
```

A session on [another machine](mcp-over-tailnet.md#what-a-token-may-and-may-not-do) cannot: it asks the operator, or a session on the Host's machine.

The answer says `cancelled` when the Work has ended. It says `running` while an Attempt, a Check or a publication that had begun has still to end; nothing else of the Work begins. [Wait for it](submit-and-follow.md#wait-for-the-end): it ends `cancelled`, also when the Worker or the Check still succeeded.

- **It stays `running`:** a silent Attempt on another machine keeps it so until that machine answers. One that [never comes back](../../packages/runtime/docs/other-machines.md#set-up-a-machine) needs the operator.
- **The answer came too late:** send it again.
- **It is refused** once the Work has ended: what it publishes after its end is not stopped.

## What stays

- Its branch, its pull request and any [kept change](after-a-failure.md#read-a-kept-change). Close an unwanted pull request yourself, on the git host.
- **A pull request the record does not name**, when the Host was killed during the first publication of a cancelled Work. No repair or `review` can use it: close it by hand and send the Task again.
- A repair or review that is a Work of its own goes on: cancel it by its own ID.

**To start the same Task again, give a new `key`**: the old one, or the same request without one at the same commit, finds the cancelled Work and starts nothing.
