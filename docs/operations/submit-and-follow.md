---
summary: How to submit a Work once, wait for it, find it after a lost answer, and reopen it
covers: [packages/api/src/socket.ts, packages/cli/src/index.ts]
---
# Submit and follow a Work

**First:** [a Task a Worker can meet](write-a-task.md) and its [Workflow](write-a-task.md#the-fields-of-each-workflow).

1. Submit once, [for an item or a topic](#what-it-is-for): MCP `work_submit`, or `system work submit --workflow <name> --task <file> --item <id>`.
2. Keep the Work ID in `handoff.md`.
3. Follow it with `work_show`, where `waiting` says for what it waits, or [wait for its end](#wait-for-the-end).

## What it is for

The Host refuses a request that does not say it, from this machine or another. Give one of the two:

- `item`: the id of an item in the [work list](list-of-the-work.md) of the Work's Project, which then moves by itself. **A new id adds the item**, with the title of the Task and `when: now`, also as the first of its list. The receipt then has `itemAdded: true`: if you meant an item that was there, you mistyped it.
- `topic`, only for `research`, `investigate` and `brainstorm`: the [topic](ask-for-research.md#ask) whose results it finds, reads or sorts.

| The request | Takes |
| --- | --- |
| A `review`, or a `development` with `repairs` | Neither: it gets the item of the Work it names, while the list has that item |
| A `brainstorm` without a `project`, never [from another machine](../../packages/work/docs/submit-a-work.md#from-another-machine) | Only a `topic` |
| A [replay](#run-a-recorded-task-again) | Either or none |

## Which key

A `key` of your own makes a late answer safe, such as `<item id>/<n>` with the next number not yet used. It links the Work to no item: `item` does.

## Which project

A Work without a `repository` names as `project` the Project its answer is for. No operation sets it later. A new `research` is refused without one: [which to give](ask-for-research.md#ask).

## Wait for the end

```sh
system work wait --work <id> [--limit <seconds>]
```

The limit is 3600 by default and at most 31536000. Exit 0 is `succeeded`, 4 `failed`, 6 `cancelled`, 5 still `running` at the limit, 1 an unknown Work or no answer by the limit, 2 wrong usage, and 3 no Host: the Work goes on when the Host is back, so run the command again then.

Through MCP, call `work_wait` with `{ "work": "<id>" }`:

| The client | The wait |
| --- | --- |
| Declares the [Tasks extension](../../packages/mcp/docs/connect-a-client.md#wait-for-a-work) | The answer is a task while the Work runs. Go on with other things: the client asks for its state and gets the outcome when the Work ends, also when the Host started anew meanwhile |
| Does not | With a `limit` in seconds, one call waits until the Work ends or the limit is over. On stdio it goes on over a restart of the Host. Over HTTP the restart breaks the call off without an answer: call again once the Host is back. Without one it waits at most 20 seconds. While the status is `running`, call again |

**Stopping the wait never stops the Work**, whether you cancel the task, end the command or close the session: only [a cancel](#cancel-a-work) does. After a lost wait ask with `work_show`; do not submit again.

## After a late answer

After 30 seconds `work.submit` fails with `not_answering`, or with `not_connected` when the connection closed, and the Host may still admit the Work.

| The request | Do |
| --- | --- |
| Has a `key`; or names no repository and no pull request (`research`, `brainstorm`); or its `ref` is a full commit ID | **Send exactly the same request again.** It stays one Work, and the answer is its ID |
| Any other | **Do not send it again:** if its `HEAD`, branch or reviewed pull request moved, that starts a second Work. Find the Work |

**Find the Work**, also when the request sent again is refused or late, in `work_list` by its title and its Task, which `work_show` names and `artifact_read` reads. If it stays absent, ask the operator. Never submit a changed Task or a new `key` to get a Work back.

## Run a recorded Task again

`system work submit --replay <label> ...` runs a Task as a replay: the Host carries it like any Work and publishes nothing. Under each label the same Task on the same commit is one Work. Recorded Tasks: the [replay set](../../.agents/replay/README.md).

## Reopen a Work

Read `work_show` with the Work ID.

- Running or waiting: follow this ID, also [after a Host stop](run-the-host.md#what-a-restart-does-to-running-works), or [cancel it](#cancel-a-work). Do not submit the Task again.
- `succeeded`: [prove the result](work-and-clients.md#prove-the-result).
- `failed`: [find the cause](after-a-failure.md). `cancelled`: submit it again only when it is wanted.
- The Host cannot be reached: say **not connected**. Do not infer the state or start a new Work to recover the old one.

**Hand over** the repository, the Work ID, the last event sequence you saw and the current Artifact and Verdict, and tell the operator what changed and what they must decide. **Take over** by naming each Work in flight, each pull request and what it waits for. A handover transfers no authorization: only a [recorded answer](work-and-clients.md#record-an-operators-answer) holds, for its subject alone.

## Cancel a Work

`system work cancel --work <id>`, or `work_cancel`; one that comes after the end stops nothing. A repair or review that is a Work of its own goes on: cancel it by its own ID.

The branch, the pull request and a kept change stay: close the pull request yourself. A killed Host can leave a branch or a pull request that the record does not name: look for them.
