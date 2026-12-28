---
summary: Pause, change, delete and put back a Schedule on the page, ask and rest a Question, and when nothing is written
covers: [packages/ui/src/schedules.ts, packages/ui/src/schedules-press.ts, packages/ui/src/questions.ts, packages/ui/src/page/script/press.js, packages/ui/src/page/script/schedule-dialog.js, packages/ui/src/page/script/question-form.js]
related: ["[[packages/schedule/README]]", "[[packages/ui/docs/research]]", "[[docs/operations/work-and-clients]]"]
---
# Change Schedules

Part of [ui](../README.md). It needs the setting `schedules`, or `--schedules` by hand. The dialog of a Schedule has:

| Press | What it does |
| --- | --- |
| Pause | Takes the entry out of the [settings](../../schedule/README.md#settings-and-questions) and keeps it, with "Take up again" |
| Change | Sets `at`, and `reports` (1 to 100) of a `research` Schedule. "Show the next times" checks it as the Host would read it here; "Save" writes what was checked |
| Delete | Asks once more, then keeps the entry like a paused one, with "Put back" |

**"Take up again" and "Put back" can ask at once:** when a stored time has passed, a request is still pending, or a last Work failed and was not asked again ([rules](../../schedule/README.md#time-and-state)). The row says so before the press, as far as the state file tells.

The page changes no other field, and leaves the state files in `<Host home>/schedules/` and a Work that runs alone. The Host takes a change over within seconds. When it refuses the settings, Research and System show its reason.

## The files

Only the entry asked for is changed in `<Host home>/cordis.patch.yml`; every other byte stays, comments and order included. The file keeps its mode, and a link stays a link. Nothing is written, and the page says why without quoting the file, when:

- the file does not hold one row `schedule` with a list of `schedules`, or changed since it was read;
- the entry cannot be changed alone, as with an anchor or alias of another entry or a tag such as `!!js`;
- the list is not lines that begin with `- `, for all but Change;
- the Host would not take the `at` or `reports`, or `at` never elapses;
- a file would be over 1 MiB, or is a link to nothing.

An edit by another program in the instant between the last look and the replacement is lost.

A paused or deleted entry is kept as it was written in `<Host home>/ui/schedules-aside.yml`, mode 0600. After a stop between the two writes it is in both files, and shown as running: none is lost. A name that has an entry again is not overwritten.

## Ask a question

"Ask a question" is the round button on Research. **The text goes to outside websites, so put nothing private in it.** The form takes the fields of a [`research` Task](../../../docs/operations/work-and-clients.md#ask-for-research): a title of at most 300 characters, each other field 20,000. Evidence, context and limits begin with a text of the [rules for a Question](../../../.agents/skills/research/schedules.md#write-a-research-question). It offers only Projects that the row `work` of the settings file names as a workspace, since the Host admits no Work of another. The Question goes into a `research` Schedule of the Project, or into a new one.

The brief and a new Schedule are checked as the Host checks them. Refused are also:

- **A name of a new Schedule** that an entry, a paused or deleted one, or a state file has: the Host would take up that state, and a stored time that has passed fires at once.
- **A title that another Question of the Project has,** active or resting, also in a paused or deleted Schedule. [Reports](../../reports/README.md) match a result to a Question by its title alone, so a late answer would be written as the answer to the other. The page does not compare with a file over 1 MiB, a link out of `schedules/` or a directory it may not open. Where `schedules/` itself cannot be listed, the press is refused.

The same brief sent again to the same Schedule, while its Question is active, adds nothing. So a press without an answer can be repeated.

The file gets its own name only when it is whole, so a Firing never reads half of one, and no file is written over another. Where the files are numbered it gets the next number, so that it is asked last. A new Schedule gets its Question first and then its entry, so no stop leaves one without a Question.

## Rest and wake

"Rest" moves the file into `retired/`, "Wake" moves it back. Refused are:

- a rest of the last Question that the Host would take: pause the Schedule;
- a Question whose title another one has;
- a file that is a link: move it by hand;
- a move onto a name that is taken.

The list has at most 200 of each, and counts the rest. For a Question the page writes nothing outside `<Host home>/projects/<project>/schedules/` but the entry of a new Schedule. A directory on the way there that is a link is refused; that of one Schedule may be a link to a place below that `schedules/`.

## A press until its answer

This holds for a label, a Schedule and a Question. One press is sent at a time; until its answer, or for 30 seconds, the buttons send nothing.

- **A refusal** is said with its reason, as "Not done" or "Not saved".
- **No answer** in that time, a status of 500 or more, or one that cannot be read: the page says that it is not known whether it was done, reads System again and sends nothing again by itself. Look before you press again.
- **When the dialog was closed,** the outcome stands in a line on every page, until it is put away or the same press goes through. Loading the page again ends it.

"Review" and "Approve and merge" neither wait for such a press nor hold one back.
