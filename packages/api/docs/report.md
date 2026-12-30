---
summary: What each part of `work.report` counts, why Works failed, how each Schedule did, and what Accounts lost of a week
covers: [packages/work/src/report.ts, packages/work/src/readings.ts, packages/schedule/src/index.ts]
related: ["[[packages/work/README]]", "[[packages/schedule/README]]"]
---
# The report

Part of [api](../README.md). `work.report` is computed when asked, from the Work records, the git host and the kept [quota readings](../../work/docs/accounts.md#when-it-is-asked). It is not stored.

- **Period.** A Work is in it when it was admitted at or after `since` and before `until`.
- **Group.** A pull request, the Work that opened it and each repair that names that Work, whenever admitted. A group is in the period by the Work that opened it.

| Part | What it gives |
| --- | --- |
| `works` | How many, by Workflow and by status |
| `workflows`, `projects` | The Worker Attempts of each, failed ones and repairs included |
| `pullRequests` | The groups by the state of their pull request; `unknown` where the git host did not tell |
| `acceptedOutcomes`, `timeToMerge` | The merged groups, with the tokens, cost and Worker time of all their Attempts; and the time from the first admission to the merge |
| `criteria` | Of the first Works from a commit: how many criteria the last report `declared` and called `met`. **The Workers' own statement, not a Verdict** |
| `failures` | The failed Works by [class](#classes-of-failures), with their IDs |
| `workers` | The Attempts of each Worker by how they ended |
| `schedules`, `scheduleDuration`, `dueTimes` | [How each Schedule did](#schedules) |
| `replays` | The [replays](../../../.agents/replay/README.md) by label. They are in no other figure |
| `weeks` | [What each Account lost of a week](#weeks) |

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

`schedules` has one entry for each Schedule. A Question is its first Work and, when that failed, one retry.

| Part | Counts |
| --- | --- |
| `questionsEnded` | First Works that succeeded, were cancelled, or failed and have a retry that ended. A failed one without a retry has ended once a later Firing has a first Work |
| `firstFailures` | Of those, the failed first Works |
| `unanswered` | Of those, the ones whose retry failed or never existed |
| `cancelled` | Questions that somebody ended, by the first Work or its retry |
| `pendingQuestions`, `failedPendingQuestions` | The other first Works, and the failed ones among them |
| `failures`, `otherSteps` | The failed Works by [class](#classes-of-failures); those of class `other` by step |
| `duration` | One summary of the times from admission to the recorded end. Each first Work and each retry that ended counts as one. `scheduleDuration` pools all |

### Due times

`dueTimes` has one entry for each Schedule the Host has or had, by the [calendar](../../schedule/docs/calendar.md).

| Part | What it gives |
| --- | --- |
| `due` | The due times in the period up to now |
| `unreported` | Those with neither a Work nor a record; the first twenty in `unreportedAt` |
| `gaps` | The newest 100 missed or skipped ones, with `kind`, `since`, `until` and `message`; `gapsOmitted` counts the rest ([what is recorded](../../schedule/docs/failures.md#due-times-without-a-firing)) |
| `unknown` | In place of the counts, why they cannot be told, as for a period that starts before the record |

## Weeks

`weeks` has one entry for each Account and each weekly quota window that ended in the period. `lost` is what was left at the reset, in points: 100 less `percentUsed`, of the last reading before it. In its place stands:

- `unknown`: that reading is more than 6 hours older than the reset, or no week of the Account is known;
- `resetEarlyBy`: a reading at this time showed that the week was reset early. A reset less than an hour early can look on time.

## Long lists

`failures` and `pullRequests.unknown` are each cut to 64 KiB, and the `reason` of the last entry then says how many are left out. To see them, ask for shorter periods. Every count is over all.

## What it cannot know

- Whether the result of a Work without a pull request was used. For a `research` result, see its [mark](../../research/docs/results.md#the-mark).
- A week with no reading, or older than the 90 days that readings are kept: it is not listed.
- What one Attempt cost of a quota, and what was used after the last reading.
