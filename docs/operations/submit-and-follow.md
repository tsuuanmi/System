---
summary: How to submit a Work once, wait for it, find it after a lost answer, and reopen it
covers: [packages/api/src/socket.ts, packages/cli/src/index.ts]
---
# Submit and follow a Work

**First:** [a Task a Worker can meet](write-a-task.md) and its [Workflow](write-a-task.md#the-fields-of-each-workflow).

1. Submit once: MCP `work_submit`, or `system work submit --workflow <name> --task <file>`.
2. Keep the Work ID in `HANDOFF.md`.
3. Follow it with `work_show`, where `waiting` says for what it waits, or [wait for its end](#wait-for-the-end). A full Host is no reason to do the work by hand.

## Which key

Give the `key` `<item id>/<n>`: the item of [`TODO.yml`](list-of-the-work.md) and the next number not yet used for it. The item then moves by itself, and a late answer is safe. A Work of no item gets another key.

A repair or review of a Work of the item needs none, but every Work from [another machine](mcp-over-tailnet.md#give-work-from-the-device) needs one. For a Work of your item under another Project, or none, add the Work ID to the item's `works` instead.

## Which project

A Work without a `repository` names as `project` the Project its answer is for. No operation sets it later. A review takes the Project of the Work it reads. A new `research` is refused without one: [which to give](ask-for-research.md#ask). For another Workflow leave it out only when the Host has no such Project or its Memory may not go to outside websites.

## Wait for the end

```sh
system work wait --work <id> [--limit <seconds>]
```

The limit is 3600 by default and at most 31536000. Exit 0 is `succeeded`, 4 `failed`, 6 `cancelled`, 5 still `running` at the limit, 1 an unknown Work or no answer by the limit, 2 wrong usage, and 3 no Host: the Work goes on when the Host is back, so run the command again then.

Through MCP, `work_wait` with `{ "work": "<id>" }` waits at most 20 seconds a call: while the status is `running`, call again.

A `development` Work that [goes on through its review](work-and-clients.md#from-a-work-to-dev) publishes before its end, and fails when that fails for good. Any other Work is published after its end, which can fail separately.

## After a late answer

After 30 seconds `work.submit` fails with `not_answering`, or with `not_connected` when the connection closed, and the Host may still admit the Work.

| The request | Do |
| --- | --- |
| Has a `key`; or names no repository and no pull request (`research`, `brainstorm`); or its `ref` is a full commit ID | **Send exactly the same request again.** It stays one Work, and the answer is its ID |
| Any other | **Do not send it again:** if its `HEAD`, branch or reviewed pull request moved, that starts a second Work. Find the Work |

**Find the Work**, also when the request sent again is refused or late, in `work_list` by its title and its Task, which `work_show` names and `artifact_read` reads. A busy Host can take a while: look again. If it stays absent, ask the operator. Never submit a changed Task or a new `key` to get a Work back. Before you repeat anything with an outside effect, look at the receiving system.

## Run a recorded Task again

`system work submit --replay <label> ...` runs a Task as a replay: the Host carries it like any Work and publishes nothing. Under each label the same Task on the same commit is one Work. A `review` and a repair cannot be replays. Recorded Tasks: the [replay set](../../.agents/replay/README.md).

## Reopen a Work

Read `work_show` with the Work ID.

- Running or waiting: follow this ID, also [after a Host stop](run-the-host.md#what-a-restart-does-to-running-works), or [cancel it](#cancel-a-work). Do not submit the Task again.
- `succeeded`: [prove the result](work-and-clients.md#prove-the-result). A Verdict covers only the candidate and Check it names; a skipped or unavailable Check is not a pass.
- `failed`: [find the cause](after-a-failure.md). `cancelled`: submit it again only when it is wanted after all.
- The Host cannot be reached: say **not connected**. Do not infer the state or start a new Work to recover the old one.

**Hand over** the repository, the Work ID, the last event sequence you saw and the current Artifact and Verdict, and tell the operator what changed and what they must decide. **Take over** by naming each Work in flight, each pull request and what it waits for. A handover transfers no authorization: only a [recorded answer](work-and-clients.md#record-an-operators-answer) holds, for its subject alone.

## Cancel a Work

`system work cancel --work <id>`, or `work_cancel`; one that comes after the end stops nothing. A repair or review that is a Work of its own goes on: cancel it by its own ID. To start the same Task again, give a new `key`: the old one finds the cancelled Work.

The branch, the pull request and a kept change stay: close the pull request yourself. A killed Host can leave a branch or a pull request that the record does not name: look for them.
