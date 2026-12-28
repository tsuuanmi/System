---
summary: Which Question and Topic a result belongs to, why a result is named and not written, and what two entries may share
covers: [packages/reports/src/index.ts]
related: ["[[packages/reports/docs/ask-a-question]]", "[[packages/reports/docs/files-it-writes]]", "[[packages/research/README]]"]
---
# Match a result to its Question

Part of [reports](../README.md). Code: `src/index.ts`. A succeeded `research` Work of the Project belongs to the Question whose `title` its Task has. A replay is no result. When the file that has the title is renamed to another Topic, or another file takes the title over, the result is carried once more, to that file's Topic.

## Two files with one title

| The files | What happens |
| --- | --- |
| Both active | The second is named, not asked and not carried, while a Schedule asks both. The order is that of the entries; in a directory, names that give a Topic come first |
| One active, one at rest | The active one has the results. Nothing is said of the other |
| Both at rest | Neither gets the result |

A file that cannot be read holds no title. So while the first of two is broken, or its directory cannot be listed, the second is asked and carried: this is accepted.

## Why a result is not written

Each is named with its Work in each run.

| Cause | Until |
| --- | --- |
| **It cannot be read.** An older one [is shown in its place](files-it-writes.md#which-result-is-shown) | It can be read |
| **No file of the Project's entries has its title any more**, as after a correction of the title | A file has the title: one in `retired/` takes the result and is never asked. Or [`research.change`](../../research/README.md#what-is-here) marks the result as handled. Or the `directory` of an entry of the Project holds it |
| **Its Question rests, and another resting file has the title** | One of the files is retitled or removed |
| **Its Question rests, and another file gives the same place for its answers**, as one of the same name can | One of the files is renamed or removed |
| **Its Question rests, and an entry, a directory or an active file cannot be read**, which could have the title or the place | It can be read |

A result of a resting Question is not named when the entry's `directory` already holds it, or when a newer result of the same day replaces it. One that only another entry's `directory` holds is still named, until one of the two files is removed. A closed pull request of the Topic's [series](branches.md) that holds the result in that `directory` ends the naming too, also for one whose title is gone.

## When a title is gone

- Only results that the command asked for are named. No operation gives the key of a Work, so this is read from the `topic` in `research.list`. So a result of a Schedule with the name of an entry's, or of one whose directory was removed, is named too. One whose Topic has the name of another directory in `schedules/` is not.
- Of several of one Topic, day and title only the newest is named, and none once that one is marked.
- While an entry of the Project, a directory of one or a file in it cannot be read, the run names that fault and says nothing of these results. An entry without a valid `project` counts for all Projects.
- Where the Host has no `research` row, one line says that this is not known.

## Two entries

Two entries may name one directory of Questions, to carry its results to two places. They may also share a Topic's files, each Question with its own part. Refused by name are:

- **An entry that shares only one of `page` and `reports`** with an earlier one of the same `project`, `schedule`, `repository` and `directory`. A result that either file holds counts as written, so the other file would stay without it. The earlier entry is carried. Share both or neither.
- **A Question with the place of an earlier one**: the same Topic and Question by its file name, in the same repository and `directory`, with the same `page` or `reports`, whatever the `base`. It would overwrite that one's answers, so it is not asked and not carried.

A file keeps its place also while it is refused or held back. While an entry is refused, or its directory cannot be listed, a later entry with the same repository, `directory` and `page` or `reports` is neither asked nor carried, and holds its place too. One line names it and the cause. A refused entry whose fields do not give these holds back nothing.
