---
summary: What a cost of 0 and each class of failure mean in `work.report`, when a Question has ended, and what Accounts lost of a week
covers: [packages/work/src/report.ts, packages/work/src/readings.ts, packages/schedule/src/index.ts]
related: ["[[packages/work/README]]", "[[packages/schedule/README]]"]
---
# The report

Part of [api](../README.md). `work.report` is computed when asked, from the Work records, the git host and the kept [quota readings](../../work/docs/accounts.md#when-it-is-asked). It is not stored.

## Cost

A figure that a Runtime did not report is not guessed: `attemptsWithoutUsage` and `attemptsWithoutCost` count those Attempts. **A `costUsd` of 0 beside an `attemptsWithoutCost` above 0 is a cost not reported, not a free run.** Website Accounts report no tokens.

## Classes of failures

| Class | Meaning |
| --- | --- |
| `criterion-not-met`, `check-failed`, `check-no-verdict` | As named |
| `attempt-lost` | The last Attempt of the failed step was `lost` |
| `no-worker` | A Worker step is still pending: no Worker could take it, the Work's own branch was already there, or the Host could not carry out the move |
| `branch-not-made` | The steps succeeded, and no branch or no candidate was made |
| `other` | With its reason |

## Schedules

A Question is its first Work and, when that failed, one retry. It has ended when the first Work succeeded or was cancelled, or failed and its retry ended; a failed one without a retry ends once a later Firing has a first Work.

## Weeks

`weeks` has one entry for each Account and each weekly quota window that ended in the period. `lost` is what was left at the reset, in points: 100 less `percentUsed`, of the last reading before it. In its place stands:

- `unknown`: that reading is more than 6 hours older than the reset, or no week of the Account is known;
- `resetEarlyBy`: a reading at this time showed that the week was reset early. A reset less than an hour early can look on time.

## What it cannot know

- Whether the result of a Work without a pull request was used. For a `research` result, see its [mark](../../research/docs/results.md#the-mark).
- A week with no reading, or older than the 90 days that readings are kept: it is not listed.
- What one Attempt cost of a quota, and what was used after the last reading.
