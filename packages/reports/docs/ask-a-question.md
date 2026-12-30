---
summary: When a Question is asked or held back, which Question a result belongs to, and why one is not written
covers: [packages/reports/src/index.ts]
related: ["[[packages/schedule/README]]", "[[packages/research/README]]"]
---
# Ask a Question

Part of [reports](../README.md). The Questions are the `research` Tasks in `<Host home>/projects/<project>/schedules/<schedule>/`, by [the rule of `schedule`](../../schedule/docs/a-firing.md#questions). A Schedule of that name asks from the same directory in turn, but need not exist.

A file `<topic>--<question>.yml`, both in lowercase letters, digits and single hyphens, belongs to that Topic: a new file adds a Question, and a Topic with it. Any other name belongs to the Topic named as the Schedule.

## Asked once

A Question is submitted when no `research` Work of the Project was given its present Task, by this command, a Schedule or a person.

- A change to the Task asks again. A change to a comment in the file does not, nor does a `round` in the Task of a stored Work.
- A failed or cancelled Question is not asked again: each run names it, until there is a later Work, the Task changes or the Question rests.
- While the Task of one `research` Work of a Project cannot be read, nothing is asked for that Project, because that Work may have asked any Question.

## Put a Question to rest

Files in the directory's `retired/` are Questions [at rest](../../../.agents/skills/research/schedules.md). None is ever asked. A result the repository lacks is still carried, [unless it is in doubt](#why-a-result-is-not-written). A Question moved during a run is at rest from the next one on.

## Match a result to its Question

A succeeded `research` Work of the Project belongs to the Question whose `title` its Task has. A replay is no result. When another file takes the title over, the result is carried once more, to that file's Topic.

So give each Question its own title. Of two active files with one title the second is named, not asked and not carried. Of an active and a resting one the active has the results; of two at rest neither gets them.

## Why a result is not written

Each is named with its Work in each run, but a Work submitted by hand whose title no file has is not.

| Cause | What ends it |
| --- | --- |
| It cannot be read | It can be read |
| No file of the Project's entries has its title any more | Give a file the title: one in `retired/` takes the result and is never asked. Or mark the result as handled with [`research.change`](../../research/docs/results.md#the-mark) |
| Its Question rests, and another resting file has the title | Retitle or remove one of the files |
| Its Question rests, and another file gives the same place for its answers | Rename or remove one of the files |
| Its Question rests, and an entry, a directory or an active file that could have the title or the place cannot be read | Repair it |

## Two entries

Two entries may name one directory of Questions, or share a Topic's files. Refused by name are:

- **An entry that shares only one of `page` and `reports`** with an earlier one of the same `project`, `schedule`, `repository` and `directory`. Share both or neither.
- **A Question with the place of an earlier one**: the same Topic and Question by its file name, in the same repository and `directory`, with the same `page` or `reports`, whatever the `base`. It would overwrite that one's answers.

An earlier entry that is refused or cannot be read still holds its place: a later one with the same repository, `directory` and `page` or `reports` is held back too.
