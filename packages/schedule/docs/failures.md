---
summary: What `reason` and `trouble` of a Schedule mean, and how a past period is judged
covers: [packages/schedule/src/index.ts]
related: ["[[packages/schedule/docs/a-firing]]", "[[packages/schedule/docs/after-a-restart]]", "[[packages/api/README]]", "[[docs/operations/execution-and-portability]]"]
---
# Failures

Part of [schedule](../README.md). `host.status.schedules` gives each Schedule's `reason` and `trouble`. Both survive a restart. What to do for each: [Read its status](../../../docs/operations/execution-and-portability.md#read-its-status).

## Reason

| It tells | It ends |
| --- | --- |
| Why no Firing was admitted | When a Firing is admitted; not when `at` or the file is corrected |
| Why the next time is not known | When the calendar answers |
| Which entries the last Firing passed over | When a later Firing reads the directory again |
| That the state cannot be written | When a write succeeds; it is tried every second |
| That the state file cannot be read | When the file is [repaired and the row starts again](after-a-restart.md#a-refused-state-file) |

## Trouble

| Kind | It means | It ends |
| --- | --- | --- |
| `overrun` | Two or more due times in a row were skipped while `work` ran | With the next admitted Firing |
| `missed` | A Firing was more than a minute late, for a time that passed before the Host served | With the next Firing admitted on time, not a retry |
| `failing` | A Question's Work failed, and its retry failed or was refused; a cancelled Work does not count. `count` is how many Questions in a row | When the Work of any Question succeeds |

## Due times without a Firing

Trouble clears, so the state file also keeps a record. `system work report --since <time> --until <time>` gives it as gaps under [`dueTimes`](../../api/docs/report.md#schedules):

| Kind | The due times it covers |
| --- | --- |
| `missed` | Passed while no Host served the Schedule |
| `overrun` | Skipped while `work` ran, also a single one |
| `refused` | No Question could be read, or admission refused it |
| `uncertain` | Got no receipt at once. A Work may exist |
| `calendar` | Passed while the calendar could not be read |
| `delayed` | Passed while an earlier turn was not finished, or the state could not be written |
| `idle` | Passed while no turn ran for a minute or more, as when the machine slept |
| `dropped` | Belonged to a cadence, a Schedule or a time zone that was changed or removed first |

`unreported` counts due times with neither a gap nor a Work. The report says `unknown` with the reason, never 0, when it cannot tell, as for a period that begins before the record does.

The record keeps 31 days and at most 1,000 gaps, and starts anew when the state file is lost.
