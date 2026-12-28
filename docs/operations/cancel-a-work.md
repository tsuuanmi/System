---
summary: How to end a Work that is no longer wanted, and what stays of it
related: ["[[docs/operations/submit-and-follow]]", "[[docs/operations/after-a-failure]]", "[[packages/work/README]]"]
---
# Cancel a Work

Cancel a Work whose Task was wrong, or that something else did meanwhile. You need its ID, on the Host's machine: a session on [another machine](mcp-over-tailnet.md#what-a-token-may-and-may-not-do) has no `work_cancel` and asks the operator, or a session there.

```sh
system work cancel --work <id>     # MCP: work_cancel
```

| `status` in the answer | Means |
| --- | --- |
| `cancelled` | The Work has ended. One of which nothing runs ends so at once |
| `running` | An Attempt or a Check has still to stop, or a publication that had begun goes on to its end; `waiting` says which. No other step, branch or publication of the Work begins. [Wait for it](submit-and-follow.md#wait-for-the-end): it ends `cancelled`, also when the Worker still succeeded or the Check still passed |

- **It stays `running`:** a silent Claude Code Attempt on another machine keeps it so until that machine answers. One that [never comes back](../../packages/runtime/docs/other-machines.md#set-up-a-machine) needs the operator.
- **The answer came too late:** send it again; the second call changes nothing. A cancel waits its turn behind the Host's other moves, one that asks an Account its quota among them.
- **It is refused:** the Work has ended, or the Host does not hold the ID. What a Work publishes after its end is not stopped by a cancel.

## What stays

- Its branch, its pull request and the [change of a stopped Attempt](after-a-failure.md#read-a-kept-change), where one was kept. Close a pull request that is not wanted either yourself, on the git host.
- **A pull request the record does not name.** When the Host was killed while a cancelled Work published for the first time, its pull request can be open though the record names none. A repair of that Work gets no record of it, and no `review` can read it. Close it by hand and send the Task again.
- A repair or a review that is a Work of its own goes on: cancel it by its own ID.
- `status` and `work.report` count a cancelled Work apart from the failed ones, and a Schedule does not ask its Question again.

**To start the same Task again, give a new `key`**: the item's next number. The old `key`, or the same request at the same commit without one, finds the cancelled Work and starts nothing.
