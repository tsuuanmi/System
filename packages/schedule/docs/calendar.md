---
summary: Which expressions `at` may hold on macOS
covers: [packages/schedule/src/calendar.ts]
related: ["[[packages/schedule/docs/a-firing]]", "[[packages/schedule/docs/failures]]"]
---
# The calendar

Part of [schedule](../README.md).

## On macOS

On macOS `at` is `[weekdays] year-month-day hour:minute:second`, and the row computes it itself, as systemd would.

In the form for macOS each of the six fields is `*`, or a list with commas of numbers, ranges `a..b` and steps `a/n`. The weekdays are a list of names and ranges such as `Mon..Fri`. A shorthand such as `daily` or a time zone is refused. A time that daylight saving skips has no Firing on that day there.
