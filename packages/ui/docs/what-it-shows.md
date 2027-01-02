---
summary: What waits on Home, how Work lists tasks and research, and what Operations says is off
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

The page has two parts, one below the other: **Tasks**, those of all Projects that are shown, and **Research**. Every row begins at the same left edge.

### The tasks

A task has a row of its own while it runs, has failed or waits for you, in that order. The others stand behind a row for each list, with their number, and a press opens that list. A task stands in one place alone:

| Where | What stands there | What it says |
| --- | --- | --- |
| A row that runs | A task of which a Work runs, a running Work that no item holds, and a question that is asked now | The step and for how long it runs: "Writing, 12 min" |
| A row that failed | A task whose last Work failed, whose CI failed, or that is stalled | That word |
| A row that waits for you | A task on which you are asked | "You, on Home" |
| **Waiting** | A task with an open pull request, or that waits for a day or another task | "PR 41", "Until 08/01", "After" and the name of that task |
| **Next** | What has not begun, and what goes on though nothing of it runs or waits, in the order of the work lists | "Part merged" where a pull request of it is merged, its day, or how its list has it |
| **State not known** | A task whose state could not be read. Without one the row is not there | |
| **Done** | What is done, the newest first | The day |

- **Of two that hold** the upper one counts, but a task that is done is under **Done** unless a Work of it runs, and a question to you counts before a failure.
- **A number** has "+" where a task may be missing, and in place of 0 stands "Not known" then.
- **The small line below a name** is the goal that the item names, also one of another Project, or for a question its Topic. `todo.list` gives that goal, `status` does not.
- **For how long** is counted from the first try of the step that runs. Where that is not known, as of a Work that was not read one by one, it is counted from the start of the Work.

### The research

Each goal, a [direction of research](../../research/docs/directions.md), has one row, and **Other topics** is the row of the Topics of no goal. A press opens the goal or that list with its Topics.

- **A goal and a Topic say** the first of these that holds: "Asking" while a question of it is asked, "Paused" where the goal is, or each Schedule that asks the Topic, how many points of its outlines are answered, as "8/23", or "Done" when all are. "1+/23" says that more may be answered, and "1/23+" that there may be more points.
- **Without a point** a goal says "No points yet", or that it is proposed or its state is not known. A Topic says "New today", when its first answers come or the day of its report or newest answer, and "No points yet" where it has an outline alone.
- **What is wrong with a Topic,** such as "In trouble" or "Questions not read", stands with its name.
- **Where a Topic stands:** at the goal that its outline names, else at one that lists it, also one of another Project; of several that list it, an approved one comes before a proposed one, and that before a paused one. The paused goals stand last. In **Other topics** those whose goal may be in a file that was not read stand apart, under "Goal not known".
- **An opened goal** has its state and its purpose, and then how many points of its outlines are answered, how many results came of it, and its tasks by where they stand. Below stand its Topics, and under **Feedback** what a session told it, the newest first. The number of results that wait for you leads to the first of them on Home. [Pause and Approve](answer-research.md) are the only buttons there, and a proposed goal leads to Home.

### What is opened

- **On a computer** it stands beside the list. Its row is marked there, or the row of the goal or the list that holds it, and the way back above it leads to that one. When a reading moves the row, it stays marked, and in view if it was. **In one column** it is a page of its own, with the same way back.
- A task that is opened again is read again.
- Without `schedules` the page does not read the goals, and says so.
- **A date** is in numbers, the day before the month, as 08/01, with the year only when it is another one. A time is 20:37, and both together are 20:37 08/01. In a reason a date stays as it is inside an address, a path or a command: one in backticks, or with an option such as `--since` before the date or right after it.

### A report

Below the text stand **Asked now**, **Still missing** with each point of the outline that is not answered, **What came of it** and **Sources**. "More may be asked now." stands below the questions where one may be missing. The contents are folded above the text, and a row above them, such as "2 asked now, 3 missing", leads down there.

