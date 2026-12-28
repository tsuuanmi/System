---
summary: Where the files of Questions are, which Topic a file name gives, and when a Question is asked, asked again or held back
covers: [packages/reports/src/index.ts]
related: ["[[packages/schedule/README]]", "[[packages/reports/docs/match-a-result]]"]
---
# Ask a Question

Part of [reports](../README.md). Code: `src/index.ts`. The [Questions](../../../GLOSSARY.md) are the `research` Tasks in `<Host home>/projects/<project>/schedules/<schedule>/`. A Schedule of that name asks from the same directory in turn, but need not exist. Which files are Questions is the rule of [`schedule`](../../schedule/docs/questions.md). A refused file is named with its reason. A link to a directory counts as another directory; a file that links reach by two paths is one file, of the first entry that has it.

## Name the file

| File name | Its results go to |
| --- | --- |
| `<topic>--<question>.yml`, both in lowercase letters, digits and single hyphens | That Topic. A new file adds a Question, and a Topic with it, with no other edit, so one Schedule can carry many Topics |
| Any other | The Topic named as the Schedule |

## Asked once

A Question is submitted when no `research` Work of the Project was given its present Task, by this command, a Schedule or a person.

- **Changed.** A change to the Task asks again. A change to a comment in the file does not, nor does a Schedule's `round`.
- **Repeated.** The key is `reports/<project>/<file>/<SHA-256 of the file>`, with `<schedule>--` before a file name that gives no Topic, so a repeated request finds the same Work.
- **Tried by hand first.** The files are read before the Works are listed, so a Question tried by hand and then added is not asked twice.
- **Failed.** Asking again later or after a failure is the Schedule's. When the newest Work of an active Question, by its title, failed or was cancelled, each run names it, until there is a later one, the Task changes or the Question rests.

**Nothing is asked on a guess.** While the Task of one `research` Work of a Project cannot be read, it may have asked any Question. So a run names it and asks nothing for the Project, but still carries the other results.

## Put a Question to rest

Files in the directory's `retired/` are Questions [at rest](../../../.agents/skills/research/schedules.md). None is ever asked. A result the repository lacks is still carried, also when its Work ended after the move, [unless it is in doubt](match-a-result.md#why-a-result-is-not-written).

- The files are read once, as a run begins: a Question moved later is at rest from the next run on.
- A missing `retired/` is nothing to say. One that cannot be listed, or a file in it that cannot be read, is named and holds back no active Question.
