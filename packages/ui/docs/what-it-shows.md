---
summary: What waits on Home, how Goals orders research and tasks, and what Operations shows from which files
covers: [packages/ui/src/view.ts, packages/ui/src/work.ts, packages/ui/src/icons.ts, packages/ui/src/page/script/base.js, packages/ui/src/page/script/reasons.js, packages/ui/src/page/script/state.js, packages/ui/src/page/script/parts.js, packages/ui/src/page/script/icons.js, packages/ui/src/page/script/draw.js, packages/ui/src/page/script/dialogs.js, packages/ui/src/page/script/home.js, packages/ui/src/page/script/goals.js, packages/ui/src/page/script/questions.js, packages/ui/src/page/script/quota.js, packages/ui/src/page/script/accounts.js, packages/ui/src/page/script/names.js, packages/ui/src/page/script/projects.js]
---
# What it shows

## Home

What runs is on [Goals](#goals). Home has one row for each thing that waits for you, with a word that says what it is, and its heading counts them. What stops work stands first:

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
- An insight waits for nobody: it has no row here, and stands at its goal.
- "PR 41" or `owner/name#41` in a question is a link only when the question is about that pull request.
- **Something more may wait** stands above the list where a question, a sign-in, a direction or a result may be hidden: it says what was not read or was left out. What hides none of these is not said there. That some of your answers on research were not read stands by itself above the list ([what that means](answer-research.md)).
- An address that begins with `https://` is a link, but not one that was cut.

### Accounts

- `~` stands before a percent that was read over an hour ago, or whose Account no longer tells its quota; "Read 07:00" says when. A window that has begun again since that reading says "has reset" and has no percent.
- **Paused** means that only a time stops the Account: it works again then by itself. The time stands there only where no line below says it.

## Goals

A goal is a [direction of research](../../research/docs/directions.md). The list has them by their state, **Open** for the approved ones, and a goal shows its Topics under **Research** beside its items under **Tasks**. A Topic opens as its report and an item as its task, each with a way back to the goal. A task that is opened again from its goal is read again.

- **Where a Topic stands:** at the goal that its outline names, else at one that lists it, also one of another Project; of several that list it, an approved one comes before a proposed one, and that before a paused one.
- **Where a task stands:** at the goal that its item names, also one of another Project. `todo.list` gives that name, `status` does not.
- **Without a goal** has one row for each Project, and one for what has none, with the tasks and Topics that name no goal, or one that is not there. With a Project chosen, what is for a goal of a Project that is not shown stands there too, under its own Project. So does a running Work that no item holds.
- **Goal not known** has those of which that was not read: the items that only `status` gave, and what names a goal or has an outline in a file that was not read.
- Without `schedules` the page does not read the goals. It says so, and the tasks stand under **Projects**.
- **For you** of a goal, or of what has none, has the questions and the results that wait for you, the results as on Home: proposed, or built and without a word on its use. The proposed insights stand below them, and you [answer](answer-research.md) them there or at their Topic. An insight waits for nobody, so it is not counted.
- **The fact at the right of a goal** is the first that holds: how many questions and results wait for you, without the insights, how many tasks run, or "New today" where something was learned of a Topic today. The row of a Topic says what is wrong with it, else "New today", else when its first answers come or that they are asked now, else "Questions not read", else how many parts of its outline are missing or "Complete". Without an outline it has the day of its report or of its newest answer, else "Paused" or "No schedule".
- Of the tasks those that run stand first, then those that wait, those for you before the others, then those that are done. A task waits for you while a question is asked on it, or for the merge of an open pull request of it. A question that is asked now stands at its Topic, not among the tasks.

### A report

Beside the text, or below it in one column, stand **Asked now**, **Still missing** with each point of the outline that is not answered, **What came of it** and **Sources**. "More may be asked now." stands below the questions where one may be missing. In one column a row above the text, such as "2 asked now, 3 missing", leads there.

Under **Asked now**, **Paused** means that each Schedule with a Question of the Topic is paused, **Rests** that those which are not paused pass over it because [its direction holds](../../schedule/docs/a-firing.md#when-a-direction-holds), and **No schedule** that none has one. None of these is said where it is not known, such as where a Schedule could not be read, nor for a report whose file does not say when new results were last looked at (`looked`): that one is written elsewhere.

### A task

- **An opened task** has Why, What changed, How it went with a line for each step, and Evidence with the criteria that are not met first. Where the Task cannot be read, or is longer than the 64 KiB of one read, Why is missing and a criterion has its ID.
- **A tick in Evidence** means that a reader of the change said `met` ([criterion verdict](../../work/docs/review.md#the-criterion-verdicts)). It is no Verdict of a Check. The newest `met` or `not-met` counts, also against the writer, and a later `unknown` does not replace it. Opened, the criterion names the commit that was read, which can be older than the change.
- **Writer:** stands before what only the writer's report says, such as "Writer: met". Where no reader said `met` or `not-met` of any criterion, the heading says "the writer's word" and counts none as met. A line of How it went that counts criteria begins with "says": that is the word of the step's own Worker.

### Files that are read

What Goals shows of research comes from files in `projects/<project>/research/` of the Host home. A program outside the Host writes them, and the Host in [the Projects given to it](../../research/README.md#contract); the page changes none of them: `directions/<direction>.yml`, `topics/<topic>.yml` and `outcomes.yml` ([their form](../../research/src/learning.ts)). The page does not show the [rounds](../../research/docs/rounds.md) that the Host asks. A file that cannot be used is left out whole, and of `outcomes.yml` the single entry. A Topic ID that is not made of lowercase letters and digits with single hyphens between them is left out too, and counted. The page then says so, on the list and at the goal or the Project: "2+ topics" where a Project may have more without a goal, **Not known** in place of a part, and why. Where the list of a Project was not read whole, each goal says that a task may be missing. Fields that are not shown, such as `private` of a direction, are not given to the page.

## Operations

A product has its limits, those that are missed first, and beside them, or below where there is no room, its short lists: **Where tasks stopped**, **Spent for each $1 of writing**, the highest first, and then lists of its own, in the order and with the words of its file. A list without rows is not there.

A program outside the Host writes the file, `projects/<project>/operations/<product>.yml` of the Host home ([its form](../src/operations.ts)), and the page only reads it. A file that cannot be used is left out whole, and the page says why.

### Schedule

A row below the products leads to the questions of research: those asked now and those to come, by day. Its number is of those asked now ("2 now"), or with none of those to come ("5 to come"). It ends in "+" where more of the ones it counts may be there, and is missing where none is known and some may come. Questions that rest have no day there: a line below names each of their Topics with why, and the others stand at the times that they leave. Whether a direction holds is counted anew at each reading, as after an answer you give on the page, so it can differ from [`held`](../../schedule/docs/a-firing.md#when-a-direction-holds), which is of the last Firing.
