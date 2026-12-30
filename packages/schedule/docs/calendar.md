---
summary: Which expressions `at` may hold, how the next time is found, and what a change of the time zone or the clock does
covers: [packages/schedule/src/calendar.ts]
related: ["[[packages/schedule/docs/a-firing]]", "[[packages/schedule/docs/failures]]"]
---
# The calendar

Part of [schedule](../README.md). `at` is read in the machine's time zone.

## On each operating system

| System | Who computes | What `at` may be |
| --- | --- | --- |
| Linux | Only `systemd-analyze calendar <at>`, which has 10 seconds. The row creates no systemd units | Any systemd calendar expression |
| macOS | The row itself, as systemd would | `[weekdays] year-month-day hour:minute:second` |

In the form for macOS each of the six fields is `*`, or a list with commas of numbers, ranges `a..b` and steps `a/n`. The weekdays are a list of names and ranges such as `Mon..Fri`. A shorthand such as `daily` or a time zone is refused. A time that daylight saving skips has no Firing on that day there.

## When the zone or the clock changes

**The zone is another one.** The calendar is asked again, and the old zone's time does not fire. A time that had already passed in the new zone is recorded as `dropped`. When the old zone's time has passed too, as after a Host that was down, the first time of the new zone fires late, once.

**The clock was wrong.** Nothing is asked again when it is corrected: a next time found under a clock that ran ahead stays. The Schedule waits for it, unless its [state file](after-a-restart.md) is corrected by hand.
