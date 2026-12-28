---
summary: Which operation does what, and what each one refuses
covers: [packages/api/src/index.ts]
related: ["[[packages/api/docs/call-an-operation]]", "[[docs/operations/work-and-clients]]"]
---
# Operations

Part of [api](../README.md). Code: `src/index.ts`. `system help <operation>` and the MCP tools give the parameters of each; the source gives the shape of the result.

## That change nothing

| Operation | What it gives |
| --- | --- |
| `status` | [How System is doing](status.md), in one compact answer |
| `host.status` | The Host's rows, its Schedules with next times and trouble, and under `settings` the row edits that wait for a restart (`pendingRestart`) or the `reason` one was refused |
| `todo.list` | The [whole work list](work-list.md#read-the-whole-list) of a Project |
| `work.list`, `work.show` | The Works, newest first; and one Work with its steps, Attempts, Artifacts, Verdict and [publication](../../../docs/operations/work-and-clients.md#from-a-work-to-dev) |
| `work.wait` | A [wait](../../../docs/operations/work-and-clients.md#wait-for-a-work) of at most 20 seconds for a Work to end; the command line repeats it up to its own limit |
| `work.report` | [What the Works of a period cost and how they ended](report.md) |
| `research.list`, `research.show` | [Research results](research-results.md): of `research` Works and of the [`brainstorm` Works of a Schedule](../../research/README.md#what-is-here) |
| `research.findings`, `research.insights` | The [findings](../../research/README.md#findings-and-insights) of a Project by Topic and number; its insights by `rank` and then by number, without a `state` those not done or closed |
| `research.cleanable` | What `research.clean` would remove now, by [rule](../../research/README.md#what-cleaning-removes). `bytes` counts each text whole, also one that stays because a kept Artifact has it too |
| `evolution.list` | The runs, newest first. `on` says whether the row is on |
| `worker.list` | The ready Workers with their [state, last Quota reading and ceiling](../../work/README.md#routing), and `until` when one is over, resting or signed out and the end is known. A `paused` one has none |
| `account.list` | The website Accounts, each asked at the call where its website can say [which login it holds](../../website/README.md#which-login-an-account-holds) |
| `artifact.read` | The text of an Artifact in parts: `offset`, `maxBytes`, and `next` when there is more. A part holds at least one whole character |

A `project` the Host [does not know](../../research/README.md#findings-and-insights) is `not_found` in every `research` operation that takes one.

## That change state

| Operation | What it does |
| --- | --- |
| `work.submit` | [Admits a Work](#submit-a-work) |
| `work.cancel` | Ends a Work that is no longer wanted: at once when nothing of it runs, else once its Attempt or Check has stopped ([cancelling](../../../docs/operations/work-and-clients.md#cancel-a-work)) |
| `work.publish` | Tries the publication of a finished Work again: the draft pull request of a candidate that passed its Check, the comment on the reviews and repairs of a pull request, or the comment of a research Work on the pull request of its round |
| `todo.add`, `todo.change` | [Write the work list](work-list.md#change-the-list) of a Project |
| `research.change` | Marks research results as handled, or takes the mark away. Every Work named is checked before the first is marked |
| `research.record` | [Writes](../../research/README.md#findings-and-insights) findings and insights and marks the results they came from (`handled`): all or none. A new finding without an `id` from a result that is already marked is `refused` |
| `research.clean` | Gives the answer of `research.cleanable`. **With `delete` it removes those texts for good**, [in parts and within limits](../../research/README.md#what-cleaning-removes). Refused until the operator's settings allow it, and while a backup or another cleaning runs |
| `evolution.start` | Starts the [run](../../evolution/README.md) that carries one finding through its check and its change. The same finding with the same Task finds its run (`duplicate`). [Refused](../../evolution/README.md#starting) while the operator has the row off or a limit is reached |

## Submit a Work

- `task` has the [fields its Workflow declares](../../work/README.md#the-task-and-criterion-report).
- Development, investigate and engineering need an approved `repository`. The receipt of a development Work names its exact base.
- Brainstorm, research, attest, sort and both reviews refuse `repository` and `ref`. They take a [`project`](../../work/README.md#projects-and-memory) for its Memory.
- The same request again returns the same Work with `duplicate: true`: with a `key` always, without one only while the commit it pins has not moved.
