---
summary: Which part of the report over a period answers which question
covers: [packages/work/src/report.ts]
related: ["[[packages/api/README]]", "[[docs/operations/submit-and-follow]]"]
---
# Read the work report

```sh
system work report [--since <time>] [--until <time>]     # MCP: work_report
```

It gives one JSON object for the Works admitted in a period; without bounds, for every Work the Host holds. A bound is [a date, or a time with its zone](../../packages/api/docs/call-an-operation.md#names).

| Question | Part |
| --- | --- |
| How did the Works end, and why did they fail? | `works`, `failures`, `criteria` |
| What does one Workflow take beside another? | `workflows` |
| What became of the pull requests, and what did the merged ones cost? | `pullRequests`, `acceptedOutcomes`, `timeToMerge` |
| Which Accounts carry the work, and which lose quota unused at the reset of a week? | `workers`, `weeks` |
| Did the Schedules answer, and on time? | `schedules`, `scheduleDuration`, `dueTimes` |
| Does one Project take the Slots and Accounts of another? | `projects` |
| How do two labels of [replays](submit-and-follow.md#run-a-recorded-task-again) compare? | `replays` |

What each part counts, and what the report cannot know, is in [The report](../../packages/api/docs/report.md). Operator acts are not in it: a Coordinator counts them at each release.
