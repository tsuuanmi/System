---
summary: How to submit a Work once, wait for its end, and find it again after a lost answer
covers: [packages/api/src/socket.ts, packages/cli/src/index.ts]
related: ["[[docs/operations/write-a-task]]", "[[docs/operations/reopen-a-work]]", "[[packages/api/README]]", "[[packages/cli/README]]"]
---
# Submit and follow a Work

**First:** [a Task a Worker can meet](write-a-task.md), with its scope and what may be changed or published. To check a candidate that exists, use a read-only Workflow.

1. Choose the [Workflow](write-a-task.md#the-fields-of-each-workflow).
2. Submit once: MCP `work_submit`, or `system work submit --workflow <name> --task <file>`. The Work pins the Task and the Workflow, the commit where it reads or changes a repository, and the Check where it changes one. A check you run yourself is feedback, not the recorded Verdict.
3. Keep the Work ID in `HANDOFF.md`.
4. Follow it with `work_show`: `running` covers waiting, and `waiting` says for what. Or [wait for its end](#wait-for-the-end).

A full Host is no reason to do the work by hand, a web search included: a submitted Work waits for its turn. The Host itself reopens a step it interrupted, [once](after-a-host-stop.md).

## Which key

Give the `key` `<item id>/<n>`: the item of [`TODO.yml`](coordinator-notes.md#the-list-of-the-work) and the next number not yet used for it (`status/1`). The item then moves by itself, and a late answer is safe. A Work of no item is safe the same way with a key of your own.

- A repair or a review of a Work of the item needs none, except from [another machine](mcp-over-tailnet.md#give-work-from-the-device), whose every Work needs one.
- A key moves only an item of the Work's own Project. For a Work of your item that names another Project, or none, give no key of that item and add the Work ID to its [`works`](coordinator-notes.md#the-list-of-the-work).

## Which project

A Work without a `repository`, a research Work too, names as `project` the Project its answer is for, also when a session of another project submits it. The Work is listed under it, and no operation sets it later. A review that names none takes the Project of the Work it reads. Leave `project` out only when the Host does not serve that Project or its Memory may not go to outside websites.

## Wait for the end

```sh
system work wait --work <id> [--limit <seconds>]
```

The limit is positive, 3600 by default (one hour) and at most 31536000 (one year). The command prints only the final JSON object (`id`, `status`, and `reason` when present), and may run in the background.

| Exit | Means |
| --- | --- |
| 0 | `succeeded` |
| 4 | `failed` |
| 6 | `cancelled` |
| 5 | The limit passed and the Work is `running` |
| 1 | An unknown Work, or no call was answered by the limit (`not_answering`) |
| 2 | Wrong usage |
| 3 | No Host, or it stopped meanwhile. The Work goes on when the Host is back: run the command again then |

Through MCP, call `work_wait` with `{ "work": "<id>" }`. One call waits at most 20 seconds (`limit` can shorten it): while the status is `running`, call again. Both ways only read and are safe to repeat. A disconnected client leaves no wait behind, and a Host stop does not await it.

**What the wait covers.** A `development` Work that [goes on through its review](work-and-clients.md#from-a-work-to-dev) publishes its change before its end, and a publication that fails for good ends it `failed`. Any other Work is published after its end, which can fail separately. Read `system work show --work <id>` for the whole record.

## After a late answer

A client waits 30 seconds for the Host. After that `work.submit` fails with `not_answering`, and the Host may still admit the Work. A connection that closes first says the same under `not_connected`. The error says which step gives the Work ID:

| The request | Do |
| --- | --- |
| Has a `key`; or names no repository and no pull request (`research`, `attest`, `brainstorm`, `sort`); or its `ref` is a full commit ID | **Send exactly the same request again.** The answer is that Work's ID, and it stays one Work |
| Any other | **Do not send it again.** The Host derives a key from the commit it reads. A `HEAD`, a branch or a reviewed pull request that moved since would start a second Work. Find the Work |

If the request sent again is refused or late too, find the Work. A keyed review or repair can be refused so: it is checked against its pull request before the key is looked up, and that may be merged or closed since.

**Find the Work** with `work_list`, newest first and [in pages](../../packages/api/docs/call-an-operation.md#lists-in-pages). It was admitted since the time the error gives, or earlier if you had sent the request before. It has your title (a row holds at most 200 characters) and your Task, named by `work_show` and read with `artifact_read`. A busy Host can take a while: look again. If it stays absent, ask the operator.

After a closed session or a restart of the Host, look the Work up by its ID or in the same list. Never submit a changed Task or a new `key` to get it back.

## Run a recorded Task again

`system work submit --replay <label> ...` runs a Task as a replay. The same Task on the same commit is a Work of its own under each label, and the same label finds that Work again. The Host carries it like any Work, with its Check and [recorded branch](../../packages/work/docs/how-a-work-moves.md#branch-names), and publishes nothing, whatever the workspace names. `work show` gives the label in `replay`.

A `review`, a `diff-review` and a repair cannot be replays. The [replay set](../../.agents/replay/README.md) holds recorded Tasks with their base commits.

## Next

It succeeded: [prove the result](work-and-clients.md#prove-the-result). It failed: [find the cause](after-a-failure.md). It is no longer wanted: [cancel it](cancel-a-work.md).
