---
summary: What waits on Home, what Tasks counts, and what Operations and Research show from which files
covers: [packages/ui/src/view.ts, packages/ui/src/work.ts, packages/ui/src/icons.ts, packages/ui/src/page/script/base.js, packages/ui/src/page/script/reasons.js, packages/ui/src/page/script/state.js, packages/ui/src/page/script/parts.js, packages/ui/src/page/script/icons.js, packages/ui/src/page/script/draw.js, packages/ui/src/page/script/dialogs.js, packages/ui/src/page/script/home.js, packages/ui/src/page/script/questions.js, packages/ui/src/page/script/quota.js, packages/ui/src/page/script/accounts.js, packages/ui/src/page/script/names.js, packages/ui/src/page/script/projects.js]
---
# What it shows

## Home

It has what waits for you, and below it your Accounts by Provider with the quota of each, and the release. On a computer they stand at the top while the list is empty, and beside it while only rows of Research wait. What runs is on [Tasks](#tasks). The list shows the Accounts to sign in, the [open questions](../../../docs/operations/list-of-the-work.md#ask-the-operator) of the work lists, the longest waiting first, and with `schedules` what waits on Research: each proposed direction, and one row for each other direction with the number of its proposed results of the kinds development and operations, such as "10 to review". Those of Topics without a direction are one row for each Project, named as on Research. A press on one of these leads to its page there, where you [answer](answer-research.md).

- A question stands with its Project, its age and a line of its recommendation. A press opens all of it, with its detail and the links of the pull requests whose merge is asked. You answer in your chat with the Coordinator: the page has no button for it.
- "PR 41" or `owner/name#41` in a question is a link only when the question is about that pull request.
- **Something more may wait** stands above the list where a question, a sign-in, a direction or a result may be hidden: it says what was not read or was left out. What hides none of these is not said there. That some of your answers on Research were not read stands by itself above the list ([what that means](answer-research.md)).
- An address that begins with `https://` is a link, but not one that was cut.

### Accounts

- An Account that a command signs in, such as one of Claude, Codex or Antigravity, has a line for each of the windows **5 hours** and **Week** that it reports, with the percent used and when the window begins again. Another window has a line only where it is fuller than both.
- `~` stands before a percent that was read over an hour ago, or whose Account no longer tells its quota; "Read 07:00" says when. A window that has begun again since that reading says "has reset" and has no percent.
- **Paused** means that only a time stops the Account: it works again then by itself. The time stands there only where no line below says it.
- An Account of a website that reports no window is its name, with why it does no work now. Three or more of one website that have nothing but their name are one line, such as **9 ready**, which opens to them.
- A press on an Account opens the rest: on a computer beside the list, and in a dialog on a phone, or while no question or sign-in waits and no other Account is open.

## Tasks

- **Running** has the tasks of which a Work runs, and each running Work that no item of a list holds. Of these the questions that Research shows as asked now are one line that leads there, and the number of the group counts them. A task stays in **Waits for you** while a question is asked on it, or for the merge of an open pull request of it.
- **Done** counts the tasks that a list says were done in the last 7 days, not the Works that ended.
- **An opened task** has Why, What changed, How it went with a line for each step, and Evidence with the criteria that are not met first. Where the Task cannot be read, or is longer than the 64 KiB of one read, Why is missing and a criterion has its ID.
- **A tick in Evidence** means that a reader of the change said `met` ([criterion verdict](../../work/docs/review.md#the-criterion-verdicts)). It is no Verdict of a Check. The newest `met` or `not-met` counts, also against the writer, and a later `unknown` does not replace it. Opened, the criterion names the commit that was read, which can be older than the change.
- **Writer:** stands before what only the writer's report says, such as "Writer: met". Where no reader said `met` or `not-met` of any criterion, the heading says "the writer's word" and counts none as met. A line of How it went that counts criteria begins with "says": that is the word of the step's own Worker.

## Operations

A product has its limits, those that are missed first, and beside them, or below where there is no room, its short lists: **Where tasks stopped**, **Spent for each $1 of writing**, the highest first, and then lists of its own, in the order and with the words of its file. A list without rows is not there.

A program outside the Host writes the file, `projects/<project>/operations/<product>.yml` of the Host home ([its form](../src/operations.ts)), and the page only reads it. A file that cannot be used is left out whole, and the page says why.

## Research

**What is new** has the insights of all Topics under their days, and **Schedule** what is asked now and what comes under its day. Under each of these a Topic stands once, as a link to it, over what belongs to it. Schedule leaves out a Question of which no time to come is known. Where some to come may be missing, the page says so. The number in its row is of those asked now ("2 now"), or with none of those to come ("5 to come"). It ends in "+" where more of the ones it counts may be there, and is missing where none is known and some may come.

Below them each Project has its directions, and a direction leads to its Topics:

- The small line of a direction is the number of its Topics, or **Proposed** or **Paused**. At its right stands how many results of its Topics wait, such as "2 for you", without the insights. The row of a Topic says it too, in place of its time. **Other topics** are those of no direction, called **Topics** where the Project has none. A sign says what is wrong with one of the Topics behind the row.
- A Topic is of the direction that its outline names, else of one that lists it, also one of another Project; of several that list it, an approved one comes before a proposed one, and that before a paused one. With a Project chosen, it stands among the other topics of its own Project while that direction is not shown.
- **For you** on the page of a direction, and on that of the other Topics, has the proposed results of all its Topics that you can answer, each under the name of its Topic: the best evidence first, and the insights last. It is not there where none is proposed.
- The page of a direction has its state, its goal, For you, its Topics and, under **Feedback**, what you said about it, as the page of a Topic has it too. On a computer the Topics of the row that is open stand below it in the list too.

A Topic with an outline has the part **Outline**: its points with their states, and what was changed in it. A point with an answer opens to the answer, the level of evidence with why, what is missing and the sources, each a link with the name of its site. **Results** at the end of a report, or in its place where there is none, is what came of it: first what is still proposed, which has no word at its right. Here and in For you the results stay in their order until you leave the page: one that you answered stays in its place, and one that comes meanwhile stands below the others.

These are files that a program outside the Host writes into `projects/<project>/research/` of the Host home, an outline also the Host once it had a [round judged](../../research/docs/judgement.md), and `outcomes.yml` once it had a [report written](../../research/docs/report.md), and that the page changes in no case: `directions/<direction>.yml`, `topics/<topic>.yml` and `outcomes.yml` ([their form](../../research/src/learning.ts)). The page does not show the [rounds](../../research/docs/rounds.md) that the Host asks. A file that cannot be used is left out whole, and of `outcomes.yml` the single entry. A Topic ID that is not made of lowercase letters and digits with single hyphens between them is left out too, and counted. The page then says so, on the list, on the page of a direction and on that of the other topics: "2+ topics" where a direction may have more, **Not known** in place of a part, and why. Fields that are not shown, such as `private` of a direction, are not given to the page.

The small line below the name of a Topic says how far its outline is, such as "1 answered, 7 partly". Without an outline it says how often the Topic is asked, worked out from the calendars of its Schedules as they are now:

- It is the share of the Topic: with 16 Questions asked hourly, one that has two of them says "Every 8 h". Several Questions on one day of a calendar that asks on six days a week or fewer count as one time, so five hours each Monday and Thursday are "Twice a week".
- **Paused** means that each Schedule with a Question of the Topic is paused, and **No schedule** that none has one.
- There is no line where this is not known, such as where a Schedule could not be read or the Host refuses a Question of it. Nor is there one for "Other answers", or for a report whose file does not say when new results were last looked at (`looked`): that one is written elsewhere.
