---
summary: What the report counts of each Schedule - its Questions, failures and times, and the due times that were missed
covers: [packages/work/src/report.ts, packages/schedule/src/index.ts]
related: ["[[packages/api/docs/report]]", "[[packages/schedule/README]]"]
---
# The Schedules of the report

Part of [api](../README.md). Code: `schedulesOf` in `packages/work/src/report.ts`, and `history` in `packages/schedule/src/index.ts`. These are the parts `schedules`, `scheduleDuration` and `dueTimes` of [`work.report`](report.md).

## Questions

`schedules` has one entry for each Schedule name in the admission keys `schedule/<name>/<firing>`, the first Work of a Question, and `schedule/<name>/<firing>/retry`. Other keys and replays are left out.

| Part | Counts |
| --- | --- |
| `questionsEnded` | First Works of the period that succeeded or were cancelled, or failed and have a retry that ended. A failed one without a retry has ended too once a later Firing of the Schedule has a first Work. The retry and the later Firing count also outside the period |
| `firstFailures` | Of those, the failed first Works |
| `unanswered` | Of those, the ones whose retry failed or never existed |
| `cancelled` | First Works that were cancelled, or whose retry was. The latter are in `firstFailures` and not in `unanswered`: somebody ended the Question |
| `pendingQuestions` | The other first Works: running, or failed with a running retry or none |
| `failedPendingQuestions` | The failed ones among them, those with a refused retry, a changed Project or a removed Schedule included |
| `retries`, `running` | The retry Works admitted in the period; the running Works |
| `failures` | The failed Works, retries included, by [class](report.md#classes-of-failures) |
| `otherSteps` | Those of class `other`, by the ID of the failed step that ended the Work, or `(no failed step)`. The lanes a pool went on without are left out |
| `duration` | Admission to the recorded end, for first Works and retries each on its own. A later publication does not extend it |

`scheduleDuration` pools the times of all Schedule Works; it is no percentile of percentiles. The [Schedule case](../../schedule/README.md#the-schedule-case) measures with it.

## Due times

`dueTimes` has one entry for each Schedule the Host has or had, from its state file and the [calendar](../../schedule/README.md#time-and-state), which is systemd's on Linux only.

| Part | What it gives |
| --- | --- |
| `due` | The due times in the period up to now |
| `unreported` | Those with neither a Work nor a record, the first twenty in `unreportedAt` |
| `gaps` | Those that were missed or skipped, the newest 100, each with its `kind`, `since`, `until` and `message`; `gapsOmitted` counts the rest. The record goes back at least 31 days, or as far as the last 1,000 gaps reach ([what is recorded](../../schedule/README.md#the-record-of-due-times)) |
| `unknown` | In place of the counts, why they cannot be told, for example for a period that starts before the record. State files that cannot be listed give one such entry named `(removed Schedules)` |
