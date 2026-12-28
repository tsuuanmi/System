---
summary: Which expressions `at` may hold, how the next time is found, and what a change of the clock or the time zone does
covers: [packages/schedule/src/calendar.ts]
related: ["[[packages/schedule/docs/a-firing]]", "[[packages/schedule/docs/due-times]]"]
---
# The calendar

Part of [schedule](../README.md). Code: `src/calendar.ts`. `at` is read in the machine's time zone. The next time is asked for at the first start, after a due time and when the clock, the zone or `at` changed, not at each turn.

## On Linux

Only `systemd-analyze calendar <at>` says when it elapses next, so `at` is any systemd calendar expression. The command has 10 seconds. Only the times it gives in UTC are read.

## On macOS

There is no systemd, so the row computes the times, with the zone rules of Node's own data. It reads only `[weekdays] year-month-day hour:minute:second`:

- each of the six fields is `*`, or a list with commas of numbers, ranges `a..b` and steps `a/n`;
- the weekdays, when given, are a list of names and ranges such as `Mon..Fri`.

Any other form, a shorthand such as `daily` or a time zone included, is the Schedule's `reason`, which names the expression and what is wrong.

The times are those of systemd 255, and at daylight saving changes those of systemd 245; another release can differ there.

- A step or a listed day ends with its field: `0/5` in the hours gives 20:00 and then 00:00. Releases of systemd up to 262 can leave out the first value of the next month or year.
- A time that daylight saving skips is read as the one after the change, and the search goes on from there. So `2:30:00` has no time on that day.
- A repeated time is taken once: the first, unless the search begins after the clock was set back.

## When the clock or the zone changes

With each next time the row stores when and in which zone it was asked for. The zone is the one `TZ` names, else a digest of `/etc/localtime` or of the file `TZ` names, so new rules for the same zone are a change too. Each turn compares, also the first one after a restart, before a due time fires.

**The clock reads a minute or more before the last lookup**, as when it ran ahead and was corrected. The calendar is asked again from now, and the stored time stays until it has answered.

- A due time that fired under the wrong clock, or before the clock went behind for a while, can fire once more, and a new Schedule can fire for a time shortly before it was declared.
- Two times are never asked: one that passes while the Host is down, when a clock that ran ahead is corrected before the Host starts again, and one within a step back of less than a minute.

**The zone is another one.** The calendar is asked again, and the old zone's time does not fire.

- While the calendar gives no answer nothing fires, and `reason` says why, until it answers or the old zone is back.
- A time that had already passed in the new zone when the change was seen is recorded as `dropped`.
- When the old zone's time has passed too, as with a Host that was down over both, the first time of the new zone since the lookup fires late, once. If that one is still ahead, nothing fires late. The old zone's time is then in a gap.

A stored time without a lookup that fits it, as an earlier release leaves one, is kept until it is due, whatever the clock and the zone do.
