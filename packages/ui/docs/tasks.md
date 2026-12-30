---
summary: Where each part of an opened task comes from, and what a cost there means
covers: [packages/ui/src/page/script/task-rows.js, packages/ui/src/page/script/tasks.js, packages/ui/src/page/script/works.js, packages/ui/src/page/script/task-dialog.js, packages/ui/src/page/script/steps.js, packages/ui/src/page/script/looks.js]
related: ["[[docs/operations/list-of-the-work]]"]
---
# Tasks

Part of [ui](../README.md).

An opened task lists its Works by change: a Work of development with the reviews and repairs that name it. Where the first of them is not in the list, a review or a repair stands alone.

- **Why** is the first paragraph of the goal in the Task of the first Work, and each criterion under Details reads as its requirement there. Where the Task cannot be read, or is longer than the 64 KiB of one read, Why is missing and a criterion has its ID.
- **What changed** and the words at a step are the beginning of what its Worker reported last, not a summary that the page makes. A short rest stands with it at the step, and a longer one opens there.
- The steps, their times and tokens are those of `work.show`. Which Works there are, the pull request of each and its state come from `todo.list`: so a change with an open one comes first before its Works are read.

**A cost is what the Worker's command says the tokens would cost at API prices, not what is paid.** What was not recorded is a dash, never 0, and a sum that lacks a figure ends in "+".
