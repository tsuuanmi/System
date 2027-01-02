---
summary: Which files are Questions, and what an edit of the settings changes
covers: [packages/schedule/src/index.ts, packages/api/src/questions.ts]
---
# A Firing

## Questions

They are in `<Host home>/projects/<project>/schedules/<name>/`. **An entry is a Question when its name ends in `.yml` and it is a file, or a link to one, that holds a YAML map with a `title` that is text and not blank.** Any other `.yml` entry is refused; an entry without that ending is ignored. Admission checks the rest of the Task.

Each Firing reads all files afresh and asks the first by filename after the last admitted one, starting again after the last. It passes over a refused entry; the `reason` names its path and fault.

The request of a Firing is made once, with the Task and the [Topic that the name of the file gives](../../api/docs/schedules.md#change-a-question). It is sent again as it was stored, also when it is asked once more after a failure and the file is another one by then.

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
