---
summary: What is recorded of the due times that made no Firing on time, and how the report counts a period
covers: [packages/schedule/src/index.ts]
related: ["[[packages/schedule/docs/failures]]", "[[packages/schedule/docs/after-a-restart]]", "[[packages/api/README]]"]
---
# Due times

Part of [schedule](../README.md). Code: `src/index.ts`. The state file keeps what became of each due time that made no Firing on time, so a past period can be judged. `system work report --since <time> --until <time>` gives it under [`dueTimes`](../../api/docs/report-schedules.md).

A gap has a `kind`, `since` and `until` (UTC) and covers every due time from the one through the other.

| Kind | The due times it covers |
| --- | --- |
| `missed` | Passed while no Host served the Schedule, with the one that fired late for them |
| `overrun` | Skipped while `work` ran; `count` says how many. One skip is recorded, though it is no trouble |
| `refused` | Admitted no Work: the Question could not be read, or admission refused it |
| `uncertain` | Got no receipt at once, or a kill cut the admission off and the cadence was changed or the Schedule removed before the request was sent again. A Work may exist |
| `calendar` | Passed while the calendar could not be read |
| `delayed` | Passed while the Host served and an earlier turn was not finished, or the state could not be written |
| `idle` | Passed while no turn ran for a minute or more: the machine slept, the Host stood still or the clock was set forward |
| `dropped` | Were due under a cadence that was changed, in a Schedule that was removed, or in a new time zone before its change was seen, and have no Work, nor a request that may have made one |

A span with several reasons is one gap for each; a part of less than a minute joins its neighbour. It is recorded once the calendar gives the next time, also when an edit made the row anew meanwhile and `at` stayed.

## How a period is counted

For each state file, a removed Schedule's included, the report asks the calendar for the due times of each cadence in the period. `unreported` counts those with neither a gap nor a first Work admitted between that due time and the next. Due times before a Schedule existed, after its removal or under another cadence are not counted. It shows the newest 100 gaps; `gapsOmitted` counts the rest.

It says `unknown` with the reason, never 0, when

- the period starts at or before the start of the record;
- the state file or the calendar cannot be read;
- a removed Schedule's file has no usable record or could not be written;
- a due time has waited a minute or more to be settled;
- the period holds more than 100,000 due times.

When the directory `schedules` cannot be listed, one entry named `(removed Schedules)` is unknown, and the rest of the report stands.

## Limits of the record

- A cadence of less than a minute can lose a due time without a record. It is then counted as unreported.
- When a gap is added, those that ended more than 31 days before go, and the oldest beyond 1,000. The start of the record moves past them.
- The record starts when this Host first reads the state file, if the file has none, was last written by a release that keeps none, or is lost while its first Work exists.
- A Schedule added again starts a new cadence. The time without it is in no gap.
- An expression for which the calendar never gave a time, as a mistyped one, leaves only a `dropped` gap. No due times are counted for it.
