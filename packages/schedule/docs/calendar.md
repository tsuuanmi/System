---
summary: Which expressions `at` may hold, how the next time is found, and what a change of the clock or the time zone does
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

## When the clock or the zone changes

**The clock went back a minute or more.** The calendar is asked again from now.

- A due time that fired under the wrong clock can fire once more, and a new Schedule can fire for a time shortly before it was declared.
- Two times are never asked: one that passes while the Host is down, when a clock that ran ahead is corrected before the start, and one within a step back of less than a minute.

**The zone is another one.** The calendar is asked again, and the old zone's time does not fire. A time that had already passed in the new zone is recorded as `dropped`. When the old zone's time has passed too, as after a Host that was down, the first time of the new zone fires late, once.
