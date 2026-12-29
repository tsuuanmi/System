---
summary: What the pages of the dashboard show and mean
covers: [packages/ui/src/view.ts, packages/ui/src/asked.ts, packages/ui/src/failures.ts, packages/ui/src/work.ts, packages/ui/src/icons.ts, packages/ui/src/page/script/base.js, packages/ui/src/page/script/reasons.js, packages/ui/src/page/script/state.js, packages/ui/src/page/script/parts.js, packages/ui/src/page/script/icons.js, packages/ui/src/page/script/draw.js, packages/ui/src/page/script/dialogs.js, packages/ui/src/page/script/home.js, packages/ui/src/page/script/questions.js, packages/ui/src/page/script/faults.js, packages/ui/src/page/script/quota.js, packages/ui/src/page/script/accounts.js, packages/ui/src/page/script/task-rows.js, packages/ui/src/page/script/tasks.js, packages/ui/src/page/script/works.js, packages/ui/src/page/script/task-dialog.js, packages/ui/src/page/script/steps.js, packages/ui/src/page/script/looks.js, packages/ui/src/page/script/system.js, packages/ui/src/page/script/failures.js]
---
# What it shows

Part of [ui](../README.md). The pages are Home, Tasks and [Research](research.md). A view over 10 minutes old has its age above the page; the round arrow asks for a new one. How a row names a thing, and how one Project is shown alone: [Rows and Projects](rows-and-projects.md).

## Home

A press on a row shows the whole: beside the list, or on a phone in a dialog, as an Account of the quota does everywhere. Until then the first that waits for you stands beside the list, and stays while it is in the list. Closing a task that you opened from a part of Home leads back to that part.

**For you:** what stands under "Asked of the operator" in the [notes](../../../docs/operations/coordinator-notes.md#the-notes) of each Project, then the Accounts that are signed out, each by its [label](names.md) or a name such as "Muse 1", with its reference where it is open. You answer in the chat with the Coordinator.

- `<date> <time> UTC: <question?> Recommend: <answer>.` is a question. Of another item the first sentence is shown, and the rest behind a press.
- `#41` in a question can be of another repository than the page takes it for: read in the dialog which one a button reads.
- An address that begins with `https://` is a link, but not one that was cut.
- A question leaves by itself once its pull requests are all known to be merged or closed. It stays where its text may name something else: another number, also of no pull request, another address on GitHub, or words that were cut. One still in the notes 30 minutes later is shown again.

**Running:** each running Work and for how long.

**To check:** what needs a look, a number for each kind. "Faults in System" are the items of the work lists that have [`found`](../../../docs/operations/coordinator-notes.md#the-list-of-the-work) and are open or were done today. "Not read" counts what could not be read and may hide more. Without anything to check the group is left out.

**Quota used:** for each Account that a command signs in, the percent of its fullest window. "–" has reset or is not known; "~" is old or not sure. Below the name stands a free reset that expires within 48 hours. The colour of a fault means that the Account gets no new Work now: a press tells why, with each window, and names a [ceiling](../../work/README.md#routing) under 100%.

**System:** the open pull requests, and in the colour of a fault how many have failing checks, with "+" where more may, the Works of the last 24 hours with the failures, and the Host with the [Changelog](changelog.md). Each of these has an address, such as `#home?part=pulls`. Where it is known that nothing waits for you, the heading of the page is "All quiet", or "CI failed" while an open pull request has failing checks.

A failed Work is settled when a later one with the same Project, Workflow and title succeeded, a later repair succeeded or its task is done. A task that the list calls done settles only Works that ended by then, and an unpublished Work only as its last one, when merged pull requests alone make the task done.

## Tasks

Every item of the work lists, but those done over 7 days ago, in groups that fold at their heading. Waiting and Later say in a line at their top what they mean, and the end of Done says how many are older. A running Work stands on Home.

| Group | Holds |
| --- | --- |
| Waits for you | A task with an open pull request that an item asked of the operator in the same Project names |
| In progress | First what a Work, an open pull request or the list says goes on. Then, with the sign "Stalled", what nothing moves that the page can see, and with "Not known" what could not be checked |
| Waiting | What starts by itself or by you once the thing it names is there |
| To do | What can begin |
| Later | Waiting or to do, and its [`when`](../../../docs/operations/coordinator-notes.md#the-list-of-the-work) begins with `after-` |
| Done | What is finished |
| Other published changes | What was published and is of no task shown, also where one waits for it, and "There may be more." where the page cannot tell. Without a change the group is left out |

Beside its name a row has one fact, the first of these: "CI failed" of an open pull request, the step that runs now, "Failed" for its last Work, its open pull request, the day it is due. It stands after a sign where there is room for both. "At the Check" is a Work that waits for its Check, which may not run yet.

In the wide layout a task stands beside the list, until you choose one the first that moves and has a Work, not a stalled one; without such a task it is the first of the list. On a phone a press opens it as a dialog. The heading of an open task, question or Work is its whole name. Below that a task says why it stands where it does, unless its facts say it, then its facts: state, pull requests, Worker, due and ID. In a column of 860 px or more they stand at the right of its Works. These go from the first to the last; an only one is open from the start. An opened Work has a line for each step, with what came of it and its time, and one for its pull request; "Models, time and cost" holds the rest, with a row for each try. A step opens to its tries and criteria, and stands open where a criterion is not met. The Works are read once, when the task is chosen, also when you go to Home and back; a running Work chosen on Home stays there in the same way.

"Table", in the wide layout only, shows the same tasks to sort and to filter by status, Worker and due. The statuses are the groups, with the same signs, but for "Waits for you": a task there has the status of its state. The Workers of a task are those of its own Works that run, not of a Work that it waits for.

"Written by hand", above the facts of a task, marks a reason that rests on words of the list. Where the page has only the `status` of a waiting task, it leaves the mark out when the reason ends in what the Host says of [`until`](../../../docs/operations/coordinator-notes.md#the-list-of-the-work).

**A cost is what the Worker's command says the tokens would cost at API prices, not what is paid.** What was not recorded is counted as lacking, never as 0.

## Layouts and the phone

From 821 px on, but not on a phone on its side, the page is as high as the window and each column scrolls by itself, also with the keyboard. A press on a row of Home, on a task or on a topic shows the whole beside the list; an Account of the quota, a published change and an answer open in a dialog. What you chose on Tasks or Research stands there again when you come back from another page, while it is in the list and until the page is loaded anew; on a phone you come back to the list. On Home, quota and System have a column of their own from 1320 px on, and stand below what was chosen in a narrower window. Below 821 px the page is one column with the pages at the bottom. On a phone, add the page to the home screen.

## Hide emails

The switch at the end of Home makes every email read "hidden", for a screenshot, in this browser, also one written with a backslash before its signs, as `desk\@example.com`, and in what stays beside the list after it left it. **It hides what is on the page, not what the browser received:** `/view.json` still holds them, and an address cut off before its `@` still shows that part. An address with marks of Markdown after its `@`, as `desk@**example.com**`, is shown whole.
