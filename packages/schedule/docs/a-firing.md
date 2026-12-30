---
summary: Which files are Questions, and what an edit of the settings changes
covers: [packages/schedule/src/index.ts, packages/api/src/questions.ts]
related: ["[[packages/schedule/docs/after-a-restart]]", "[[packages/schedule/docs/failures]]", "[[packages/reports/README]]"]
---
# A Firing

Part of [schedule](../README.md).

## Questions

They are in `<Host home>/projects/<project>/schedules/<name>/`. **An entry is a Question when its name ends in `.yml` and it is a file, or a link to one, that holds a YAML map with a `title` that is text and not blank.** Any other `.yml` entry is refused; an entry without that ending is ignored. A file that holds `round` is refused when the Schedule has its own. Admission checks the rest of the Task.

Each Firing reads all files afresh and asks the first by filename after the last admitted one, starting again after the last. It passes over a refused entry; the `reason` names its path and fault. When no Question is left, nothing is admitted.

## An edit of the settings

| Edit | What it does |
| --- | --- |
| `at` | The stored time goes without a Firing. Position, last Work and pending request stay |
| `project` | Nothing more is sent to the old Project, a retry included. A pending request that already admitted a Work keeps it; any other is dropped with a `reason` |
| Removed | Its state file stays |
| Added again under its name | It goes on where it was, and a stored time that is past fires once |

To start over, use a new name.
