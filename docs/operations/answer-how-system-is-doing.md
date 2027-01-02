---
summary: Answer the operator's "How is System doing?", and read `status` and the report over a period
covers: [packages/work/src/report.ts]
---
# Answer how System is doing

1. Call `status` (`system status`). `operator.asked` has the [open questions](list-of-the-work.md#ask-the-operator), the longest waiting first.
2. Read the first page of the project's [`handoff.md`](coordinator-notes.md#the-notes).

Answer in the operator's language and time zone, in at most about 120 words: what waits for them, whether the Host is well, what runs, what failed and why, what comes next. Name what you could not read.

**Reading for an answer submits, changes and merges nothing**, except a line just shown to be wrong, when you own it or it is on the first page. What `todo.unlisted` names, Works of no item and no topic, goes into the `works` or `pulls` of an item, by [`todo_change` or `todo_add`](list-of-the-work.md#change-the-list). A Work whose record names an item that was removed joins no other: add that id again.

## Read `status`

`host.healthCheck` comes from [`health-check.json`](../../packages/host/docs/host-home.md); where something is cut, read `work_list`, `worker_list`, `host_status` or `todo_list`; and `unknown` means that System cannot tell, not that nothing is open or waits. `merge` of an open pull request is what the last run of the merge program [said of it](../../packages/merge/docs/what-a-run-does.md#what-it-prints): what changed since then without a new head is not in it.

## Read the work report

```sh
system work report [--since <time>] [--until <time>]     # MCP: work_report
```

It covers the Works admitted in the period, or all; a bound is a date, or a time with its zone. Operator acts are not in it: a Coordinator counts them at each release.

| It says | It means |
| --- | --- |
| `inputTokens`, `outputTokens`, `costUsd` | Sums of what is known. A running or a lost Attempt tells none of them, and some CLIs and every website tell no cost |
| `durationMs` | The sum of how long each Attempt ran, as its Runtime reported it. Where the Runtime gave no duration, it is the time from the start to the end that the Host recorded; an Attempt cancelled on a machine that did not answer ends there when the Host stopped waiting for the answer, and can have run on. A running Attempt has no end yet, of a lost one the Host knows only when it was found lost, and a clock that was set back can put the end before the start: none of these adds any time |
| `attemptsWithoutUsage` | How many of `attempts` did not tell both their input and their output tokens. A part that one told is in its sum |
| `attemptsWithoutCost`, `attemptsWithoutDuration` | How many of `attempts` are not in that sum |
| The failure class `criterion-blocked` | The Worker of the failed step called a criterion blocked, also where it called another unmet: read the Task first, which may ask for what cannot be done |
| `criterion-not-met` | It called a criterion unmet and none blocked |
| In `dueTimes`, a gap `resting` | No fault: a Schedule asked nothing, because [the direction of each Question holds](../../packages/schedule/docs/a-firing.md#when-a-direction-holds). These due times are in `due` and not in `unreported` |

Which CLI an Attempt ran is in `work show`: its `model` and, where it is known, its `cliVersion`.
