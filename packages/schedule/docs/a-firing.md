---
summary: Which files are Questions, what happens from a due time to a Work and its one retry, and what an edit of the settings changes
covers: [packages/schedule/src/index.ts, packages/api/src/questions.ts]
related: ["[[packages/schedule/docs/after-a-restart]]", "[[packages/schedule/docs/failures]]", "[[packages/reports/README]]"]
---
# A Firing

Part of [schedule](../README.md). Each Schedule takes a turn every second:

1. Write what an earlier turn could not write. If that fails, the turn ends.
2. Send a request without a certain receipt again. No new Question is asked until it has an answer.
3. Submit the request of a failed last Work once more.
4. Ask the [calendar](calendar.md) when the next time is not known, or the clock or zone changed.
5. At the due time ask the next Question, or skip the time while the last Work, a retry included, still runs.

A new Schedule waits for its first time.

## Questions

They are in `<Host home>/projects/<project>/schedules/<name>/`. **An entry is a Question when its name ends in `.yml` and it is a file, or a link to one, that holds a YAML map with a `title` that is text and not blank.** Any other `.yml` entry is refused; an entry without that ending is ignored. A file that holds `round` is refused when the Schedule has its own. Admission checks the rest of the Task.

Each Firing reads all files afresh and asks the first by filename after the last admitted one, starting again after the last. It passes over a refused entry; the `reason` names its path and fault. When no Question is left, nothing is admitted.

## The request

It is written to the state file, then submitted under the key `schedule/<name>/<firing>`; `<firing>` counts from 0.

| Answer | What follows |
| --- | --- |
| A receipt | The Work is the last one, and the position moves on |
| A refusal | The request is dropped and **the position stays**: the next Firing asks the same Question |
| None that is certain | The same request is sent again under the same key, so it finds the Work it may have made |

After an uncertain receipt or a failed calendar lookup the next try waits a minute.

## The retry

A failed Work is submitted once more at once, with the same Task, under `schedule/<name>/<firing>/retry`. When that fails too or is refused, the next Firing asks the next Question. A [cancelled](../../work/docs/after-a-restart.md#cancel-a-work) Work is not submitted again.

## An edit of the settings

| Edit | What it does |
| --- | --- |
| `at` | The stored time goes without a Firing. Position, last Work and pending request stay |
| `project` | Nothing more is sent to the old Project, a retry included. A pending request that already admitted a Work keeps it; any other is dropped with a `reason` |
| `paused: true` | The stored time goes without a Firing. A failed last Work is not asked again, and trouble and `reason` go. Of a pending request the Work stays when one was admitted; else the request is dropped and its Question is asked again later |
| `paused` taken out | It waits for the next time of `at`. Position and last Work stay |
| Removed | Its state file stays |
| Added again under its name | It goes on where it was, and a stored time that is past fires once |

To start over, use a new name.
