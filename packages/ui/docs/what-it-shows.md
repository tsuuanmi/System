---
summary: What waits on Home, how Work groups tasks and research, and what Operations says is off
covers: [packages/ui/src/view.ts, packages/ui/src/work.ts, packages/ui/src/icons.ts, packages/ui/src/page/script/base.js, packages/ui/src/page/script/reasons.js, packages/ui/src/page/script/state.js, packages/ui/src/page/script/parts.js, packages/ui/src/page/script/icons.js, packages/ui/src/page/script/draw.js, packages/ui/src/page/script/dialogs.js, packages/ui/src/page/script/home.js, packages/ui/src/page/script/goals.js, packages/ui/src/page/script/questions.js, packages/ui/src/page/script/quota.js, packages/ui/src/page/script/accounts.js, packages/ui/src/page/script/names.js, packages/ui/src/page/script/projects.js]
---
# What it shows

## Home

What runs is on [Work](#work). Home has one row for each thing that waits for you, with a word that says what it is, and its heading counts them. What stops work stands first:

| Word | What waits, in this order |
| --- | --- |
| **Sign in** | An Account to sign in |
| **Question** | An [open question](../../../docs/operations/list-of-the-work.md#ask-the-operator) of a work list, the longest waiting first |
| **Used?** | With `schedules`: a result of development or operations that is done and has no word on its use. The one that is the first to count as not used is at the top, and one without a time at which it was done is last |
| **Result** | With `schedules`: a proposed result of development or operations, by its goal, the best evidence first |
| **Direction** | With `schedules`: a proposed [direction of research](../../research/docs/directions.md) |

- **Of more than three results of one goal** three have a row. The next row says how many more there are, and a press opens these in the list.
- **A press on a row** opens the thing beside the list. In one column it is a page of its own, and the way back is to the same place of the list.
- **You [answer](answer-research.md) a result or a direction there.** Its row then says what became of it, such as "Used", and the next thing opens. The row goes with the next reading: after five minutes, or when you press the round arrow or come back to the page.
- **A result that was built** says on which day it counts as not used, and leaves Home at that moment. Where its file has no time at which it was done, it says that this is not known.
- A question opens with its age, its recommendation, its detail and the links of the pull requests whose merge is asked. You answer in your chat with the Coordinator: the page has no button for it.
- An insight waits for nobody: it has no row here, and stands at its Topic.
- "PR 41" or `owner/name#41` in a question is a link only when the question is about that pull request.
- **Something more may wait** stands above the list where a question, a sign-in, a direction or a result may be hidden: it says what was not read or was left out. What hides none of these is not said there. That some of your answers on research were not read stands by itself above the list ([what that means](answer-research.md)).
- An address that begins with `https://` is a link, but not one that was cut.
- What is wrong with the Host is not said there, but on [Operations](#operations).

### Accounts

The Accounts stand below what waits, in the same column, each in one line: its name, a meter of its week, the percent and when the week begins again. An Account that tells no week has its fullest window, with the name of that. A press opens the rest: each window, also that of five hours, its ceiling and its free resets.

- **An Account that does no work now** says why in place of the meter, such as "Signed out", "At its ceiling" or "Paused", with the time at which it comes back where that is known. So does one whose quota is not known.
- **Paused** means that only a time stops the Account: it works again then by itself.
- `~` stands before a percent that was read over an hour ago, or whose Account no longer tells its quota; the opened Account says when it was read. A window that has begun again since that reading says "has reset" and has no percent.
- **Websites** is one row with the number of the Accounts of websites that work and tell no quota. It opens to their names.

## Work

The page begins with the tasks of all Projects that are shown, each once, under what it does now. Below them stands the research: each goal, a [direction of research](../../research/docs/directions.md), is the heading of its Topics, as "Research" and its name, and a press opens it. Every row begins at the same left edge.

| Group | What stands there | What its row says |
| --- | --- | --- |
| **Running** | A task of which a Work runs, a running Work that no item holds, and a question that is asked now | The step and for how long it runs: "Writing, 12 min" |
| **Failed** | A task whose last Work failed, whose CI failed, or that is stalled | That word |
| **Waiting** | A task on which you are asked, with an open pull request, or that waits for a day or another task | "You, on Home", "PR 41", "Until 8 Jan", "After" and the name of that task |
| **Next** | What has not begun, and what goes on though nothing of it runs or waits, in the order of the work lists | "Part merged" where a pull request of it is merged, its day, or how its list has it |
| **State not known** | A task whose state could not be read | |
| **Done** | One row with their number, which opens to them, the newest first | The day |

- **Of two that hold** the upper one counts, but a task that is done is under **Done** unless a Work of it runs, and a question to you counts before a failure.
- A group shows eight rows, and the rest on a press. **Done** opens to all of its rows. What waits for you stands first under **Waiting**. An empty group is not there.
- **The small line below a name** is the goal that the item names, also one of another Project, or for a question its Topic. `todo.list` gives that goal, `status` does not.
- **For how long** is counted from the first try of the step that runs. Where that is not known, as of a Work that was not read one by one, it is counted from the start of the Work.
- **Where a Topic stands:** at the goal that its outline names, else at one that lists it, also one of another Project; of several that list it, an approved one comes before a proposed one, and that before a paused one. The paused goals stand last.
- **The other Topics,** those of no goal or of one that is not shown, are behind one row with their number. Those whose goal may be in a file that was not read have a row of their own, "3 topics, goal not known".
- **A Topic says** what is wrong with it, else the first of these that holds: "Asking 2", "Questions not read", "2 parts missing" or "Complete", "New today", and when its first answers come. Without any it has the day of its report or of its newest answer, else "Rests", "Paused" or "No schedule".
- **An opened goal** has its state and its purpose, and then how many points of its outlines are answered, how many results came of it, and its tasks by their group. Below stands under **Feedback** what a session told it, the newest first. The number of results that wait for you leads to the first of them on Home. [Pause and Approve](answer-research.md) are the only buttons there, and a proposed goal leads to Home.
- **On a computer** what was pressed opens beside the list, and its row is marked. An address of it opens the group or the row that holds it too. When a reading moves the row, such as to those done, it stays marked, and in view if it was. **In one column** it is a page of its own, with a way back.
- A task that is opened again is read again.
- Without `schedules` the page does not read the goals, and says so.

### A report

Below the text stand **Asked now**, **Still missing** with each point of the outline that is not answered, **What came of it** and **Sources**. "More may be asked now." stands below the questions where one may be missing. The contents are folded above the text, and a row above them, such as "2 asked now, 3 missing", leads down there.

Under **Asked now**, **Paused** means that each Schedule with a Question of the Topic is paused, **Rests** that those which are not paused pass over it because [its direction holds](../../schedule/docs/a-firing.md#when-a-direction-holds), and **No schedule** that none has one. None of these is said where it is not known, such as where a Schedule could not be read, nor for a report whose file does not say when new results were last looked at (`looked`): that one is written elsewhere.

### A task

- **An opened task** has its state and its goal, and then **Why**, **What changed**, **How it went** with a line for each step, and **Asked for** with a line for each criterion, those that are not shown first. None of these lines opens. Why a step failed, and why a criterion is not shown, stands below its line. A goal whose file the page does not have reads "Goal not known". Where the Task cannot be read, or is longer than the 64 KiB of one read, Why is missing and a criterion has its ID.
- **Details** is one row below them. It opens to the rest as text: of each step its model, its tokens, its tries and what its Worker said, and of each criterion the evidence. Of a text that begins above it has only what follows, so a criterion whose whole evidence stands above is not there.
- **Of several changes** one is shown: the one that runs, else that of the newest Work. Each other one is a line below it with its pull request, its state and its day, one with an open pull request first. A press shows that one in its place, with its time and cost.
- **"Shown"** means that a reader of the change said `met` ([criterion verdict](../../work/docs/review.md#the-criterion-verdicts)), and "Not shown" that it said `not-met`. It is no Verdict of a Check. The newest of the two counts, also against the writer, and a later `unknown` does not replace it. The details name the commit that was read, which can be older than the change.
- **Writer:** stands before what only the writer's report says, such as "Writer: shown". Where no reader said `met` or `not-met` of any criterion, the heading says "the writer's word" and counts none as shown.
- **"Not known"** stands at a criterion that is left to the Check, or of which no report and no reader that was read said anything.
- A line of How it went that counts criteria begins with "says": that is the word of the step's own Worker.

### Files that are read

What Work shows of research comes from files in `projects/<project>/research/` of the Host home. A program outside the Host writes them, and the Host in [the Projects given to it](../../research/README.md#contract); the page changes none of them: `directions/<direction>.yml`, `topics/<topic>.yml` and `outcomes.yml` ([their form](../../research/src/learning.ts)). The page does not show the [rounds](../../research/docs/rounds.md) that the Host asks. A file that cannot be used is left out whole, and of `outcomes.yml` the single entry. A Topic ID that is not made of lowercase letters and digits with single hyphens between them is left out too, and counted. The page then says so, on the list and at the goal: "2+ topics" at the goal where there may be more, "not known" in place of a number, and why. Where the list of a Project was not read whole, each goal says that a task may be missing. Fields that are not shown, such as `private` of a direction, are not given to the page.

## Operations

The page says in one sentence how many things are off. Below it stand two lists, and beside them, or as a page of its own in one column, what was chosen. With nothing chosen that is the first thing that is off, else **Limits**.

**Look at** has one row for each thing that is off. With a Project chosen it has those of that Project, of the Host, and of a Schedule whose Project is not known:

| Row | When | It opens |
| --- | --- | --- |
| A limit, "$4.10 of $3" | Its value is past the limit | Value, limit, last days, what is counted and the task that mends it |
| "Measurement of" a product | The latest one failed, or is over an hour late. Without a time for the next: the numbers are over 26 hours old | The product |
| A problem of the Host | The Host is not ready, or `status` names a problem, such as a row that is not mounted | Its whole text |
| A Schedule | Its last run failed, or the Host tells of a trouble. Not while it is paused | What is wrong, when it asks next or that it rests, and its Topics |

**Runs well** has three rows:

| Row | Its fact | It opens |
| --- | --- | --- |
| **Limits** | How many are kept | Each product |
| **Accounts** | How many can take work now | The quota, on [Home](#accounts) |
| **Schedules** | When the next one asks, or "Rests" where the questions of all that are not paused rest | The questions of research: those asked now and those to come, by day |

- **"Not all is known."** stands in the sentence, and "All is well." does not, where something may be off that was not read: no product, a limit without a value, a file that was left out, the Schedules, the settings or the Accounts, or where the view is over ten minutes old or a newer one could not be read.
- **Questions that rest** have no day in **Schedules**: a line below names each of their Topics with why, and the others stand at the times that they leave. Whether a direction holds is counted anew at each reading, as after an answer you give on the page, so it can differ from [`held`](../../schedule/docs/a-firing.md#when-a-direction-holds), which is of the last Firing.
- A fact of which nothing was read is "Not known". "+" stands where there may be more, such as "2 of 2+ kept" while a file is left out. The old numbers of a product whose measurement failed or is late count as not known, unless they miss their limit.

### A product

A product has its limits, each on a line with its value and what it may be, those that are missed first. A missed one leads to its own page, as in **Look at**: what is counted and the last days stand there. Why one is not known stands below it. Below the limits stand its short lists: **Where tasks stopped**, **Spent for each $1 of writing**, the highest first, and then lists of its own, in the order and with the words of its file. A list without rows is not there.

A program outside the Host writes the file, `projects/<project>/operations/<product>.yml` of the Host home ([its form](../src/operations.ts)), and the page only reads it. A file that cannot be used is left out whole, and **Limits** says why.