Under **Asked now**, **Paused** means that each Schedule with a Question of the Topic is paused, **Rests** that those which are not paused pass over it because [its direction holds](../../schedule/docs/a-firing.md#when-a-direction-holds), and **No schedule** that none has one. None of these is said where it is not known, such as where a Schedule could not be read, nor for a report whose file does not say when new results were last looked at (`looked`): that one is written elsewhere.

### A task

- **An opened task** is short enough for one screen, and nothing on it opens or folds. It has, in this order: its name, two small lines of facts, **How it went**, why something failed and what waits for you, **What changed**, **Why**, **Asked for**, and the rows **Full report** and **Earlier changes**.
- **The first line** has the state, the pull requests and the goal. Of more than five pull requests those that are merged or closed, but for that of the change that is shown, are one link to their list. A goal whose file the page does not have reads "Goal not known".
- **The second line** is what the change that is shown used in all: the models, or of one Worker alone its model and its Account, such as "Sonnet 5.6 on Development", then the tokens, the time and the cost. A sum that lacks a part ends in "+", also while a try of a Worker runs or is not confirmed stopped. Of several changes the name of the one that is shown follows, as "Change: " and that name, where it is not that of the task. While a Work of the change runs, "Running for 2 h" stands in place of the time: since its first step began, with the waits between its steps. Until its first Work is read that is since this was admitted, and where that is not known either it says "Running" alone.
- **How it went** is a timeline with a line for each step. At the left stands when each began, and the day above the first step and above each that begins on another day. The line has the name of the step and in a few words how it came out; of a review it says how many important findings its last line counts. Of a step that only ended well there is the name alone, and a screen reader hears "Done". A step that has not begun has no time, and one of more than 20 tries whose first has no recorded time says "Start not known". Of more than twelve steps the newest twelve stand there, and a row such as "3 earlier steps" leads to the report. What is said of an earlier Work and of no step, such as that its steps could not be read, stays there.
- **The reviews and repairs of a change** are in the same timeline. How a Work of it ended, such as "A client cancelled the Work", stands once, at the step that failed or else at its last step.
- **Why a step or a Work failed** stands whole below the timeline, with the name of the step, then the questions that you are asked on the task, each with a link to Home, and why the task stands where it does.
- **What changed** and **Why** show at most three lines of the text, and "…" where it goes on. What changed is in the words of the first Work of the change: where others went on after it, small words beside the heading say so, such as "as first written, 3 repairs since", or the number of reviews where there is no repair. Where the Task cannot be read, or is longer than the 64 KiB of one read, Why is missing and a criterion has its ID.
- **Asked for** says how many criteria are shown. A line has only each that is not shown or not known. Of one that is not shown there are at most two lines, and two of why.
- **Full report** is a page of its own, with the way back to the task. It has first a line for each step, with its Worker, its tokens, its time and its cost at API prices, then **Why** and **What changed** as a whole, what each Worker said with the tries of its step, and each criterion with its evidence.
- **Of several changes** one is shown: the one that runs, else that of the newest Work. **Earlier changes** leads to the list of the others, each with its pull request, its state and its day, and what all of them took and cost. One that failed after the running one began comes first and says why, there and on the opened task, then those with an open pull request. A press shows that change as the task is shown, with how its last Work ended or that one runs, and with the questions on its own open pull request.
- **The address** has `&report`, `&changes` or `&change=<Work>` after that of the task, so each of these pages can be linked and opened again. The row **Full report** names the change too, so its report stays when another change begins.
- **"Shown"** means that a reader of the change said `met` ([criterion verdict](../../work/docs/review.md#the-criterion-verdicts)), and "Not shown" that it said `not-met`. It is no Verdict of a Check. The newest of the two counts, also against the writer, and a later `unknown` does not replace it. The report names the commit that was read, which can be older than the change.
- **Writer:** stands before what only the writer's report says, such as "Writer: shown". Where no reader said `met` or `not-met` of any criterion, the heading says so, such as "its writer says 3 of 4 shown".
- **"Not known"** stands at a criterion that is left to the Check, or of which no report and no reader that was read said anything. One that a report of more than 50 had no room for reads so too.
- A line of How it went that counts criteria begins with "Says": that is the word of the step's own Worker.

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

A product has its limits, each on a line with its value and what it may be, those that are missed first. A missed one leads to its own page, as in **Look at**: what is counted and the last days stand there. Why one is not known stands below it, and below a kept one the task that mends it, while that is open. Below the limits stand its short lists: **Where tasks stopped**, **Spent for each $1 of writing**, the highest first, and then lists of its own, in the order and with the words of its file. A list without rows is not there.

A program outside the Host writes the file, `projects/<project>/operations/<product>.yml` of the Host home ([its form](../src/operations.ts)), and the page only reads it. A file that cannot be used is left out whole, and **Limits** says why.
