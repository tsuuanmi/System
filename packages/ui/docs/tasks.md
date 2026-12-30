---
summary: Where each part of an opened task comes from, and what a cost there means
covers: [packages/ui/src/page/script/task-rows.js, packages/ui/src/page/script/tasks.js, packages/ui/src/page/script/works.js, packages/ui/src/page/script/task-dialog.js, packages/ui/src/page/script/steps.js]
related: ["[[docs/operations/list-of-the-work]]"]
---
# Tasks

Part of [ui](../README.md).

**Done** counts the tasks that a list says were done in the last 7 days, not the Works that ended.

**Running** comes first: the tasks of which a Work runs, and each running Work that no item of a list holds, as a task of its own with its Work ID in the address. One of these that reads an open pull request has the title and number of that. It is gone from the page when its Work ends or an item of a list holds it. A task of a list whose open pull request a question to you names stays in **Waits for you**.

A task whose pull requests are all merged and to which nothing further is linked says "Merged"; where its last Work failed, was cancelled or was not published it says "Stalled".

An opened task lists its Works by change: a Work of development with the reviews and repairs that name it. Where the first of them is not in the list, a review or a repair stands alone.

- **Why** is the goal in the Task of the first Work, and each criterion under Evidence reads as its requirement there. Where the Task cannot be read, or is longer than the 64 KiB of one read, Why is missing and a criterion has its ID.
- **What changed** is the first paragraph of what the first writer reported, not a summary that the page makes.
- **How it went** has a line for each step: what came of it, its time and its cost. A press opens when it began, the model and the Account, the tokens, and the whole of what its Worker said. Why a step failed stands below its line without a press.
- **Evidence** says how many criteria are met. Those not met come first and are open.
- The rounds of Check, review and repair count over all Works of the change: Review 3 is the third reading of it, whichever Work that was.
- The steps, their times and tokens are those of `work.show`. Which Works there are, the pull request of each and its state come from `todo.list`: so a change with an open one comes first before its Works are read.

**A cost is what the Worker's command says the tokens would cost at API prices, not what is paid.** What was not recorded is a dash, never 0, and a sum that lacks a figure ends in "+".
