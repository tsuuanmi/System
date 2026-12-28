---
summary: What `reason` and each `trouble` of a Schedule in `host.status` mean, and when they end
related: ["[[packages/schedule/docs/a-firing]]", "[[packages/schedule/docs/due-times]]", "[[docs/operations/execution-and-portability]]"]
---
# Failures

Part of [schedule](../README.md). Code: `src/index.ts`. What to do for each: [Schedule as a Coordinator](../../../docs/operations/execution-and-portability.md#schedule-as-a-coordinator).

`host.status.schedules` gives for each Schedule `name`, `nextAt` when known, `last` (`work`, `status`, `retry`) when a Work was admitted, `reason` and `trouble` when there are any. Trouble and reasons survive a restart, and belong to one Schedule only.

## Reason

| It tells | It ends |
| --- | --- |
| Why no Firing was admitted: the Question, the directory or the admission | When a Firing is admitted; not when `at` is edited or the file is corrected |
| Why the next time is not known | When the calendar answers |
| Which entries the last Firing passed over | When a later Firing reads the directory again |
| That the state cannot be written | When a write succeeds |
| That the state file cannot be read | When the file is repaired and the row starts again: [After a restart](after-a-restart.md#a-refused-state-file) |

A refused Question or admission is tried again at the next Firing. Other faults are tried again [after a wait](a-firing.md#waits), and writing every second; a state file that cannot be read is not.

## Trouble

Each item has `kind`, `since` (UTC), `message` (one line), `work` where one is meant, and `count` for `overrun` and `failing`.

| Kind | It means | It ends |
| --- | --- | --- |
| `overrun` | Two or more due times in a row were skipped while `work` ran. `since` is the first. One skip is no trouble | With the next admitted Firing |
| `missed` | A Firing was made more than one minute late, for a time that passed before the Host served. `since` is that time | With the next Firing that is admitted on time, not a retry |
| `failing` | A Question's Work failed, and its one retry failed or was refused. `count` is how many Questions in a row, `since` when the first was seen, `work` the latest failed Work | When the Work of any Question succeeds, a retry included |

- **`missed`** says nothing of a Firing delayed while the Host served, as behind an uncertain admission, also when an edit made the row anew meanwhile. A request that was pending at the start counts from when it is sent again, even if its Work was admitted before the Host ended. The missed times are not counted.
- **`failing`** counts no running retry, no cancelled Work and no failure in a Project the Schedule no longer names.

Trouble clears, so it says nothing of a past period: see [Due times](due-times.md).
