---
summary: Answer the operator's "How is System doing?", and read `status` and the report over a period
covers: [packages/work/src/report.ts]
related: ["[[docs/operations/coordinator-notes]]", "[[packages/api/README]]"]
---
# Answer how System is doing

1. Call `status` (`system status`).
2. Read the first page of the project's [`HANDOFF.md`](coordinator-notes.md#the-notes), its `## Asked of the operator` and `TODO.yml`.

Answer in the operator's language and time zone, in at most about 120 words: what waits for them, whether the Host is well, what runs, what failed and why, what comes next. Name what you could not read. The live state wins over a note.

**Reading for an answer submits, changes and merges nothing**, except a line just shown to be wrong, when you own it or it is on the first page. What `todo.unlisted` names goes into the `works` or `pulls` of an item, by [`todo_change` or `todo_add`](coordinator-notes.md#change-the-list).

## Read `status`

| It says | It means |
| --- | --- |
| A failure group with `lastAt` before `host.servingSince` | It last happened before the Host started: neither a present fault nor known to be repaired |
| `unknown` | System cannot tell. Not that nothing is open or waits |
| `signedOutSince` | It stays after a new sign-in until an Attempt or quota probe succeeds |
| `omitted` above 0 | Something was cut: read `work_list`, `worker_list` or `host_status` |
| `omittedNotDone` above 0 | The open work shown is not whole: [`todo_list`](../../packages/api/docs/work-list.md#read-the-whole-list) gives it |

The rest: [the status](../../packages/api/docs/status.md).

## Read the work report

```sh
system work report [--since <time>] [--until <time>]     # MCP: work_report
```

It covers the Works admitted in the period, or all. A bound is [a date, or a time with its zone](../../packages/api/docs/call-an-operation.md#names).

- The Works, by end, cause and Workflow: `works`, `failures`, `criteria`, `workflows`.
- The pull requests and their cost: `pullRequests`, `acceptedOutcomes`, `timeToMerge`.
- The Accounts, their unused quota, and the share of each Project: `workers`, `weeks`, `projects`.
- The Schedules: `schedules`, `scheduleDuration`, `dueTimes`.
- Two labels of [replays](submit-and-follow.md#run-a-recorded-task-again) compared: `replays`.

[What each part counts](../../packages/api/docs/report.md). Operator acts are not in it: a Coordinator counts them at each release.
