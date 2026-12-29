# ui

The dashboard: one page, for a computer or a phone, that shows how System is doing. It reads System and submits
nothing to it. When it is set up for it, it can also write [the label of an Account](#save-a-label-on-the-page),
[merge a pull request you approve](#approve-a-merge-on-the-page), [edit the Schedules](#change-the-schedules-on-the-page)
and [their Questions](#ask-and-rest-questions-on-the-page), and tell [what each release brought](#changelog).

**Open it beside the Host, also on a phone.** The Host runs the page itself and gives it an HTTPS address inside your
tailnet, which any device signed in with your Tailscale login opens. Add to `~/.system/cordis.patch.yml`:

```yaml
- id: ui
  config:
    allow: you@example.com
    serve:
      https: 8443
```

The Host's log then says the address. On Linux `tailscaled` has to run as the user of the Host, else each connection
is closed. Before you do this, read
[Open the dashboard](../../docs/operations/setup.md#open-the-dashboard): the steps, what to look at on a shared machine,
how to turn on the rest, move the page and take it away. On an iPhone, Share and "Add to Home Screen" in Safari then
[make it an app](#on-a-phone-and-with-a-finger).

**Open it by hand,** on the Host's machine, from a checkout or an install: `node packages/ui/bin/ui.ts`, then
`http://127.0.0.1:8787/`. [Run it by hand](#run-it-by-hand) has the options, another device and a socket.

**Its pages:**

| Page | Shows |
| --- | --- |
| [Home](#home) | What waits for you, what System found in itself, and what quota is left |
| [Tasks](#tasks) | The work list of each Project, and what was done for each task |
| [Research](#research) | What was learned, the questions in use and the answers of research, by Project and topic |
| [System](#system) | Whether System is well, what needs a look, open pull requests and failed Works |
| [Changelog](#changelog) | What changed in System; opened from System, only with its setting |

Below: what the pages show, what a press can [change](#what-a-press-changes), how
[approving](#approve-a-merge-on-the-page) works, and from [the row of the Host](#the-row-of-the-host) on the settings
and the rules that a change of the code must keep.

## What it shows

- **Old and unread.** A view over 10 minutes old tells nothing of now: a line above the page says how old it is, and System
  "3 h old, not known now", never that it is well. The round arrow at the top right, "Read again" to a screen reader, asks
  for a new view. The time of the view stands there only while System is read. What could not be read is said to be not
  known, never to be none, and what a list left out is counted, or "at least" is said. What an older Host lacks is said
  once, in plain words, on System and where the part would be.
- **Names.** The [label](#names-of-accounts) of an Account stands for its ref, also in what a Work waits for and in the
  reason of a Work or an Attempt. The reasons of tasks and Schedules, "Most common reasons" and notes name a ref as System
  gives it.
- **Times and IDs.** A date that is not today's has its day and month, and one in another year its year. An ISO time in the
  reason of a Work or a Schedule is said as every time of the page is. In a reason of a task or a Schedule a Work ID reads
  "a Work"; where the Host itself says one at the start of a task's reason, "its last Work failed" or "2 Works run".
- **Text of others** is shown as text, and only an `https` address is a link; an answer of research may also link to `http`.
- **Dialogs.** A row opens a dialog. Those of an Account, a Schedule, a task and a failed Work say when what they show was
  read. What opened a dialog has the focus again when it closes, or the heading of the page where that is gone. A new view
  is drawn over the old one: an open dialog, folds, filters, the focus and what was typed stay.
- **Addresses.** Each page has its own (`#home`, `#tasks`, `#research`, `#system`, `#changelog`), and an open task too,
  `#<page>?task=<project>/<id>`. `#health` becomes System, `#accounts` the quota on Home and `#project-<name>` Tasks with
  that Project's filter.

### Home

Home holds what waits for the operator, what System found in itself and what quota is left, and nothing else. With three questions, a signed-out Account
and six Accounts it is to be at most 850 points high at 402 x 714; no test measures that.

**What waits.** The heading counts it: "3 things for you", or "3+" where more may wait, because notes or sign-ins were left
out, cut or not read, the last read failed or the view is old. Without a row it is "All quiet", or "Not known what waits"
where more may wait. The line under it is [how System is](#system), and leads there.

First come the questions and notes under "Asked of the operator" in the
[notes](../../docs/operations/coordinator-notes.md#the-notes) of each Project, those with a date first, newest first; then
the Accounts that are signed out. Each is one row of at most two lines, and [on a computer](#on-a-computer) of one:

| Row | What it reads |
| --- | --- |
| A question or note | Its text from the first word, cut at the end of a word with "…". The page does not judge what it asks: what is not seen is behind the "…" |
| One that is nothing but "Merge PR 41?" or "May PR 41 be merged?", with at most one word recommended, whose one pull request is of a repository that `status` lists or the page can approve in | "Merge PR 41?" and, where known, its title |
| A signed-out Account | "Sign in", its name and since when it was seen so |

A press on a question shows it whole: the Project, how long ago it was asked, the title of each listed pull request it
names, "I recommend: …", its options, "Review PR 41" where the page can [approve](#approve-a-merge-on-the-page), and the
rest under "Why". You answer it in the chat with the Coordinator.

A question or note that begins "Sign in to Muse 1 again?" is left out, of the heading too, while the row "Sign in" of that
Account stands there; the dialog of the Account then has its whole text, with its Project and when it was asked. It may name the
Account by its ref, its label, or "Muse 1" for `muse-website/1`. It stays when it has a second question mark, options or an open
pull request, was cut, or has a name that an Account without such a row has too. A sentence after the question that asks for
more without a question mark does not keep it. A label does not count while the Accounts are not read, since another one may have it.

How a text of the notes is read:

- An item begins with `-`, `*` or a number. `<date> <time> UTC: <question?> Recommend: <answer>.` is a question; another
  date in front is said as it is written. A note in brackets between the date and the colon is not shown. An item of another form shows its first sentence, at most 160 characters. What
  follows an empty line, or an indented list or sentence below, is its "Why".
- A question in prose right before a numbered list has the entries as its options. Other prose before the list is an item
  when it holds a question; else System says that the notes hold more than is shown.
- `Nothing.`, `None.`, an empty text, and a Project without `HANDOFF.md` or without the heading ask nothing.
- A recommendation over 200 characters is cut, and whole under "Why". One that `status` cut is said to be cut.

**Which pull request a text names.** Its address and `owner/name#41` name one. `#41`, "PR 41" and "pull request 41" do so
only where `status` lists exactly one repository. No rule on words can rule out that such a number is of another one, so the
dialog says which pull request each button reads. One that `status` does not list has a button only in the repository the
page approves in, and only where `status` does not list all that are open there: else it is not open any more. Named
only as a bare `#41`, which may be an issue, or by a number that the text says is of another repository, it gets none.

A question leaves Home by itself only when that is sure: one of its pull requests was merged by a press or found merged or
closed by a read, no other it names may be open or an issue, and nothing else in it could name one, such as a digit or a
`github.com` in another form. One still in the notes 30 minutes later is shown again. What a row says after a press
is [below](#what-the-rows-say-of-a-press).

**What System found in itself.** Below what waits, one quiet line for the items of the work lists that have
[`found`](../../docs/operations/coordinator-notes.md#the-list-of-the-work), the day on which System found a fault in itself. It asks
nothing and does not count in the heading. Without such an item in any Project there is no line.

| Line | When |
| --- | --- |
| "System found 2 faults in itself today" | So many items have today as `found`. "At least" is said where a list was not read or left out, the last read failed or the view is old |
| "Nothing found in System today" | No item has today, and none of these holds |
| "It is not known whether System found a fault in itself today." | No item has today, and one of these holds. For a list this is said also when no item with `found` is known |

Under it is a row for each such item that is not done or was done today: at most three, the open ones first, then the newest
found; "2 more in Tasks" counts the rest. Today is a day in the time zone of the device, as every time of the page is. A row
has the title and where the repair stands, and leads to the pull request, or without one to the task:

| Words | When |
| --- | --- |
| "draft #41", "open #41" | A pull request is open; "draft" where `status` lists it as one |
| "merged", "done" | It is done, with a merged pull request or without one |
| "being repaired" | It is in progress and no pull request is open |
| "to do", "waiting", "later", "stalled", "not known" | As on [Tasks](#tasks). ", #41 closed" follows where one was closed and none merged |

**Quota.** One line for each Account that a command signs in, Claude Code or Codex; those that can work first. It is called
by its label, else "Claude 2" for `claude-code/2`. A dot says that a Work runs on it. Then come the 5-hour and the weekly
window, each with a meter and the percent used; "–" is a window that has reset or is not known. A mark on a meter is the
ceiling at which System gives the Account no new Work. At 80%, the default of the [`work` row](../work/README.md#config),
this row has none; the dialog says each ceiling under 100.

| Words | When |
| --- | --- |
| "signed out", "out of quota", "resting", in place of the meters | It cannot work, and no time is known at which it can |
| "back 14:00", in place of the meters | It cannot work until then |
| "at its ceiling", in place of the meters | A window reached System's ceiling, also where its state does not say so yet |
| "quota not known", "no number", in place of the meters | It has no reading, or one without a window |
| "~35%", dimmed | The reading was more than an hour old when System was read, or its state is `blind` |
| "reset expires" | A free limit reset expires within 48 hours |
| "other 96%" | A window without a column here is fuller than both that have one |

Below, "13 website accounts" opens a list of the Accounts that no command signs in.

**The dialog of an Account** has its name, ref and email, the field of its [label](#save-a-label-on-the-page), its
state, each window that has not reset with when it resets and the percent used, its limit resets and the Works that run
on it. An `over` Account with no window used up reads "Kept in reserve": a reading does not say why an Account is
`over`. Limit resets are those of the quota reading where it tells of any or says that none is left, else those of the
[names file](#names-of-accounts).

### Tasks

Every item that `todo.list` gives for each Project; for a Project where that failed, what `status` gives, and the page says
how many are left out. Items done over 7 days ago are only counted.

- **The states** stand in one order on the board and in the table: In progress, Stalled, To do, Waiting, Later, Done, and Not known
  where a task has it. The filter has it [on a computer](#on-a-computer); else it begins with Waiting.
- **The board** has a column for each state and its first 30 tasks; without the [layout of a computer](#on-a-computer) it is one
  list with the first 10 of each. A task is its title, its Project and how long ago its newest Work
  began, or when it is due, with a sign for "Running", "Failed" or "Stalled".
- **The table** has every task, sorted by a press on a heading (on a phone by "Sort"); "Usual order" goes back.
- **Find a task** looks for each word typed in title, ID and Project, without regard to case or accents. Filters for
  Project, status, Worker and due date hold for board and table and stay over a read. One whose value no task has any more
  is set back. "Nobody" leaves out a task whose Worker is only not known.
- **Later** holds the tasks that are put off: those waiting or to do whose
  [`when`](../../docs/operations/coordinator-notes.md#the-list-of-the-work) begins with `after-`.
- **Stalled** is a task in progress on which nothing goes on: nothing further is linked, or its last Work failed, was cancelled or was not
  published while nothing runs, no pull request is open or of unknown state and nobody wrote `doing`.
- **Written by hand** marks a reason that rests on words of the list, not on a Work or pull request; on a computer only the dialog
  of the task says it. A number in a reason
  links only to the pull request it surely names.
- **Running Works** are a fold: each with its step, when it began, its Project and Workers, or the tag "Host" while a Check
  of a Work that was read one by one runs. An Attempt that is not confirmed
  stopped is not at work. A Work that was not read one by one may read "At the Check", which does not say that it runs.
  A press on one opens [its steps](#the-steps-of-a-work).
- **Published changes beside the tasks** are a fold of the `development` Works with a pull request that no task there names.
  It says what it may leave out, such as changes that Schedules published. A press on one opens its steps too.

### The dialog of a task

The state with its reason, the pull requests, and the Works, newest first, 10 at a time. Of more than five pull requests,
those merged or closed are one fold under the others, such as "44 merged or closed". A repair and a review stand under
the change they belong to. A Work folds out its ID, why it ended or what it waits for, [its steps](#the-steps-of-a-work)
and what it published. The Works are read when the dialog opens and not again; its state and pull requests follow the page.

Long texts are cut, and what is left out is counted: evidence at 1500 characters, 20 Attempts of a step, 50 criteria of a
report. A Work whose result was published again after its end has no duration, since when it ended is then not known. "This task is not in the list" is said only of a
list that was read whole.

### The steps of a Work

They look the same in the dialog of a task, of a failed Work, of a running Work and of a published change.

- **All steps** is the total: how long they ran together and what they cost, such as `$3.20, 1 step without a cost`.
- **A step** is one row: its name, and below it the model in short, the Account, the time and the cost of all its tries
  together, and how many tries where there were several: `Opus 5.6 · Claude 3 · 6 min · $2.10`. A Check says whether it
  passed and how long it ran, and a step of a program of the Host says "Host". One that runs says since when, and one that
  failed why.
- **Rounds** count from 2: Check, Review, Repair, Check 2, Review 2, Repair 2.
- **Opened**, it has each Attempt: when it began, how long it ran and how it ended, the whole name of its model, the tokens
  in, how many of these came from the cache, the tokens out, the cost, why it failed, and the criteria of its report with
  their evidence.

`claude-opus-5-6` is said as Opus 5.6; the name of a model in any other form stands as it was recorded. The time is what
the Worker reported, else from the beginning to the end of the Attempt. A cost is what the CLI says the tokens would cost at
API prices, not what is paid, and the dialog says so. What was not recorded is counted as lacking, never as 0: the time of a
lost Attempt, and the cost of every Worker that reports none, such as Codex and the websites. With a Host that does not give the
times of an Attempt, only the newest Check that gave a Verdict has one. A Work that ran and that
the page lists no more keeps the steps and the end that were read; one whose end was not read says "No longer listed". "Read
again" asks for its steps also then.

### Research

The page is divided by Project, by name, and in each by topic. [On a computer](#on-a-computer) the Projects stand at the left
and what is chosen in a pane at the right; on a phone a topic is a page of its own, with a link back.

**Insight and Learning**, only with [`schedules`](#the-row-of-the-host), else said to be not known: the newest insights of all
topics, from the [files of `learning`](#the-files-of-learning), each with the title of its topic and the day. It shows 3, or 8
in the pane, and a button for the rest. In the pane and at its topic an insight is read whole. A press shows why, what to do,
the source and the note of the topic. The note is drawn as the text of an answer is, and also has tables of at most 3 columns,
which fit a phone, and its footnotes as a numbered list at the end; a wider table stands as it is written, and what a row has
beyond the head stands in its last cell. A quotation that begins with `[!word] Title` begins with the title in bold, or without
one with the word.

**A row of a Project** is a topic with one time: "next", when a question of it is to come, else "answered", the day of its
newest answer or insight. Those with a question to come stand first, the soonest first, then the others by that day. Six are
shown and each further one with a Schedule in trouble, which a sign marks, and a button for the rest. A file of `learning`
that is left out is named below its Project with why. Below the Projects stand what could not be read, and the paused and the
deleted Schedules, each kind in a fold, with how they repeat, where they can be taken up again or put back.

**What belongs to a topic:**

- **A question**: the topic that its file name gives, by the [rule of `reports`](../reports/README.md#questions). A Schedule
  whose questions are not known, or that has none, stands at the topic of its own name.
- **An insight and the note**: the file of `learning`, which also gives the title. A topic without a title is called by its ID in
  words, without the name of its Project in front.
- **An answer**, the first that holds: the topic whose file names its Work in `answers`; that of the question of its Project with
  its title that a Schedule holds and that does not rest; the `topic` of `research.list`, unless that is a Schedule with questions
  of other topics. A paused or deleted Schedule counts too, unless one in use has its name; when questions of it are not read,
  the page says so, and that their answers may stand under another topic. Else the answer stands under "Without a topic", the
  last of its Project. What has no Project stands under "No project", the last of all.

**A topic** has these parts, each only where there is something: "Learned", a fold "Note", "Questions" and "Answers". Its address
is `#research?topic=<project>/<topic>`: a reload keeps it, the back button leaves it, and for one that is not there the page
shows without a topic.

**Questions** has a button "Edit" for each Schedule that holds them, which opens [its dialog](#change-the-schedules-on-the-page);
that says how the Schedule repeats and, beside it, how many of its questions rest, when any does. Below it stand, with the name
of the Schedule where more than one topic or Schedule is meant, what troubles it, whether it asks now, and when a time or its
questions are not known.
Each question has when it comes next, after the first of its Schedule with "about", since a question that fails is asked again
and moves the others. A time that cannot be told is left out: every one while the stored one of the Schedule has passed or is
of another cadence. Where the calendar of this machine does not give the stored one, only the first question has a next time.
At a question whose Task the Host refuses, the Schedule stops, since the Host asks that one again each time: the page says so
with why, and neither it nor any after it has a next time. While the Host does not tell its Schedules, none has. Files that the
Host does not ask are named below. At most 200 files of a Schedule are read, also of a paused or deleted one; the rest are
counted, and then too only the first next time is known.

The dialog says a cadence in words where they are true of the expression (`every 6 hours`, `daily at 08:00`, `Mondays, every
hour from 08:20 to 12:20`), in the time zone of the Host, and else as it is written behind "Expression".

Without `schedules` the page reads no file, so a Schedule has neither cadence nor questions, and its Project is that of its
last Work: "No project" where that was not among those that [the read goes back to](#what-it-reads).

**Answers** has the newest first: 5, and a button for the rest of those read. Each has its title, how long ago it was asked, and
a sign for "Failed", "Cancelled" or "Found nothing". Those that still run are one line, which folds out. The page reads the last
100 answers and says when there are older ones.

A press reads the whole text; until it is in, the conclusion of the list stands there. The text was written by a Worker and
holds words of websites. So headings, lists, quotations, code and bold are drawn from their Markdown, HTML in it is letters,
characters that turn the direction of writing are taken out, and the address of a link is always seen.

### System

It begins with whether System is well, in the words and dot that Home shows too: "System is well", "3 to check" ("3+" when a
part was not read), "2 parts not read", "Host not ready" or "3 h old, not known now". Then a row for each kind of thing
to look at, a link to where it stands: Host problems, stalled tasks, failed Works that have not succeeded since, results
not published, Schedules in trouble (by their own names; the link opens Research). Then rows that open their part below, or [on a computer](#on-a-computer) beside them:

| Row | Its part |
| --- | --- |
| "Not read", only where something was not | Each part, with why where the Host says it |
| "Release 27", with how many changes come next | None: it leads to the [Changelog](#changelog). "Changelog" where the release that runs is none of those known |
| "Open pull requests" | Each with its title, CI and [Review](#approve-a-merge-on-the-page), and how many are not shown. One whose checks passed "waits for its merge", unless work on it still runs, or may because the running Work of a task could not be read |
| "Host" | Whether it is ready, its release and each problem |
| "Failed Works", on a computer "Works, 24 h" with "11 of 662 failed" | The counts of the period, the Works, and the reasons that came at least twice |

**Failed Works** are those of the period that failed or whose result was not published; a cancelled Work is none of them. Works with the same Project, Workflow
and title are one row, which opens them; those that failed and those whose result was not published are two. A row is
settled, and stands last, when for each of its Works a later one of the same work succeeded, a later repair succeeded, or its
task is done. These rules keep that from being said too early:

- A success counts only when it is not known to be unpublished, and none does while `status` counts unpublished Works that
  the page does not have. Of a Work on no page that was read, nothing is said of what came later.
- A done task settles its failed Works. Where the list says on which day it was done, it does not settle one that ended
  later or whose end is not known, nor one of that very day when the Host says that this last Work failed. It settles an
  unpublished Work only when that is its last Work and merged pull requests alone make it done.
- What is not known stands under "Not known whether succeeded since", and the counts then say "+" or "At least". How many
  failed Works are not listed is said.

The page cannot see a second try under another title, a repair or a task that no list names, or a list that was not read.

### Changelog

What changed in System, in the sentences that
[pull requests hold for the operator](../../docs/operations/work-and-clients.md#write-a-task): the release that runs,
"Coming next", what that release brought, with newer ones above it as "not running yet", and "Earlier", a fold for each
older one of the last five. A row is the sentence, its pull request and when it was merged. Changes without a sentence are a
fold, "25 changes inside System". Older releases and changes that were not read are counted, with a link to GitHub.

The page shows what [`bin/changelog.ts`](#tell-what-each-release-brought) read. GitHub is read when the page is opened and on
the round arrow, else, while the Changelog or System is seen, when the last read began over 5 minutes ago. Nobody waits for
it: a read that failed leaves the last answer, with why and from when that is.

### On a computer

The page has two layouts, and each window has exactly one of them. A window of 1100 px or narrower, or of 500 px or lower with a
coarse pointer, has the one of the list, in which no column of Home, Research or System is over 640 px wide. Every other window
has the wide one: it takes the width of the window beside the side list, says each thing in one line, and cuts what the line does
not hold with "…"; a press shows the whole. A window that changes from one to the other is drawn anew.

- **Home** is a card of what waits and a card of the quota. A question stands alone, without what is recommended, with its
  Project and one short age at the right: since it was asked, or for an item without a date since its notes changed. A date
  is only in the dialog. Where an approval of its pull request went wrong the row says so, with why where there is room. The
  question has at least half of the row, less what the why takes in a window over 1300 px.
- **Tasks**: each column of the board is at least 208 px wide and scrolls by itself, and the board scrolls sideways where they do
  not fit. A read leaves both where they were. The table has a column for the Project and a dot at the status, and
  underlines a title only under the pointer or the keyboard. The dialog of a task also has its Workers and when it is due.
- **Research**: "Insight and Learning" and the topics of each Project at the left, and at the right the chosen topic, or without
  one the newest insights. A press on another topic leaves the focus on its row.
- **System**: the rows at the left and one open part at the right, the open pull requests until another is opened. A press on
  the open one leaves it open. A part that was opened is open in the other layout too, where several can be.
- **A dialog** is a sheet at the right, as high as the window.

A title on the board has two lines, and the sentences of the [Changelog](#changelog) stand whole.

### On a phone and with a finger

At 820 px or narrower, or 500 px or lower with a coarse pointer, the pages are a bar at the bottom, the filters fold behind
one button, the table is a stack, and a dialog comes up from the bottom, with "Approve and merge" kept in sight. Where the
pointer is coarse, what can be pressed is at least 44 px high; a field's text is 16 px, so that Safari does not zoom in.

From the home screen the page runs under the name "System" without Safari's bars, and a link to another site opens outside
it. It keeps nothing for use without a connection. The manifest is `/manifest.webmanifest`, the icons `/apple-touch-icon.png`
(180 px) and `/icon-512.png`, all answered under the same rules as the page. [`src/icons.ts`](src/icons.ts) draws the icons
when they are first asked for, so the repository holds no binary file.

### Hide emails

The switch on System makes every email on every page read "hidden", for a screenshot: that of an Account, a label that holds
one, which then has no field, and an address in any text. The choice stays in this browser. It hides what is on the page, not
what the browser received: `/view.json` still holds them. An address cut off before its `@` still shows that part.

## What a press changes

Four things, each only when the page is set up for it: a label, the Schedules, their Questions, and a
[merge](#approve-a-merge-on-the-page). Each needs what [a write](#what-a-write-needs) needs.

### A press until its answer

Of the presses on a label, a Schedule and a Question one is sent at a time. Until its answer the page says "Sending…" and
their buttons send nothing. After 30 seconds without an answer they work again.

- **A refusal** is said with its reason, as "Not done" or "Not saved".
- **No answer** (none in that time, a status of 500 or more, or one that cannot be read) is never said to be "Not done". The
  page says that it is not known, reads System again and sends nothing again by itself.
- **Where it is told.** In the dialog of the press while that is open. When it was closed before the answer, and for a press
  on a row, in a line at the end of the window on every page, which begins with what was pressed. It stays until it is put
  away, or the same press on the same thing goes through; loading the page again ends it.

"Review" and "Approve and merge" neither wait for such a press nor hold one back. They have the same time limit, and their
dialog says itself what was sent and [asks for the state](#what-the-dialog-does).

### Names of Accounts

The names file gives an Account a label, an email and the free limit resets the operator knows of. It is JSON, by Account
ref: `ui/names.json` of the Host home for the page of the row, else the file of `--names`:

```json
{"claude-code/3": {"label": "Night work", "email": "someone@example.com", "resets": [{"name": "Full reset", "until": "2026-12-25T07:59:00Z"}]}}
```

| Field | What it holds |
| --- | --- |
| `label` | At most 40 characters, shown in place of the ref |
| `email` | Shown in the Account's dialog and in the list of website Accounts |
| `resets` | At most 20, each with `name` (else "Limit reset") and `until`, a time with `Z` or an offset (else "expiry not known") |

Every field is optional. So that a label never hides which Account is meant, one that shows nothing, that has the form
`name/number` of another ref, or that two entries have is a wrong field. So is an `until` on a day that the calendar does not
have. A file that cannot be read, is over 1 MiB, is no UTF-8 or JSON, holds a key twice, or has a wrong or unknown field is
left out whole: the page shows refs, and System says why, with the number of the entry and nothing that the file holds. An
edit shows without a restart. A key that is no Account of System changes no text of the page.

The file is for the operator alone: mode 0600, outside any repository. Whoever [can reach the page](#what-can-still-reach-it)
can read its emails, so on a shared machine use `--names` with a port only on Linux and with `--allow`.
A backup [does not hold](../host/README.md#the-host-home) the file of the row.

### Save a label on the page

With a names file, the dialog of an Account has the field "Label" with Save; an empty one removes the label. The page writes
nothing else of the file. A label that breaks a rule above, a ref that is no Account, and any save while the file is refused
are refused.

The file is read again at each save and replaced in one step, at mode 0600, laid out anew. Every other field stays. When it
was changed, made or removed since the save read it, the save is refused. A file that is not there is made, and a link stays
a link. A save that was killed halfway can leave a `<file>.<hex>.tmp` beside it, with the emails in it.

### Change the Schedules on the page

With [`schedules`](#the-row-of-the-host), the dialog of a Schedule has:

- **Pause:** takes its entry out of the [settings](../schedule/README.md#settings-and-questions) and keeps it, with "Take up
  again" in the fold of the paused ones.
- **Change:** sets `at`, by a picked cadence or an expression, and `reports` (1 to 100) of a `research` Schedule. "Show the
  next times" checks it as the Host would read it on this machine; "Save" writes what was checked, unless `at` or `reports`
  was changed in the file meanwhile. A picked cadence keeps the minutes at which the Schedule runs today where it can.
- **Delete:** asks once more, then keeps the entry like a paused one, folded away, with "Put back".

"Take up again" and "Put back" follow the Host's [rules of one added again](../schedule/README.md#time-and-state): a stored
time that has passed, a request still pending, or a last Work that failed and was not asked again, goes at once. The row says
before the press what it will do, as far as the state file tells. The page changes no other field, and leaves the state files
in `<Host home>/schedules/` and a Work that runs alone.

After a write the page says that the Host takes it over within seconds, until a read shows it. When the Host refuses the
settings, Research and System show its reason.

**The files.** Only the entry asked for is changed in `<Host home>/cordis.patch.yml`; every other byte stays, comments and
order included. The file is replaced in one step with its mode, and a link stays a link. Nothing is written, and the page
says why without quoting the file, when:

- it does not hold one row `schedule` with a list of `schedules`, or it changed since it was read;
- the change cannot be made to that entry alone, as with an anchor or alias of another entry, or a value with a tag such as
  `!!js`; to add, pause, delete or put back one, the list has to be lines that begin with `- `;
- `at` never elapses or is not valid, or the Host would not take the `reports`;
- a file would be over 1 MiB, or is a link to nothing.

An edit by another program in the instant between the last look and the replacement is lost.

A paused or deleted entry is kept as it was written in `<Host home>/ui/schedules-aside.yml` (mode 0600). It is written there
before it leaves the settings, and leaves it only when it is in the settings again: after a stop between the two it is in
both, and shown as running. A name that has an entry again is not overwritten.

### Ask and rest Questions on the page

With `schedules` too, Research has a round button, "Ask a question", and the dialog of a Schedule lists its
[Questions](../schedule/README.md#settings-and-questions).

**Ask.** The form offers the Projects that the page lists and that the row `work` of the settings file names as a workspace:
the Host admits no Work of another. It takes the fields of a
[`research` Task](../../docs/operations/work-and-clients.md#ask-for-research) (a title of at most 300 characters, each other
field 20,000); evidence, context and limits begin with a text of the
[rules for a Question](../../.agents/skills/research/schedules.md#write-a-research-question). **The text goes to outside
websites, so nothing private belongs in it.** It is asked in a `research` Schedule of the Project, or in a new one with a
name and a cadence. What was typed stays until its Question is added or the page is loaded again.

Before anything is written, the brief is checked with the schema the Host uses at admission, and a new Schedule with the
Host's check of its entry. Refused are also:

- a name of a new Schedule that an entry, a paused or deleted one or a state file in `<Host home>/schedules/` has: the Host
  would take up that state, and a stored time that has passed fires at once;
- a title that another Question of the Project has, active or resting, also in a Schedule that is paused or deleted:
  [reports](../reports/README.md) matches a result to a Question by its title alone, so a late answer would be written as
  the answer to the other. The page does not compare with a file over 1 MiB, a link out of `schedules/` or a directory it may
  not open; where `schedules/` itself cannot be listed, the press is refused.

The same brief sent again to the same Schedule, while its Question is active, adds nothing and is answered as the first press,
so a press without an answer can be repeated. That of a resting Question is refused, for its title.

The Question is a new file, written under a name that does not end in `.yml` and then given its own, so that a Firing reads
it whole or not at all. No file is written over another. Its name is made from the title: lower case letters without accents,
digits and hyphens, at most 60 characters, or `question` where nothing is left. Where the files are numbered, those at rest
among them, it gets the number after the highest in front, and `z` before that where it needs a digit more, so that it sorts
last; where none is, a title that begins with a number gets `q-`. A name that is taken, also by a file at rest, gets `-2`,
`-3` and so on. A new Schedule gets its Question first and then its entry, so no stop leaves a Schedule without one; when the
entry is refused, the file is taken away again. The page then says when the Schedule fires next and how many Questions stand
before the new one.

**Rest and wake.** "Rest" moves a file into `retired/`, "Wake" moves it back; neither overwrites a file. The last Question
that the Host would take cannot rest: pause the Schedule. One whose title another one has neither rests nor wakes. A file
that is a link is moved by hand. The list has at most 200 of each, with the number of the rest, and an entry that is no
Question with why.

The page writes nothing for a Question outside `<Host home>/projects/<project>/schedules/` but the entry of a new Schedule. A
directory on the way there that is a link is refused; that of one Schedule may be a link to a place below that `schedules/`.

## Approve a merge on the page

With [`approve`](#the-row-of-the-host), "Review" stands on each open pull request of one repository, on System and in the
dialog of [a question that names one](#home). Where System does not list them all, a field takes a number. A press reads the
pull request; "Approve and merge" then merges exactly the head that was shown, through
[`bin/approve.ts`](#merge-what-the-operator-approved), which reads all evidence again.

**Set it up** beside the Host as the [setup guide](../../docs/operations/setup.md#open-the-dashboard) says: the Host's
machine needs Linux, `serve`, and `git` and `gh` on the Host's `PATH`, `gh` signed in under the Host's `HOME` to an account
that may merge and comment. The checkout decides which repository is merged in, so name the same one in `repository`; a read
that gives the address of another is a read that failed. For a page on another device, see
[a bound SSH key](#approve-from-another-device).

### What the dialog does

From the top it shows the title and head with links, the gate's answer in words ("Can be merged", "Can be merged if you
agree", "Cannot be merged yet"), who acts next, then:

- **Still waited for:** what the gate's `missing:` lines say, each cause once, in short words. "You have nothing to do now."
  stands only when each has a cause that ends without the operator. An open conversation, a check that waits for a person
  and a line the page does not know may wait for you.
- **Yours to decide:** an item for each `ask:` line. Lines that differ only in their path are one, with the paths folded.
  What reviews name is said once, that of an earlier head apart, with a link to the pull request, whose comment has more.
- **Its check ran before the newest changes of dev,** where that is all the gate misses: the button is there all the same.
- **Approve and merge,** only when nothing else is missing.
- **The lines as they were given,** folded: every line of the gate, whole. A line of a form that the page does not know also
  stands whole above.

A pull request that is no longer open is said to be merged, into which branch, or closed, with nothing of what a merge needs.
From a press on, nothing of the read before it is shown but its lines in the fold.

**What holds for a press:**

- The server takes a press only for a number and head that a read of the last 30 minutes answered with `merge` or `ask`, and
  only from a page that showed that answer with those reasons. It sends the command what it read itself.
- When the gate now gives what was not shown, nothing is merged, and the dialog shows the new answer.
- Two presses for one head on one page, also when two devices have it open, are one approval. A second page,
  [run by hand on another device](#approve-from-another-device), keeps its approvals in the Host home of that device: a press
  there is an approval of its own, and neither page shows that of the other. One merge runs at a time; the others wait, and the one
  due longest goes next.
- One press is enough: no time ends it. It ends when the pull request is merged or closed or has another head or base, the gate
  gives an `ask:` line that was not shown, it was ready when it was read for the approval, or at a try since, and is a draft
  again, you take it back, or marking it ready, the comment, the merge or a read after one of these was sent fails, or the
  command starts and gives no answer.
- While the gate answers `not-yet`, `dev` is red, the checkout or the evidence cannot be read, the lock of the merges cannot be
  taken (`later: true`) or the command cannot start, it is tried again: a minute after each of the first ten tries, then every
  10 minutes.
- **Take the approval back** stands in the dialog while it waits. Then this page sends nothing more for it. An
  approval pressed on a second page, run by hand on another device, goes on until it is taken back there. The outcome of a merge
  that a stop had cut off is then said to be not known.
- Closing the page stops nothing. The command is ended after 11 minutes for a read and 35 for a merge.
- A stop of the page ends what runs. Approvals without an end are in `ui/approvals.json` of the Host home, mode 0600, and go on
  at the next start, also one whose merge ran. A file that cannot be read or written is said on System.
- Only the page that has the lock `ui/approvals.lock` of the Host home reads pull requests for approval, and takes, shows and
  carries out approvals. A page without it, since another page has it, the row's or one [run by hand](#run-it-by-hand), or since
  it cannot be taken, has no approval and no "Review", and says why on System; its server refuses each read and approval. It
  tries every 5 seconds, gets the lock once the other page has ended, also by a kill, and then goes on with the approvals that
  wait in the file. Those of another `repository` stay there for a page of that one. The lock's file stays when a page
  ends, and keeps no other from it. An approvals file that cannot be read then is left as it is until a press.
- After a write that failed, the page writes the file again each minute and at its stop. A page that starts or takes over before
  that goes well would try again an approval that is over: System says so, and so does the dialog, also in the answer to a
  take-back.

**The end** is said as what the command answered: merged; not merged, and why; not sent; or not known, with a link to
look before you do anything else.
"Merged" with a remark means that the command did not carry out the request itself, as when someone else merged. Only a
refusal of the server says that a press started nothing. When a merge ends, the server reads System again.

### What the rows say of a press

The row of a question on Home, and the button on System in place of "Review", follow a press in every browser and after a
reload, until 30 minutes after its end:

| Words | When |
| --- | --- |
| "Merging…" | The press was made, or its merge runs |
| "Waiting for dev", "Waiting for PR 7" | `dev` is red, or another merge runs |
| "Waiting", "Trying again" | The second line says what is missing, or could not be read or started |
| "Merged", "Closed" | The command or a read said so |
| "Not merged" | The command merged nothing; the second line says why |
| "Not sent" | You took the approval back, or the dashboard refused the press |
| "Not known" | The command does not know, or the press got no answer |

A question that names several says first what goes on, then what went wrong, else how many are over: "1 of 2 merged". The rows
read this from `approve` of `/view.json`: `presses` and `closed`, whose fields [`src/approve-button.ts`](src/approve-button.ts)
names (`Told`). A dashboard started again knows only the presses that have no end.

### Merge what the operator approved

`bin/approve.ts` reads the evidence of one pull request into `dev` again and merges only the head it is given. It runs on the
Host's machine and needs what the [gate](../gate/README.md#run-it) needs: a serving Host in `SYSTEM_HOME`, `git`, and `gh`
signed in to an account that may merge and comment. Its argument is a checkout whose `origin` on `github.com` names the
repository; `--gate <file>` and `--limit <seconds>` (for every step) are part of the setup too:

```sh
node ~/.system/current/packages/ui/bin/approve.ts <checkout>
```

**Whoever can run it can merge**, and its comment says "approved on the dashboard". It does not know who asks. It reads one
line of JSON from standard input and writes one. It takes nothing of a request from its arguments or from
`SSH_ORIGINAL_COMMAND`.

| Request | Answer, beside `ok` |
| --- | --- |
| `{"do":"read","number":7}` | `number`, `title`, `head`, `url`, the gate's `answer` and `reasons`, and `ready: true` for one that is no draft. Of one no longer open, `closed` holds `merged`, `into` and, when merged, `commit`, beside `answer` `not-yet` |
| `{"do":"merge","number":7,"head":"<40 hex>","answer":"ask","reasons":["ask: …"],"ready":true,"pressed":"2026-01-15T10:00:00.000Z"}` | `number`, `head`, `url`, `merged` (`true`, `false` or `unknown`) and a `reason` for what did not go as asked; the gate's `answer` and `reasons` when they stopped it, with `unshown: true` for what was not shown; `later: true` when this run sent nothing and the same request can be made again, with `red: true` when `dev` is red; beside `unshown` and `later`, `ready: true` for one that is no draft; `recorded: true` when it did not succeed after the command saw the comment written, but not after a signal |

`ok` is `false`, with a `reason` and exit status 1, when the request was not carried out. `merged` is left out only by a `read`
that failed: a line that is refused has `merged: false`, and a command that a signal ended `unknown`, also when it read.
Refused before anything is asked are a request with another field, a second line or one over 2 MiB, a `ready` that is not
`true`, and a `pressed` of another form or over a minute in the future, by the clock of the Host's machine.

#### What a merge needs

It merges when all of this holds, and otherwise merges nothing:

- the pull request is open, goes into `dev`, and its head on GitHub is the head named; this is read again after the gate,
  before the comment and right before the merge;
- the gate, run now, answers `merge` or `ask` about that head. A `not-yet` whose one `missing:` line is that `check` tested the
  join with an older `dev` counts as the answer without that line, also for a `read`; no other `not-yet` is merged;
- where it answers `ask`, the request's `answer` is `ask` too, and its `reasons` hold each `ask:` line. Fewer reasons
  than were shown stop nothing, and those of `merge` are not compared;
- `dev` is not red: the newest run of `check` that ended there, on any of its last 20 commits and neither cancelled nor
  skipped, succeeded. A newer one that still goes is not waited for. While `dev` is red its repair is not merged here either: a
  Coordinator [merges that](../../.agents/skills/orchestration/SKILL.md#6-merge);
- the comment that [records the approval](../../docs/operations/work-and-clients.md#record-an-operators-answer) is seen to be
  written.

A draft is not merged where the request says with `ready: true` that it was none before. Else it marks a draft ready, writes the
comment, and squash-merges with the head as a condition of the call (`--match-head-commit`), in this order. When it
marked the draft ready and then answers `merged: false`, it makes the pull request a draft again (`gh pr ready --undo`), since
the approval was for one head and the [ready mark](../merge/README.md#the-ready-mark) holds for whatever is pushed later. One
that was ready before, or that its own call found ready already, stays ready. Someone else's mark that comes after that call, or
while that call fails, cannot be told from its own and is undone with it: mark the pull request again.

**A comment without a merge** says that the operator approved the merge of the head it names, at the time of the press. It
does not say that it was merged: that is what GitHub shows. It holds for that head alone; a review that ended after that time
was not there at the press. A request with the same `pressed` writes no second comment; a second press does.

#### After something goes wrong

- **The draft it marked stays ready** where the merge may still go through (`merged` is `unknown`) and where the pull request
  is closed: nothing is sent to undo the mark, and the `reason` says so. When the undo itself fails, the `reason` says after the
  first failure that it is still ready; found merged by someone else then, it is told as merged. After a
  signal it stays ready too, and a later try takes it for one that was ready before.
- **A step before the merge fails:** the command merges nothing, and reads the pull request once more to tell what is there.
  `merged` is `unknown` when that read fails too, or when another merge held the lock to the end of the wait and the pull
  request is still open: whoever holds the lock may still merge it.
- **The comment fails or gets no reply:** its comments are read. Where it is there, the merge goes on; else no merge is sent.
- **After the merge call** GitHub is read, up to three times. Found closed without a merge, `merged` is `false`. Found
  open, it is `false` only when `gh` says clearly that GitHub refused; any other end, a lost connection or a time limit among
  them, is `unknown`, as is a pull request that cannot be read: GitHub can still merge it. Nothing is sent twice.
- **Merged already,** also by someone else meanwhile: told as merged, with what was still sent, or after a failed undo with
  the first failure instead. Merged into another base than `dev`, or at another head: `ok` false, `merged` true.
- **Two merges** of one repository by this command on one machine never run at once. The second waits for the first,
  gives up after 15 minutes of waiting and then sends nothing. A merge by hand is not held back. The lock is an abstract
  Unix socket, so it needs Linux, and elsewhere the command does not merge; it holds within one network namespace;
  another user can take its name, which only denies.
- **Time limits:** 30 seconds for the request and for `git`, 60 for each call of `gh`, 10 minutes for the gate.
- **An end by a signal** ends what the command started, with its process group. SIGKILL ends nothing: a step that runs goes on,
  so read the pull request before asking again.

### Approve from another device

A page run by hand on another device reaches the command with an SSH key for this alone:

1. On that device make a key, not the one that reads the Host: `ssh-keygen -t ed25519 -N '' -f ~/.ssh/system-approve`.
2. On the Host's machine bind its public key to the command in `authorized_keys`, with a `PATH` that holds `git` and `gh`:

   ```text
   command="PATH=/usr/local/bin:/usr/bin:/bin /usr/local/bin/node /home/you/.system/current/packages/ui/bin/approve.ts /home/you/System",restrict ssh-ed25519 <key>
   ```

3. On the device, name the key in the SSH configuration as `system-approve` (`HostName`, `User`, `IdentityFile`,
   `IdentitiesOnly yes`), and connect once by hand so that the key of the Host's machine is known.
4. Write a file with mode 0600 that holds nothing but these two, and start the page [over a socket](#over-a-socket) with
   `--approve <file>`:

   ```json
   {"repository": "owner/name", "command": ["ssh", "-T", "-o", "BatchMode=yes", "system-approve"]}
   ```

On the Host's machine itself `command` can name `node`, `approve.ts` and the checkout, with no SSH. It is started without a
shell; a time limit here ends `ssh`, not what already runs on the Host's machine. Update the
Host first, then the dashboard. On a way back, first move the dashboard to the release the Host goes back to, then the
Host: an older command refuses a request it does not know, and merges nothing.

### What can still reach it

A page that approves or edits the Schedules does so only where its address goes when the page goes: with
[`serve`](#the-address-of-the-row), or by hand over a socket. Else another user of the machine who listens on the port after
the page could serve a page of the same origin, whose script lives on when the real page is back. With `serve` this is left:

- the moment between the end of the page and the end of `tailscale serve`, and the two cases in which
  [that one stays](#the-address-of-the-row);
- a proxy of your own, such as one made with `--bg`, that still serves the same address, or that points at the page's port from
  another. Turn each off;
- a script that somebody left in a browser while such a proxy served the same address. Turning the proxy off does not take it
  away: give `serve.https` a port that no proxy of yours ever served, or, in each browser that opened the address, close every
  tab and installed app of it and then clear its data and cached files.

Who else can read the page, and press where it can write:

- **Every process of the page's user,** which can send any header and take the token from `/view.json`; on the port of the row
  it first needs [the path](#the-path-of-the-row). These include the Workers of the Host while their sandbox is off, and its
  Checks, also a sandboxed one without [`network: false`](../verification/README.md#checks-config): code under review can then
  approve [what the button merges](#what-a-merge-needs), its own among them. With `--approve <file>` each can also read the
  key and run the command.
- **`tailscaled` run as that user,** and so what it passes on. In userspace networking a device of your tailnet reaches every
  port of 127.0.0.1 with headers of its choosing; with `serve` it also needs the path. Your tailnet's access rules narrow which
  devices can. A SOCKS5 or HTTP proxy of such a `tailscaled` lets other users of the machine act on your tailnet as this
  machine: run none on a shared machine.
- **Root,** and whoever holds a device signed in to the allowed login, or controls that account or the tailnet.
- **On the Host's machine,** whoever can run `approve.ts` or `gh` as that user.

## The row of the Host

The row `ui` of the [Profile](../host/README.md#rows) (`@system/ui/row`) runs the page of the same release beside the Host. The
[setup guide](../../docs/operations/setup.md#open-the-dashboard) says how to turn it on, move it and take it away.

| Setting | What it is |
| --- | --- |
| `allow` | The one Tailscale login that is answered. |
| `serve` | Has the row give the page its address, with [`tailscale serve`](#the-address-of-the-row). |
| `serve.https` | The port of the address, such as 8443. |
| `serve.command` | `tailscale` and its options, as a list; default `[tailscale]`. |
| `port` | The port of 127.0.0.1; one that only root can take is refused. With `serve` it may be left out, and the system then gives a free one at each start, so that nobody can wait on it. |
| `names` | The [names file](#names-of-accounts), a path from the Host home; default `ui/names.json`. A path that begins with `~` is refused. |
| `schedules` | `true` lets the page [change the Schedules](#change-the-schedules-on-the-page) and [their Questions](#ask-and-rest-questions-on-the-page); default `false`. |
| `approve` | `repository` (`owner/name`) and `checkout` (a full path): turns on the [button that merges](#approve-a-merge-on-the-page), on Linux alone. |
| `changelog` | `owner/name`: the repository whose releases the page tells as its [Changelog](#changelog). |

Without `port`, `allow` and `serve` the row starts nothing. A page needs `allow`, and `port` or `serve`; `schedules` and
`approve` need `serve` ([why](#what-can-still-reach-it)). A config that does not fit, or has a setting the row does not know, is
refused with a reason that repeats no value: a Host does not boot with it, and a running Host keeps the page it has and says why
in `host.status`. A change that fits is applied by the running Host. `host check` checks the config and starts nothing.

How it keeps the page and the command of `serve` is [`src/beside.ts`](src/beside.ts), which the
[`mcp` row](../mcp/README.md#over-http) uses too.

**The page is a process of its own,** run by the Host's Node in a process group of its own, so it never holds the Host's thread
and Ctrl-C at the Host reaches the Host alone. It reads the Host through its socket like every client.

- **What it is given.** `SYSTEM_HOME`, the Host's `TZ`, the login in `SYSTEM_UI_ALLOW` and the path in `SYSTEM_UI_PATH`: the
  environment, since other users can list arguments. With `schedules` also the Host's `PATH`, so that an `at` is read as the
  Host reads it; with `approve` or `changelog` its `HOME` and `PATH`; with `approve` also `SYSTEM_UI_APPROVE`, which
  holds the repository and the merge command and stands in no file. Nothing else of the Host's environment. The commands it
  starts get `HOME`, `PATH` and `SYSTEM_HOME` alone, so `gh` has to find its sign-in under `HOME`: a `GH_TOKEN` or
  `GH_CONFIG_DIR` of the Host does not reach it.
- **The names file** is made as `{}` with mode 0600 where there is none, and its directory with 0700. What is there is left.
- **Its start and end.** The Host is ready whether or not the page runs. A page that ends by itself or cannot start is started
  again after 10 seconds. The Host's log says `ui: the page runs at …`, or `ui: the page does not run, …` once while the reason
  stays the same and at most every 5 minutes when it changes. On a stop the page gets SIGTERM, and SIGKILL after 2 seconds; one
  whose Host was killed ends by itself.
- **Its commands end with it,** also when the page ends by itself: the row ends the process group of one that the page left. Only
  when the Host and the page are both killed can a command be left, which runs to its own end.

### The address of the row

With `serve`, the row runs `<command> serve --https=<https> http://127.0.0.1:<port>/<path>` in the foreground once the page
listens. `tailscaled` keeps that config only while the command runs, so the address is served only while the page listens, but
for the moment it takes to end the command. It takes no port of the address that something else serves.

The command is ended with SIGKILL as soon as the page has ended, and before the page when the row is changed or the Host stops.
A small process between the Host and the command leads their process group and ends it when the Host is killed. Two things leave
the command: a kill of that process and the Host together, and a program that leaves the group by itself, as with `setsid`.

A command that ends by itself is started again after 10 seconds, and the log says `ui: the address is not served, …`. One that
runs for 2 seconds is logged as `ui: the address is served on port …` with what it printed: read it, since a command that waits
for something and serves nothing yet is logged so too. The login, every email and each part of the path of four characters or
more are left out of the log. The command gets `HOME` and `PATH` alone.

### The path of the row

With `serve` the port answers only a request under `/<path>/`, 128 random bits made anew at each start of the page; every other
one gets 403. The row names the path in the target of the command, and the proxy of `tailscale serve` puts it before the path of
each request, so the browser's address has none. This rests on how Tailscale v1.102.4 joins the two (`ipn/ipnlocal/serve.go` and
`ExpandProxyTargetValue` in `ipn/serve.go`); with one that does not, the address answers 403.

The page puts the path in no answer, error or argument. It can still be learnt from the arguments of `tailscale serve` and of the
process before it, which on Linux every user can list unless `/proc` hides other users' processes; from the environment of the
page, which its user and root can read; and from `tailscale serve status --json`. Without `serve` there is no path.

### The guard of a port

On Linux a port with a login to allow answers only connections that the page's own user made. Before it reads anything, it looks
up the client's end in `/proc/net/tcp`, and closes the connection with no answer unless exactly one line has it, names that user
and has a socket behind it. So is one that is not from 127.0.0.1, and every one while the file cannot be read. A read can miss a
line while others come and go, so a connection without exactly one is looked up up to ten times more, for about a second. One
read answers all that waited when it began.

**So `tailscaled` has to run as the page's own user:** the connections of one that runs as root, or as any other user, are closed.
Where it runs as root, use [a socket](#over-a-socket). [Who passes the guard](#what-can-still-reach-it) is said above.

On another system than Linux there is no guard: any process of any user can connect and send the header, and with `serve` is
kept out only by [the path](#the-path-of-the-row). The page on a port there writes nothing, shows the cadences without a
button, and does not run with `approve`.

### Over a socket

A Unix socket that only you can open needs no guard: `tailscale serve` removes the identity headers a client sent and puts its own
([Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve)). It sends no login for a tagged device or a visitor of
Funnel, and always `Host: localhost`, so `--socket` needs `--allow`.

```sh
mkdir -p -m 700 ~/.system-ui && chmod 700 ~/.system-ui
node packages/ui/bin/ui.ts --socket ~/.system-ui/ui.sock --allow you@example.com --names ~/names.json
sudo tailscale serve --bg unix:$HOME/.system-ui/ui.sock
```

`tailscale` lets only root serve a Unix socket. The directory must be yours and closed to every other user (mode 0700), else the
page does not start; the socket has mode 0600. A socket that nothing listens on is replaced; anything else at the path is left as
it is and the page does not start. The path is at most 103 bytes.

## Run it by hand

It runs from a checkout or an [install](../../docs/operations/setup.md#install-the-host) whose dependencies are installed, on Node
24, and prints its address:

```sh
node packages/ui/bin/ui.ts [--port <n> | --socket <path>] [--allow <login>] [--names <file>] [--approve <file>] [--changelog <owner/name>] [--schedules] [-- <command> ...]
```

| Option | What it is |
| --- | --- |
| `--port` | The port of 127.0.0.1, default 8787; 0 takes a free one |
| `--allow` | The one login that is answered, also as `SYSTEM_UI_ALLOW`, which other users cannot list. The machine itself then no longer opens the page |
| `--approve`, `--schedules` | [Approve](#approve-from-another-device), and edit the Schedules of the page's own `SYSTEM_HOME`. Both need `--socket` and `--allow` ([why](#what-can-still-reach-it)); `--schedules` takes no command |
| `--changelog` | The [Changelog](#changelog), read by the `gh` of the machine the page runs on |
| `--names`, `--socket` | The [names file](#names-of-accounts); [a socket](#over-a-socket) in place of a port |
| `-- <command>` | Reads through this command, which speaks MCP on stdio, in place of the socket in `SYSTEM_HOME` (default `~/.system`). One process of it serves one read |

**From another device:** use a key that is limited to `system mcp --read-only`, made as
[Read from another device](../../docs/operations/setup.md#read-from-another-device) says; `system-host` is a name in your SSH
configuration that uses it: `node packages/ui/bin/ui.ts -- ssh -T -o BatchMode=yes system-host`.

**With a proxy of your own to a port:** `node packages/ui/bin/ui.ts --allow you@example.com`, then `tailscale serve --bg 8787`. On
Linux [the guard](#the-guard-of-a-port) holds here too. `--bg` stays when the page has ended: while nothing of yours listens on
the port, another user of the machine can, and is then handed your requests with your login and shows their page at your address.
So run `tailscale serve --https=443 off` before you stop the page or change its port. Never use `tailscale funnel`, which serves
the whole internet.

## What the server answers

- **With a login to allow,** a request whose `Tailscale-User-Login` is missing or another gets 403 on every path. On a port `Host`
  must also be `localhost`, `127.0.0.1` or end in `.ts.net`, so that a website whose name resolves to this machine reads
  nothing.
- **Without one,** a request that carries that header, or names a host other than `localhost` or `127.0.0.1`, gets 403. Any
  process of any user of the machine can then read the page.
- **With `serve`** a request without the page's path gets 403 too.
- **Every answer** forbids the browser all but the page's own script, style, images and origin, and is not stored.
- **An exception** is answered with 500, and the page goes on. It writes one line, `ui: <name of the error> in <route>`, and
  nothing else of the error or the request.

### What a write needs

A label, a Schedule, a Question, and a read or a merge of a pull request are each a `POST` of JSON that needs all of:

- a login to allow, over the socket or the guarded port of Linux; elsewhere there is no button and every write is refused;
- an `Origin` of `https://` and the `X-Forwarded-Host` of the request, which is the address that `tailscale serve` gives the
  page and sets itself over anything a client sent;
- the token that this start of the page made and gives only in `/view.json`.

## What it reads

One read asks `status`, `host.status`, `worker.list`, `research.list` (one page of 100), `work.list` (200 Works a page, back to the start of
the period of `status`, at most 30 pages), every page of `todo.list` for each Project with a list, and `work.show` of at most
20 running Works and of those they repair. It never asks `account.list`, which shows emails. A dialog reads apart. A task
`/item.json`, a failed or running Work or a published change `/failed.json`, and an answer `/answer.json` (`research.show` and `artifact.read`) are read only
where the last good view lists them, else the answer is 404, as for any path the page does not have. The Questions
`/questions.json`, there only with `schedules`, are those of a Schedule that the settings file has at that moment; for any
other name, and for the three before while there is no good view, the answer is 200 with why in `failed`.

With `schedules` each answer of `/view.json` also reads the settings file, the Question files and the state file of each
Schedule in it, those of the paused and deleted ones, and the files of `learning`; the calendar of the machine is asked for a
cadence again once its next time has passed.

- **Time.** A read ends within 60 seconds, and a read that is over asks nothing more. The task lists and the further pages of
  `work.list` have a third of it. When `status` cannot be read, System was not read; another operation that fails or is late
  leaves its part empty and is named on System. An operation that the Host does not have is no failure. In the page a request
  for the view, an answer or Works ends after 90 seconds, and one for the Changelog after 30; it then says that the
  dashboard did not answer.
- **An older Host.** A page still open after the Host went back to the release before draws the view of that server. What that
  view does not tell, such as which notes hold more than is shown, it does not say, and without the workspaces Research has no
  button to ask a question.
- **When.** The server keeps the last good view in memory and gives it at once, with `reading` while a read runs and `error` after
  one that failed; only without a view does a request wait. It reads again when it is asked and that view is 4.5 minutes old, when
  a page is opened or seen again, on the round arrow, after a write of a Schedule or a Question, and by itself when a merge
  ends. A saved label is put into the view without a read. No read begins within 15 seconds of the one before, but after such a
  write or a merge; nor, while there is a good view, within a minute of one that failed, but on the arrow or after those.
- **The page** asks every 5 minutes while it is seen, every 3 seconds while System is read or a press goes on, and every
  8 where it shows a pull request that it may approve. With `have=<tag>` it is told only what changed. An approval never
  rests on the view: it rests on [the command's own read](#what-the-dialog-does).
- **A command** that does not end when its input is closed is killed, and the read ends only when it is gone.

### The files of learning

`<Host home>/projects/<project>/learning/<topic>.yml` holds what the answers on one Topic taught. A pass outside the Host
writes it, whole and by a rename; the page writes none.

| Field | Holds |
| --- | --- |
| `topic` | The name of the file without `.yml` |
| `title` | The title of the Topic |
| `answers` | May be left out: the IDs of the Works whose answers belong to the Topic, at most 500 |
| `updated` | When it was written, an ISO time |
| `work` | The ID of the Work that wrote it |
| `insights` | 0 to 3 of: `learned`, `why`, `do` (what to do, or `null`), `source` (an `https` address) and `since` (a day, `2026-01-14`) |
| `note` | Markdown: headings, lists, quotations, bold, tables and footnotes, `[^1]` with a line `[^1]: <text or link>` |

A file over 1 MiB, one that is a link, does not parse or has a wrong field is left out whole and named on Research, with why and
no word of it. A field that is not listed here is passed over. A directory `learning` that is a link is not
followed, and of one with over 200 files the first 200 by name are read and Research says how many are not. A file that only
names a Topic which has no insight yet has `topic` and `title`, and may have `answers`: `updated`, `work`, `insights` and `note`
are then all left out. With one of these four all are needed.

## Tell what each release brought

`bin/changelog.ts` reads the line `Changelog: <sentence>` of the pull requests into `dev`, written as [Write a
Task](../../docs/operations/work-and-clients.md#write-a-task) says, and puts each under the release that first held it.
It needs `gh`, signed in to an account that may read the repository, and sends GitHub nothing but reads: `node
packages/ui/bin/changelog.ts <owner/name>`. It prints one JSON line. With `ok` true, and exit status 0, it holds:

| Field | Holds |
| --- | --- |
| `next` | What was merged into `dev` after the last release: `lines` and `inside` |
| `releases` | The last five releases, newest first, each with its `number`, `commit`, `time`, `lines` and `inside` |
| `older` | How many releases came before those |
| `unread` | How many commits of `dev` in what is told have no pull request among those read |

`lines` has the pull requests with a line (`sentence`, `number`, `url`, `time` of the merge), `inside` those without one (`title`,
`number`, `url`), both newest first.

- **A release** is a move of `main`, and the first after `main` was made has the number 1.
- **The line** is the first that begins with `Changelog:` and has a sentence; `none` is none. One over 200 characters is cut.
- **What it reads** are at most the 1000 closed pull requests into `dev` that were changed last.
- **A failure** gives `ok` false with a `reason`, and exit status 1. Of what `gh` says only the HTTP or exit status is told, since
  its words can hold a login or a path. An answer that is cut or of another form is a failure.
- **Time.** All of it ends within 120 seconds, or those of `--limit <seconds>`, given before the repository. At the limit and on a
  signal it ends the `gh` that runs; SIGKILL ends nothing.

## Change the page

A browser gets the page as one answer. [`src/page.ts`](src/page.ts) joins it when the server starts, from the files of
[`src/page/`](src/page), which it names in their order: `index.html`, the markup, with those of `style/` and `script/` in
their places. The scripts are one scope, so each uses the names of the others.

| Subject | In `style/` | In `script/` |
| --- | --- | --- |
| Every page: colours, text, times, hidden emails, the words of a reason, icons | `base.css`, `parts.css` (boxes, tables, fields, folds), `rows.css` (rows, signs, a status, dots) | `base.js`, `reasons.js`, `state.js` (the layout, the address, what was chosen and unfolded), `parts.js` (names of Workers, lines, boxes, folds), `icons.js` |
| [Home](#home) | `home.css` (its two columns), `quota.css` | `home.js`, `questions.js` (what waits), `accounts.js` and `quota.js`, `faults.js` |
| [Tasks](#tasks) | `tasks.css` | `board.js` (a card, the search, the order), `tasks.js`, `works.js` (Works that run, published changes) |
| [Research](#research) | `research.css`, `answer.css` | `research.js`, `answer.js` (the text of an answer), `schedules.js` |
| [System](#system), [Changelog](#changelog) | `system.css` | `looks.js` (what needs a look), `failures.js`, `changelog.js` |
| Dialogs | `dialogs.css`, `question.css` (also text for a screen reader alone) | `dialogs.js` (opens one, and what each button does), `task-dialog.js`, `steps.js`, `schedule-dialog.js`, `question-form.js` |
| [Approve a merge](#approve-a-merge-on-the-page) | `dialogs.css` (the rules of `#appr`) | `approve-dialog.js`, `gate-lines.js` (the gate's lines in plain words), `fates.js` (what became of a pull request) |
| Layouts | `narrow.css`, `phone.css`, `wide.css`, `finger.css` | `state.js`, which asks for the wide one |
| Drawing, reading, sending, events | | `pages.js` (each page put together), `draw.js`, `read.js`, `press.js`, `events.js` |

A new rule or function goes into the file of its subject; one that several pages use, into those of every page. A rule for
one layout alone goes into the file of that layout. Of two rules that weigh the same the later one holds, so `phone.css`,
`wide.css` and `finger.css` stay last. `narrow.css` comes before the styles of the pages, so a rule there can lose to one of
theirs. What runs at once, outside a function, can use only what stands before it. A new file
is also named in `src/page.ts`, at its place in the order.

`pnpm format` formats the styles and scripts too, in lines of 140 characters. It keeps an empty line, which `page.test.ts` reads as the end of a group of rules.
Its lint leaves them out: each file is a part of one program, so a name used in another file looks unused.

Its design, after the skill `frontend-design` of [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) (Apache-2.0):

- Name a thing as the operator knows it, not as the code does.
- Give each word one job, and say a thing once.
- A line, a border or a sign says something about the content, or is left out.
- Keep the pages quiet, and let one thing on each stand out.
- An action keeps its name from the button to its result, and a fault says what is wrong and what to do.
- Before you are done, look at a picture of the page at a phone and at a computer, and take one thing away.

## Limits

- Two pages started in the same instant on a socket that an ended one left can both start; only the later is reached.
- A connection that the guard could not place is closed; the browser asks again when the page is loaded again.
- Of more than 20 running Works, those beyond show only the step and Worker that `status` names, so the Works of an Account may be
  more than its dialog shows.
- What the server knows of reads, and of merges that ended, is lost when it stops.
- A dashboard of a release that knows no lock does not hold back another page.

## Tests

Each file of `tests/` has the name of what it holds: `view`, `names`, `schedules`, `questions`, `peer` (the guard),
`row`, `socket`, `server`, `approve-button` (the server's side of an approval), `approve` (the command, with a stand-in
`gh` and gate) and `changelog`. `page.test.ts` runs the script of the page against a stand-in DOM; it also holds that
each file of [the page](#change-the-page) is joined once, and that a usual Home, with one fault that System found, has
at most 110 words, on a computer 125, and a usual System 120. [`host/tests/ui.test.ts`](../host/tests/ui.test.ts) boots
a real Host with the row. No test calls GitHub or uses a browser: how the page looks is checked by hand in WebKit at 402
x 714 and 874 x 340 with touch, and at 1470 x 820 and 1710 x 976.
