---
summary: What the pages of the dashboard show and mean, and the command that reads the changelog
covers: [packages/ui/src/view.ts, packages/ui/src/asked.ts, packages/ui/src/failures.ts, packages/ui/src/work.ts, packages/ui/src/icons.ts, packages/ui/src/page/script/base.js, packages/ui/src/page/script/reasons.js, packages/ui/src/page/script/state.js, packages/ui/src/page/script/parts.js, packages/ui/src/page/script/icons.js, packages/ui/src/page/script/draw.js, packages/ui/src/page/script/dialogs.js, packages/ui/src/page/script/home.js, packages/ui/src/page/script/questions.js, packages/ui/src/page/script/faults.js, packages/ui/src/page/script/quota.js, packages/ui/src/page/script/accounts.js, packages/ui/src/page/script/task-rows.js, packages/ui/src/page/script/tasks.js, packages/ui/src/page/script/works.js, packages/ui/src/page/script/task-dialog.js, packages/ui/src/page/script/steps.js, packages/ui/src/page/script/looks.js, packages/ui/src/page/script/system.js, packages/ui/src/page/script/failures.js, packages/ui/src/changelog.ts, packages/ui/src/changelog-read.ts, packages/ui/bin/changelog.ts, packages/ui/src/page/script/changelog.js]
---
# What it shows

Part of [ui](../README.md). The pages are Home, Tasks and [Research](research.md). A view over 10 minutes old has its age above the page; the round arrow asks for a new one. How a row names a thing, and how one Project is shown alone: [Rows and Projects](rows-and-projects.md).

## Home

A press on a row shows the whole: beside the list, or on a phone in a dialog, as an Account of the quota does everywhere. Until then the first that waits for you stands beside the list.

**For you:** what stands under "Asked of the operator" in the [notes](../../../docs/operations/coordinator-notes.md#the-notes) of each Project, then the Accounts that are signed out. You answer in the chat with the Coordinator.

- `<date> <time> UTC: <question?> Recommend: <answer>.` is a question. Of another item the first sentence is shown, and the rest behind a press.
- `#41` in a question can be of another repository than the page takes it for: read in the dialog which one a button reads.
- A question leaves by itself once its pull requests are all known to be merged or closed. One still in the notes 30 minutes later is shown again.

**Running:** each running Work and for how long.

**To check:** what needs a look, a number for each kind. "Faults in System" are the items of the work lists that have [`found`](../../../docs/operations/coordinator-notes.md#the-list-of-the-work) and are open or were done today. "Not read" counts what could not be read and may hide more. Without anything to check the group is left out.

**Quota used:** for each Account that a command signs in, the percent of its fullest window. "–" has reset or is not known; "~" is old or not sure. The colour of a fault means that the Account gets no new Work now: a press tells why, with each window, and marks the ceiling where it is not the [default](../../work/README.md#settings).

**System:** the open pull requests, the Works of the last 24 hours with the failures, and the Host with the [Changelog](#changelog). Each of these has an address, such as `#home?part=pulls`.

A failed Work is settled when a later one with the same Project, Workflow and title succeeded, a later repair succeeded or its task is done. A task that the list calls done settles only Works that ended by then, and an unpublished Work only as its last one, when merged pull requests alone make the task done.

## Tasks

Every item of the work lists, but those done over 7 days ago, in groups that fold at their heading. A running Work stands on Home.

| Group | Holds |
| --- | --- |
| Waits for you | A task with an open pull request that an item asked of the operator in the same Project names |
| Stalled | In progress, but nothing goes on that the page can see |
| Later | Waiting or to do, and its [`when`](../../../docs/operations/coordinator-notes.md#the-list-of-the-work) begins with `after-` |
| Other published changes | What was published and no task shown names |

Beside its name a row has one fact, the first of these: "CI failed" of an open pull request, the step that runs now, "Failed" for its last Work, its open pull request, the day it is due. "At the Check" is a Work that waits for its Check, which may not run yet.

In the wide layout a task stands beside the list, the first in progress that has a Work until you choose one. On a phone a press opens it as a dialog. Its Works are steps from the first to the last, and a press on one shows its Workers, time and cost. They are read once, when the task is chosen.

"Table", in the wide layout only, shows the same tasks to sort and to filter by status, Worker and due.

**A cost is what the Worker's command says the tokens would cost at API prices, not what is paid.** What was not recorded is counted as lacking, never as 0.

## Layouts and the phone

From 821 px on, but not on a phone on its side, the page is as high as the window and each column scrolls by itself, also with the keyboard. A press on a line of Home, Tasks or Research shows the whole beside it. On Home, quota and System have a column of their own from 1320 px on, and stand below what was chosen in a narrower window. Below 821 px the page is one column with the pages at the bottom. On a phone, add the page to the home screen.

## Hide emails

The switch at the end of Home makes every email read "hidden", for a screenshot, in this browser. **It hides what is on the page, not what the browser received:** `/view.json` still holds them, and an address cut off before its `@` still shows that part.

## Changelog

With the setting `changelog` the Host on Home tells what each release changed, in the sentences that [pull requests hold for the operator](../../../docs/operations/write-a-task.md). This command reads them:

```sh
node packages/ui/bin/changelog.ts [--limit <seconds>] <owner/name>
```

It needs `gh`, signed in to an account that may read the repository, and only reads. It ends within 120 seconds, or those of `--limit`. It prints one JSON line. With `ok` true that holds:

| Key | Holds |
| --- | --- |
| `next` | What was merged into `dev` after the last release: `lines` and `inside` |
| `releases` | The last five releases, newest first, each with its `number`, `commit`, `time`, `lines` and `inside` |
| `older` | How many came before those |
| `unread` | How many commits of `dev` told of have no pull request that was read |

`lines` has the pull requests with a line `Changelog: <sentence>`, `inside` those without. A release is a move of `main`. At most the 1000 closed pull requests changed last are read. A failure gives `ok` false with a `reason`, and exit status 1.
