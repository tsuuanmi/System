---
summary: A program on a timer that turns research results into one report for each Topic and keeps the Questions
---
# Turn research results into a report

This loop is a program of the operator's own, on a timer beside the Host: **this repository ships none**. One pass:

1. **Submit** one [`investigate`](ask-for-research.md) Work for each Topic with new results, at most one a Topic a day, with at most 12 of them and the present report in `context`. It asks for the whole report again, of 700 to 1,200 words, when a result changes a fact, a conclusion or an open question, and else for the answer that it stays. The Task says to read no file: the Worker has a checkout. These and the Project's Memory go to the provider of the Account that answers. Make the key from the Topic and the results.
2. **Check** by program the form, the lengths, and that every address in the report stands in a result. Ask once more, under a new key, for a refused answer; then leave it out and say so.
<<<<<<< HEAD
3. **Write** the report to `<Host home>/projects/<project>/learning/<topic>.yml` by a rename, in [the form the dashboard reads](../../packages/ui/docs/files-of-learning.md). In `answers` name the Works whose answers belong to the Topic. At its end each pass writes `looked`, when it looked for new results, and `next`, when the following pass does, also into the file of a report that stayed. The Host reads it only for [`project.list`](../../packages/api/docs/projects-and-topics.md#see-them), and never writes over it.
=======
3. **Write** the report to `<Host home>/projects/<project>/learning/<topic>.yml` by a rename, in [the form the dashboard reads](../../packages/ui/src/learning.ts), its `note` in [these forms](#the-forms-of-a-note). In `answers` name the Works whose answers belong to the Topic. The Host reads it only for `project.list`, and never writes over it.
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8

The Topics may be of more than one Project; those of a Project whose reports go to no other machine stay on this one. A report is no proof.

## The forms of a note

| Part | Its form |
| --- | --- |
| The box at the top | A callout at the beginning, `> [!summary] Conclusion`, with its lines after `>`. Else what stands under the first heading, or before it |
| A heading | `##` and `###` are in the contents, deeper ones are not. `#` counts as `##` |
| A table | Any number of columns; a wide one scrolls in its frame |
| A footnote | `[^1]` in the text, and a line `[^1]: [title](https address), opened 2026-12-29`. The words before the day may be in any language |

A footnote of another form shows its text and its link as they stand. The numbers follow the order of the lines of the footnotes. A backslash before a sign of punctuation is not shown, except in code: `\$` reads "$", also in an answer.

## What it may do by itself

**Ask the operator before the loop starts,** for each Schedule, naming these steps and limits. [Reports on another machine](private-data.md#bring-notes-to-that-machine) are a question of their own.

- **Rest a Question** after two answers that do not differ, until a written day, at most 30 days ahead. The program wakes it, not the Host.
- **Add a follow-up**: one narrower Question, once a Question; at most 2 a call and 6 a day.
- Keep at least 4 and at most 20 Questions active.
- **Ask first**, at most three at a time, for a new subject, a rewritten Question or stopping one for good.

A rest is a move into `retired/` of the Schedule's directory. Each step is one commit in the [repository of the Host home](keep-the-host-home-in-git.md).

## Turn it off, or take a step back

Stop its timer, with systemd by `systemctl --user disable --now <timer>`. Where another machine fetches the reports, stop the job there too. The Schedule [goes on asking](execution-and-portability.md#pause-or-remove-it), and a resting Question stays so. To undo a rest, wake the Question; to undo a follow-up, let it [rest](../../packages/api/docs/schedules.md#change-a-question); or `git revert` the step's commit.
