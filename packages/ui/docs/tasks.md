---
summary: What the page Tasks shows, the group a task stands in, and what an open task tells
covers: [packages/ui/src/page/script/task-rows.js, packages/ui/src/page/script/tasks.js, packages/ui/src/page/script/works.js, packages/ui/src/page/script/task-dialog.js, packages/ui/src/page/script/steps.js, packages/ui/src/page/script/looks.js]
related: ["[[packages/ui/docs/rows-and-projects]]", "[[docs/operations/list-of-the-work]]"]
---
# Tasks

Part of [ui](../README.md). Every item of the work lists, but those done over 7 days ago, in groups that fold at their heading. Waiting and Later say in a line at their top what they mean, and the end of Done says how many are older. Where a whole list could not be read, the page has the shorter one of [`status`](../../api/docs/status.md#the-work-list), and says how many it leaves out or that other lists are not known. A running Work stands on Home.

| Group | Holds |
| --- | --- |
| Waits for you | A task with an open pull request that an item asked of the operator in the same Project names |
| In progress | First what a Work, an open pull request or the list says goes on. Then, with the sign "Stalled", what nothing moves that the page can see, and with "Not known" what could not be checked |
| Waiting | What starts by itself or by you once the thing it names is there |
| To do | What can begin |
| Later | Waiting or to do, and its [`when`](../../../docs/operations/list-of-the-work.md) begins with `after-` |
| Done | What is finished |
| Other published changes | What was published and is of no task shown, also where one waits for it, and "There may be more." where the page cannot tell. Without a change the group is left out |

Beside its name a row has one fact, the first of these: "CI failed" of an open pull request, the step that runs now, "Failed" for its last Work, its open pull request, the day it is due. It stands after a sign where there is room for both. "At the Check" is a Work that waits for its Check, which may not run yet.

In the wide layout a task stands beside the list, until you choose one the first of In progress that moves and has a Work, not a stalled one; without such a task it is the first of the list. On a phone a press opens it as a dialog. The heading of an open task, question or Work is its whole name. Below that a task says why it stands where it does, unless its facts say it, then its facts: state, pull requests, Worker, due and ID. In a column of 860 px or more they stand at the right of its Works. These go from the first to the last; an only one is open from the start. An opened Work has a line for each step, with what came of it and its time, also how many of its tries lack one where others have it, and one for its pull request; "Models, time and cost" holds the rest, with a row for each try. A step opens to its tries and criteria, and stands open where a criterion is not met. The Works are read ten at a time, "Show older Works" reads more, and only once, when the task is chosen, also when you go to Home and back; a running Work chosen on Home stays there in the same way.

"Table", in the wide layout only, shows the same tasks to sort and to filter by status, Worker and due. The name has the widest column, and "Why" what the others leave. The statuses are the groups, with the same signs, but for "Waits for you": a task there has the status of its state. The Workers of a task are those of its own Works that run, not of a Work that it waits for.

"Written by hand", above the facts of a task, marks a reason that rests on words of the list. Where the page has only the `status` of a waiting task, it leaves the mark out when the reason ends in what the Host says of [`until`](../../../docs/operations/list-of-the-work.md#a-wait-that-ends-by-itself).

**A cost is what the Worker's command says the tokens would cost at API prices, not what is paid.** What was not recorded is counted as lacking, never as 0.
