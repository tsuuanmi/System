---
summary: How to pause, change, delete and put back a Schedule on the page, and ask and rest a Question
covers: [packages/ui/src/schedules.ts, packages/ui/src/schedules-press.ts, packages/ui/src/questions.ts, packages/ui/src/page/script/press.js, packages/ui/src/page/script/schedule-dialog.js, packages/ui/src/page/script/question-form.js]
---
# Change Schedules

Part of [ui](../README.md). It needs the setting `schedules`, or `--schedules` by hand. The dialog of a Schedule has:

| Press | What it does |
| --- | --- |
| Pause | Takes the entry out of the [settings](../../schedule/README.md#settings) and keeps it, with "Take up again" |
| Change | Sets `at`, and `reports` (1 to 100) of a `research` Schedule |
| Delete | Asks once more, then keeps the entry like a paused one, with "Put back" |

**"Take up again" and "Put back" can ask at once,** when a stored time has passed, a request is pending or a last Work failed ([rules](../../schedule/docs/a-firing.md)).

## The files

Only the entry asked for is changed in `<Host home>/cordis.patch.yml`. Nothing is written, and the page says why, when the file changed since it was read or the Host would not take the change. **An edit by another program in the instant of the replacement is lost.**

For a Question the page writes nothing outside `<Host home>/projects/<project>/schedules/` but the entry of a new Schedule. A directory on the way there that is a link is refused; that of one Schedule may be a link to a place below that `schedules/`.

A paused or deleted entry is kept in `<Host home>/ui/schedules-aside.yml`, mode 0600.

## Ask a question

**The text goes to outside websites, so put nothing private in it.** The form takes the fields of a [`research` Task](../../../docs/operations/ask-for-research.md), for a Project that the row `work` of the settings file names as a workspace: a title of at most 300 characters, each other field at most 20,000. The Question goes into a `research` Schedule of the Project, or into a new one. Refused are:

- **a name of a new Schedule** that an entry, a kept one or a state file has: the Host would take up that state and could ask at once;
- **a title that another Question of the Project has,** also a resting one: [reports](../../reports/README.md) match a result to a Question by its title alone. It is not compared with a file that the page cannot read or that is over 1 MiB.

## Rest and wake

"Rest" moves the file into `retired/`, "Wake" moves it back. Refused are a rest of the last Question that the Host would take (pause the Schedule), a title or file name that is taken, and a file that is a link (move it by hand).

## A press until its answer

That a change of a Schedule was saved is said on the page where you pressed, until a read shows what the Host took over or why it refused.

**When the page says that it is not known** whether a label, a Schedule or a Question was changed, it sends nothing again: look before you press again.
