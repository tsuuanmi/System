---
summary: What the pages of the dashboard show, what their words mean, and what they cannot tell
covers: [packages/ui/src/view.ts, packages/ui/src/asked.ts, packages/ui/src/failures.ts, packages/ui/src/work.ts, packages/ui/src/icons.ts, packages/ui/src/page/script/base.js, packages/ui/src/page/script/reasons.js, packages/ui/src/page/script/state.js, packages/ui/src/page/script/parts.js, packages/ui/src/page/script/icons.js, packages/ui/src/page/script/draw.js, packages/ui/src/page/script/dialogs.js, packages/ui/src/page/script/home.js, packages/ui/src/page/script/questions.js, packages/ui/src/page/script/faults.js, packages/ui/src/page/script/quota.js, packages/ui/src/page/script/accounts.js, packages/ui/src/page/script/board.js, packages/ui/src/page/script/tasks.js, packages/ui/src/page/script/works.js, packages/ui/src/page/script/task-dialog.js, packages/ui/src/page/script/steps.js, packages/ui/src/page/script/looks.js, packages/ui/src/page/script/failures.js]
related: ["[[docs/operations/coordinator-notes]]", "[[packages/ui/docs/research]]", "[[packages/ui/docs/approve-a-merge]]"]
---
# What it shows

Part of [ui](../README.md). The pages are Home, Tasks, [Research](research.md) and System, and the [Changelog](changelog.md), which System opens. This holds on each:

- **Old.** A view over 10 minutes old tells nothing of now: a line above the page says its age, and System never says then that it is well. The round arrow at the top right, "Read again", asks for a new view.
- **Not read.** What could not be read is said to be not known, never to be none. What a list left out is counted, or "at least" is said. What an older Host lacks is said once, on System and where the part would be.
- **Names.** The [label](names.md) of an Account stands for its ref. Reasons of tasks and Schedules, "Most common reasons" and notes keep the ref.
- **Text of others** is shown as text, and only an `https` address is a link; an answer of research may also link to `http`.
- **A new view** is drawn over the old one: an open dialog, folds, filters, the focus and what was typed stay.
- **Addresses.** `#home`, `#tasks`, `#research`, `#system`, `#changelog`, and for an open task `#<page>?task=<project>/<id>`. `#health`, `#accounts` and `#project-<name>` lead to the page that holds that part.

## Home

Home holds what waits for you, what System found in itself and what quota is left, and nothing else.

**What waits.** The heading counts it: "3 things for you", or "3+" where more may wait. First come the questions and notes under "Asked of the operator" in the [notes](../../../docs/operations/coordinator-notes.md#the-notes) of each Project, then the Accounts that are signed out. The page does not judge what a note asks: what you do not see is behind the "…", and a press shows it whole. You answer in the chat with the Coordinator.

- `<date> <time> UTC: <question?> Recommend: <answer>.` is a question. An item of another form shows its first sentence, and the rest under "Why". Prose before the list is shown only where it holds a question; else System says that the notes hold more. `Nothing.` and `None.` ask nothing.
- A question that asks only to sign in an Account again has no row while the row "Sign in" of that Account stands there. The dialog of the Account then has its text.
- **Which pull request a text names:** its address and `owner/name#41` name one. `#41`, "PR 41" and "pull request 41" do so only where `status` lists exactly one repository. Such a number can still be of another one, so read in the dialog which pull request each button reads.
- **A question leaves by itself only when that is sure:** one of its pull requests was merged or closed, no other may be open, and nothing else in it could name one. One still in the notes 30 minutes later is shown again.

**What System found in itself** is for the items of the work lists that have [`found`](../../../docs/operations/coordinator-notes.md#the-list-of-the-work): one line, and at most three rows that say where the repair stands. It asks nothing. Today is a day in the time zone of the device.

**Quota** has a line for each Account that Claude Code or Codex signs in, with the percent used of its 5-hour and weekly window. "–" is a window that has reset or is not known, and "~35%" a reading over an hour old, or of an Account whose quota is not known. A mark on a meter is the ceiling at which System gives the Account no new Work; the default of 80% ([`work`](../../work/README.md#settings)) has no mark. "13 website accounts" opens the Accounts that no command signs in.

The dialog of an Account reads "Kept in reserve" where its state is `over` with no window used up, since a reading does not say why. Of more than 20 running Works, those beyond show only the step and Worker that `status` names, so an Account may have more than its dialog shows.

## Tasks

Every item that `todo.list` gives for each Project; where that failed, what `status` gives. Items done over 7 days ago are only counted. The board has a column for each state, the table every task.

| Word | Meaning |
| --- | --- |
| Later | Waiting or to do, and its [`when`](../../../docs/operations/coordinator-notes.md#the-list-of-the-work) begins with `after-` |
| Stalled | In progress, but nothing goes on: nothing further is linked, or its last Work stopped short while nothing runs, no pull request may be open and nobody wrote `doing` |
| Written by hand | The reason rests on words of the list, not on a Work or pull request. On a computer only the dialog says it |
| At the Check | The Work waits for its Check. It does not say that the Check runs |
| Published changes beside the tasks | `development` Works with a pull request that no task there names. It says what it may leave out, such as changes that Schedules published |

**The dialog of a task** reads its Works when it opens and not again; its state and pull requests follow the page. A repair and a review stand under the change they belong to. Long texts are cut and what is left out is counted.

**The steps of a Work** have their time, model, Account and cost, and unfolded each Attempt with its tokens, why it failed and the criteria of its report.

- The time is what the Worker reported, else from the beginning to the end of the Attempt.
- **A cost is what the CLI says the tokens would cost at API prices, not what is paid.**
- What was not recorded is counted as lacking, never as 0: the time of a lost Attempt, and the cost of every Worker that reports none, such as Codex and the websites.
- A Work whose result was published again after its end has no duration, since when it ended is then not known.

## System

It begins with whether System is well, in the words that Home shows too. Then comes a row for each kind of thing to look at, and rows that open what was not read, the open pull requests, the Host and the failed Works.

- **"Waits for its merge"** stands on a pull request whose checks passed, unless work on it still runs, or may because the running Work of a task could not be read.
- **Failed Works** are those of the period that failed or whose result was not published, not the cancelled ones. One is settled when a later one with the same Project, Workflow and title succeeded, a later repair succeeded, or its task is done, on a day not before the end of the Work; a done task settles none whose end is not known. What is not sure is not said to be settled, and the counts then say "+" or "At least".
- **What the page cannot see:** a second try under another title, a repair or a task that no list names, or a list that was not read.

## Layouts and the phone

| Window | Layout |
| --- | --- |
| 1100 px or narrower, or 500 px or lower with a coarse pointer | The list |
| Every other | The wide one: each thing on one line, cut with "…". A press shows the whole |
| 820 px or narrower, or 500 px or lower with a coarse pointer | The list for a phone: the pages are a bar at the bottom, the filters one button |

On an iPhone, Share and "Add to Home Screen" in Safari make it an app without Safari's bars. It keeps nothing for use without a connection. `src/icons.ts` draws its icons, so the repository holds no binary file.

## Hide emails

The switch on System makes every email on every page read "hidden", for a screenshot. The choice stays in this browser. It hides what is on the page, not what the browser received: `/view.json` still holds them. An address that was cut off before its `@` still shows that part.
