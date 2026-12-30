---
summary: How Home reads a question of the notes, what Tasks and Research count, and what hiding emails leaves visible
covers: [packages/ui/src/view.ts, packages/ui/src/asked.ts, packages/ui/src/work.ts, packages/ui/src/icons.ts, packages/ui/src/page/script/base.js, packages/ui/src/page/script/reasons.js, packages/ui/src/page/script/state.js, packages/ui/src/page/script/parts.js, packages/ui/src/page/script/icons.js, packages/ui/src/page/script/draw.js, packages/ui/src/page/script/dialogs.js, packages/ui/src/page/script/home.js, packages/ui/src/page/script/questions.js, packages/ui/src/page/script/quota.js, packages/ui/src/page/script/accounts.js, packages/ui/src/page/script/names.js, packages/ui/src/page/script/projects.js]
---
# What it shows

## Home

It has what waits for you, and below it your Accounts by Provider with the quota of each, and the release. What runs is on [Tasks](#tasks). The list shows the Accounts to sign in, and what stands under "Asked of the operator" in the [notes](../../../docs/operations/coordinator-notes.md#the-notes) of each Project.

- `<date> <time> UTC: <question?> Recommend: <answer>.` is a question. Of another item the first sentence is shown, and the rest behind a press.
- `#41` in a question can be of another repository than the page takes it for: read in the dialog which one its link opens.
- **Something more may wait** stands above the list where a question or a sign-in may be hidden: it says what was not read or was left out. What hides neither is not said there.
- An address that begins with `https://` is a link, but not one that was cut.

### Accounts

- An Account of Claude or Codex has a line for each window that it reports: **5 hours** and **Week**, with the percent used and when the window begins again. Another window has a line only where it is fuller than both.
- `~` stands before a percent that was read over an hour ago, or whose Account no longer tells its quota; "Read 07:00" says when. A window that has begun again since that reading says "has reset" and has no percent.
- **Paused** means that only a time stops the Account: it works again then by itself. The time stands there only where no line below says it.
- An Account of a website is its name, with why it does no work now. The rest stands in its dialog.

## Tasks

- **Running** has the tasks of which a Work runs, and each running Work that no item of a list holds. A task whose open pull request a question to you names stays in **Waits for you**.
- **Done** counts the tasks that a list says were done in the last 7 days, not the Works that ended.
- **An opened task** has Why, What changed, How it went with a line for each step, and Evidence with the criteria that are not met first. Where the Task cannot be read, or is longer than the 64 KiB of one read, Why is missing and a criterion has its ID.

## Research

**Questions** has those of all Topics: what is asked now, and what comes under its day. It leaves out a Question of which no time to come is known. Where the page could not read all of them it says so, and the number in its row ends in "+" or is missing.

## Hide emails

The switch at the end of Home makes each email it recognizes read "hidden", for a screenshot, in this browser, also one written with a backslash before its signs, as `desk\@example.com`. **It hides what is on the page, not what the browser received:** `/view.json` still holds them, and an address cut off before its `@` still shows that part. An address with marks of Markdown after its `@`, as `desk@**example.com**`, is hidden in a name made from a title, which then can lose its other marks too, and can be shown in any other text, also in the title under the pointer. One without a dot in its domain can be shown in both: look before you share a screenshot.
