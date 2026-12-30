---
summary: How to end a Work that is no longer wanted, and what stays of it
related: ["[[docs/operations/submit-and-follow]]", "[[packages/work/README]]"]
---
# Cancel a Work

```sh
system work cancel --work <id>     # MCP: work_cancel
```

A session on [another machine](mcp-over-tailnet.md#what-a-token-may-and-may-not-do) cannot: it asks the operator. While the answer says `running`, [wait for the end](submit-and-follow.md#wait-for-the-end); a silent machine can hold it, and one that [never comes back](../../packages/runtime/docs/other-machines.md#set-up-a-machine) needs the operator. An answer that came too late: send it again. A Work that has ended is not cancelled: what it publishes afterwards is not stopped.

## What stays

- Its branch, its pull request and any [kept change](after-a-failure.md#read-a-kept-change). Close an unwanted pull request yourself, on the git host.
- After a killed Host, maybe [a pull request the record does not name](../../packages/work/docs/after-a-restart.md#cancel-a-work): close it by hand.
- A repair or review that is a Work of its own goes on: cancel it by its own ID.

**To start the same Task again, give a new `key`**: the old one, or the same request without one at the same commit, finds the cancelled Work and starts nothing.
