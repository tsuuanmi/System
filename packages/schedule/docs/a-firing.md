---
summary: What happens from a due time to its Work and its one retry, and what an edit of the settings changes in it
covers: [packages/schedule/src/index.ts]
related: ["[[packages/schedule/docs/questions]]", "[[packages/schedule/docs/after-a-restart]]", "[[packages/schedule/docs/failures]]"]
---
# A Firing

Part of [schedule](../README.md). Code: `src/index.ts`. Each Schedule takes a turn every second, and a slow one delays no other. In one turn, in this order:

1. What an earlier turn could not write is written. If that fails, the turn ends.
2. A request without a certain receipt is sent again. No new Question is asked until it has an answer.
3. When the last Work failed, its request is submitted once more.
4. When the clock or the zone changed, the [calendar is asked again](calendar.md#when-the-clock-or-the-zone-changes).
5. When the due time has come, the next [Question](questions.md) is asked, or the time is skipped because the last Work, a retry included, still runs.
6. When the next time is not known, the calendar is asked for it.

A new Schedule waits for its first time. What a restart does: [After a restart](after-a-restart.md#what-the-next-start-does).

## The request

It is written to the state file, then submitted under the key `schedule/<name>/<firing>`; `<firing>` counts from 0.

| Answer | What follows |
| --- | --- |
| A receipt | The Work is the last one, and the position moves on |
| A refusal | The request is dropped and the position stays. The next Firing reads the Question again |
| None that is certain | The same request is sent again under the same key, so it finds the Work it may have made |

The write that keeps the answer also takes the due time away, so no due time is handled twice after a kill.

## The retry

A failed Work is submitted once more at once, with the same Task, under `schedule/<name>/<firing>/retry`; a failure while the Host was down, at its start. Then it ends: when the retry fails too or is refused, the next Firing asks the next Question. A retry without a certain receipt is sent again as above. A Work that was [cancelled](../../work/docs/cancel-a-work.md) is not submitted again.

## Waits

After a failed calendar lookup or an admission without a certain receipt, the next try comes no sooner than a minute later. The wait goes by a clock that only goes forward, so setting the machine's clock does not change it. It is kept in memory: a restart tries at once.

## An edit of the settings

| Edit | What it does |
| --- | --- |
| `at` | The stored time goes without a Firing, and the new expression is asked. Position, last Work and pending request stay |
| `project` | Nothing more is sent to the old Project, a retry included. A pending request that already admitted a Work takes it as its receipt; any other is dropped with a `reason`, and the next Firing asks in the new Project |
| Removed | Its state file stays, with the end of its cadence written into it |
| Added again under its name | It goes on where it was, and a stored time that is past fires once |

To start over, use a new name: an existing one goes on after [the Works it has](after-a-restart.md#when-the-state-file-is-lost).
