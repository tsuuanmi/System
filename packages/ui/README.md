# ui

A dashboard: one page, for a computer or a phone, that shows how System is doing. It
shows what waits for the operator, the running Works and their Workers, the whole work list
of each Project with [what was done for each task](#the-dialog-of-a-task), the research
Schedules, the Accounts with how much of each limit is used, and failures. It only reads
System: neither the page nor its server can change anything
there. The one thing it can write is the label of an Account in the operator's own
[names file](#save-a-label-on-the-page). The package also holds a command that
[merges what the operator approved](#merge-what-the-operator-approved), which the page
does not call.

## Run it

It runs from a checkout or an [install](../../docs/operations/setup.md#install-the-host)
whose dependencies are installed, on Node 24.

```sh
node packages/ui/bin/ui.ts [--port <n> | --socket <path>] [--allow <login>] [--names <file>] [-- <command> ...]
```

It prints its address, `ui: http://127.0.0.1:<port>/`, and listens on `127.0.0.1` alone.
The port is 8787 unless `--port` says otherwise; `--port 0` takes a free one. With
[`--socket`](#over-a-socket) it listens on a Unix socket in place of a port. It runs
until it is stopped.

### On the Host's machine

Without a command it reads the Host through the socket in the Host home (`SYSTEM_HOME`,
default `~/.system`):

```sh
node packages/ui/bin/ui.ts
```

Open `http://127.0.0.1:8787/`.

### On another device

With a command after `--` it reads through that command, which speaks MCP on stdio. Use a
key that is limited to `system mcp --read-only`, made as
[Read from another device](../../docs/operations/setup.md#read-from-another-device) says:

```sh
node packages/ui/bin/ui.ts -- ssh -T -o BatchMode=yes system-host
```

`system-host` stands for a name in your SSH configuration that uses that key. One process
of the command serves one read and is closed after it.

### On a phone

[`tailscale serve`](https://tailscale.com/kb/1312/serve) gives the port an HTTPS address
inside your tailnet, and names the login of the person who asks in the header
`Tailscale-User-Login`. Start the dashboard for your login alone, then serve it:

```sh
node packages/ui/bin/ui.ts --allow you@example.com
tailscale serve --bg 8787
```

With `--allow`, a request whose header is missing or names another login gets 403 on every
path, so the address of this machine no longer opens the page on the machine itself.
Without `--allow`, a request that carries the header, or that names a host other than
`localhost` or `127.0.0.1`, gets 403. Do not use `tailscale funnel`, which serves the
whole internet.

### Over a socket

Any process on the machine can send that header to a port. A Unix socket that only you
can open closes this: `tailscale serve` removes the identity headers a client sent and
puts its own ([Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve)), so
the header that arrives through it is the login that Tailscale proved. It sends no login
for a tagged device or a visitor of Funnel, and to a socket it always sends
`Host: localhost`, so `--socket` needs `--allow`: without it the page does not start and
says why. A request without the login header gets 403.

```sh
mkdir -p -m 700 ~/.system-ui && chmod 700 ~/.system-ui
node packages/ui/bin/ui.ts --socket ~/.system-ui/ui.sock --allow you@example.com --names ~/names.json
sudo tailscale serve --bg unix:$HOME/.system-ui/ui.sock
```

The last command needs `sudo` because only root may serve a Unix socket: `tailscale`
refuses it from any other user, also one set as `--operator`. Your shell puts your own
home in place of `$HOME` before `sudo` runs.

The directory of the socket must be yours and closed to every other user (mode 0700), else
the page does not start and says why; the socket in it has mode 0600. The page prints
`ui: unix:<path>`. A socket that nothing listens on, such as one an
ended page left, is replaced. A path where a page listens, or that holds anything but a
socket, is left as it is and the page does not start. The path is at most 103 bytes.

What can still reach the page: every process of your own user and of root, `tailscaled`
among them, which can send any header; and the people and devices of your tailnet that
`tailscale serve` passes on, of whom `--allow` answers one login.

## Names of Accounts

`--names <file>` gives the page a label and an email for an Account, and the free limit
resets the operator knows of, which the page shows where a reading
[tells of none](#what-it-shows). The file is JSON, by Account ref:

```json
{"claude-code/3": {"label": "Night work", "email": "someone@example.com", "resets": [{"name": "Full reset", "until": "2026-12-25T07:59:00Z"}]}}
```

| Field | What it holds |
| --- | --- |
| `label` | Text of at most 40 characters that the page shows in place of the ref of an Account. The page can [save it](#save-a-label-on-the-page). |
| `email` | Text shown under the label or the ref, in Accounts and in the Account's dialog. |
| `resets` | A list of at most 20 free limit resets, each with `name` and `until`. |
| `name` | Text; without one the page says "Limit reset". |
| `until` | When the reset expires: a date and time with `Z` or an offset, such as `2026-12-25T07:59:00Z`. Without one the page says "expiry not known". |

Every field is optional, and a blank `email` or `name` counts as none. An entry whose key is
no Account of System adds nothing to the page and changes no text of it, such as a branch name
in what a Work waits for.

So that a label does not hide which Account is meant, these are wrong fields: a label that
shows nothing (empty, spaces or invisible characters), one of the form `name/number` other
than the ref of its own entry, and one that two entries have. An `until` on a day that the
calendar does not have, such as 30 February, or at hour 24 is a wrong field too.

The file is read again with every read of System, so an edit shows after the next one
without a restart; where the page can write, an edited label, email or reset shows the
next time the page asks for the view, also after a file that was refused is repaired. The dashboard writes nothing of it but [a label](#save-a-label-on-the-page). When it is missing, cannot be opened,
is not a file, is over 1 MiB, is not UTF-8, is not JSON, has a key that stands twice in one
object or has a wrong field or one that is not listed
above, the whole file is left out: the page shows refs, and Accounts says in one line why,
without repeating anything the file holds. An entry is named by its number in the file.

The file is for the operator alone: give it mode 0600 and keep it outside any repository.
Anyone who can reach the page can read the emails in it: on a port that includes any
process on the machine the dashboard runs on, so do not use `--names` with `--port` on a
shared machine.

### Save a label on the page

With `--socket`, `--allow` and `--names` together, the dialog of an Account (its button
"Manage") has the field "Label" with Save, and an empty one removes the label. Without all
three the page has no field and every write is refused.

Saves are sent one at a time, in the order they were asked for, and each that fails is
said in the dialog while it is open. What is typed while a save is under way stays in the
field.

A write is a `POST /label` of JSON `{"token", "ref", "label"}` that carries all of:

- the allowed login, over the socket;
- an `Origin` of `https://` and the `X-Forwarded-Host` of the request, which is the
  address that `tailscale serve` gives the page (an HTTP one cannot write). To a socket it
  sends `Host: localhost` and the name that was asked for in `X-Forwarded-Host`, which it
  sets itself over anything a client sent. A request without that header cannot write;
- the token that this start of the page made and gives only in `/view.json`.

Anything else is refused and nothing is written. So is a label that breaks a rule above
(the dialog says which and keeps what was typed), a ref that is no Account of System, and
any save while the file is refused.

The file is read again at each save, so an edit made by hand since the last read stays. It
is replaced in one step and has mode 0600 afterwards. Every other field stays, though the
file is laid out anew, indented by two spaces. A file that is not there is made. Where the
path is a link, the file it names is replaced and the link stays. A save that is stopped
halfway can leave a `<file>.<hex>.tmp` beside the file, with the emails in it.

## Hide emails

The switch "Hide emails" in Accounts makes every email on every page read "hidden", for a
screenshot: the email of an Account, a label that holds one, and an address in any text
that System gives, such as a title or a note. The choice stays in this browser. While it
is on, the dialog has no field for a label that holds an email.

It hides what is on the page, not what the browser received: `/view.json` still holds the
emails. An address is found by its form (a name, `@` and a domain with a dot, or one cut off
with "…" after its `@`) or because it is the email of an Account. A text cut off before the `@` still
shows that part, and the address bar is not part of the page.

## What it shows

- The side list stands at the left and the content takes the rest of the window but for one
  margin, which grows with it. Where there is room, sections stand beside each other (on
  Home what is asked and what runs) and lists and the Account boxes of a group stand in
  columns, read from left to right and from top to bottom in the order of importance. A
  line of running text stays at about 80 characters at most. Text and its sizes grow a
  little on very wide windows. At 820 px and narrower the side list is behind "Menu".
- Accounts has a heading for each place where Accounts sign in, which opens and closes its
  group; the websites stand under the heading "Website". Each Account is a box headed by its
  label, or its ref, with the ref (under a label) and the email below, then how many Works
  run on it, its state in the warning colour when it is neither `headroom` nor `blind`,
  "Usage limits" and "Limit resets". The button "Manage" opens the Account's dialog, which
  shows, and where the page can write has the label. When `worker.list` failed, Accounts
  says that the Accounts are not known.
- Each window of a reading that has not reset is a row under "Usage limits": its name
  ("5-hour limit", "Weekly limit" or the Provider's own), when it resets, a bar and the
  percent used. A `blind` Account's row says when it was read. A `headroom` or `blind`
  Account without such a window reads "Gives no number".
- Where `worker.list` gives an Account a ceiling under 100 (the percent used at which
  System gives it no new Work), each of its meters has a mark there and the words "System
  stops at N%". Without one, as from an older Host, or at 100 there is neither.
- An `over` Account is judged by its windows that had not reset when System was read. With
  such a window and none of them used up, it is stopped by System's ceiling and reads "Kept
  in reserve". A window that has reset since the read still counts.
- Free limit resets that have not expired are listed under their Account, with when they
  expire and how many are available: entries with the same name and expiry share a row.
  Where the quota reading in `worker.list` tells of resets, they come from it, also when it
  says that none is left, and those of the names file are not shown for that Account: the
  ones its Provider named, each with its expiry or "does not expire", and the number it
  says are available beyond those, with "expiry not known". Else they are those of the
  names file. Home has a line for each entry that expires within 48 hours; it is nothing
  System waits for. Both need `worker.list`: without it no Account is listed, and no reset.
- A date that is not today's has its day and month, and one in another year its year.
- A label stands for the ref of an Account that the answers name, in running Works, the tags
  of tasks, the steps in a task's dialog, the Account's dialog, Home, and where the text of what a Work waits for names
  the ref. Reasons of failures and of tasks, and notes, are shown as System gives them.
- A sign-in that `status` lists is shown also when `worker.list` failed.
- "Asked of you", on Home and on a Project page, holds the items of each Project's
  [notes](../../docs/operations/coordinator-notes.md#the-notes) under "Asked of the
  operator". An item in the form `<date> <time> UTC: <question?> Recommend: <answer>.`
  is the question as a heading, "Recommended: <answer>" under it where there is one, the
  Project (on Home) and how long ago it was asked. Its detail, as that of any item, is folded
  under "Show the note": what follows an empty line, and, right below the item, the indented lines from the
  first that begins a list or follows a line ending a sentence. A line goes with the text
  above while the question or a `Recommend:` of the item is still to come. A line that begins
  with a small letter begins no detail unless it begins a list. A numbered line begins a list
  where the line above ends a sentence or with ":", or where it is 1 and a 2 follows.
- An item in another form shows its first sentence, at most 160 characters, and folds the
  rest under "Show the note"; an opened fold stays open over a read. It says how long ago
  it was asked when it begins with a date and time as above, else when its notes changed.
- A question in prose before a list is shown when its paragraph, the last one before the
  list, ends with "?" and the list begins with a numbered entry without a date and time as
  above: the paragraph is the question, and the numbered entries from there up to the first one
  that is not numbered, or has a date and time, stand unfolded under it.
- An item begins with `-`, `*` or a number of at most three digits with `.` or `)`. In the first
  sentence of a note, a dot after a number or an abbreviation such as "e.g." ends no sentence
  where the paragraph goes on, nor does "no." before a number.
- Items with a time stand first, the newest first over all Projects, then the others. What
  stands before the first item of a list is not shown, save such a question, nor are backticks,
  the `**`, the `#` of a heading below `##` and the boxes `[ ]` of Markdown; a `**` beside a
  `/`, as in a path pattern, stays.
- The tasks of Tasks and of a Project page have filters for status, Worker ("Nobody" among
  them) and due date, beside the Project filter of Tasks. Each lists only the values that
  occur, and they hold for the board and the table and stay when the page reads again. One
  whose value no task has after a read that knows the task lists, and the Project filter
  whose Project is gone, are
  set back to all and stay so. One whose value no task of a Project page has, holds nothing
  back there. "Nobody" leaves out a task with a running Work whose Worker the page does not
  know. While a filter holds, the page says how many of how many tasks
  are shown and has "Clear filters", which clears the filters that the page has and leaves
  the focus on the first of them; else it says how many tasks there are.
- The table starts in the order of the columns of the board. The heading of a column sorts
  by it and a second press turns the order round, and "Usual order" goes back: Status in the order of the board, Worker
  by the labels or refs it shows, Why by the reason without the words of the next point, Due with "now" first, then the `before-` and `after-`
  days by date, then other words. A day names no year and is taken as the one nearest to
  today, at most half a year away, so December stands before the January that follows it. Empty cells stay last both ways, and
  equal rows keep their order. At 820 px and narrower the table is a stack without
  headings, and "Sort" above it does the same. With headings, only Task and Why break a
  word that is longer than its cell; a status stands on one line, and no word of a Worker
  or a due date is broken. A word of a Worker wider than 24em is the exception: it wraps, so
  that the table stays on the page; from 821 to 960 px that width is 12em.
- The reason of a task whose state rests on words of the list (waiting, doing or done) is
  marked "Written by hand"; of a list that `todo.list` did not give, only waiting and done
  are. One whose state is not known reads "Could not be checked:" and why.
- Home says how many results were not published in the period and how many Schedules
  report a reason, each with a line that leads there. Research shows that reason under the
  Schedule.
- The reason of a failure that the answers do not hold reads "The reason was not read."
- Health lists the failed and unpublished Works among the newest ended ones that `status`
  gives, none of them of a Schedule, and says how many more the period has.
- What could not be read is said to be not known, not to be none: the schedules when
  `host.status` failed, the open pull requests of a repository, and the task lists, also
  beside the tasks that Tasks does show.
- A Schedule whose Project is not known stands on Research alone. A Project without a
  Schedule then says so in place of "No schedule yet."
- A running Work whose Attempt runs shows its step and Workers. What `status` says it
  waits for is shown only while none of its Attempts runs, and one that names a Worker on a
  step that has ended meanwhile is left out. An Attempt that is of an earlier Host and not
  confirmed stopped is not at work: its Worker is not shown on the Work, its Account or its
  task. These are all that `status` lists as such and the one that the Work waits for, so one
  that is cut off the list and not named there still shows. A Work that waits for one keeps
  that text. A Work that was not read one by one and whose `status` names its Check reads
  "At the Check": the page does not know whether the Check runs.
- When `status` left running Works out, the page says how many, on Home, on a Project page
  and in an Account's dialog, and does not say there that nothing is running. They may be of
  any Project and Account.
- A task in progress is under "Stalled" when nothing further is linked, and when its last
  Work failed or was not published while nothing runs, no pull request is open or of unknown
  state and nobody wrote `doing`. With `todo.list`, its Works and pull requests tell this,
  and a list of merged pull requests that is cut in the reason counts as one; other words
  in the reason keep the task "In progress". Of a list that `todo.list` did not give, the
  words of the reason tell all of it.
- A reason names no Work ID. Where the Host itself says one, at the start of the reason, it
  reads "its last Work failed", "2 Works run" or "the Host no longer holds a Work it names";
  elsewhere, as in words of the list, an ID reads "a Work".
- A pull request in a reason is named as the Host says it.
- In the reason of a task, a number that is one of the task's own pull requests (those of
  `todo.list`) links to that one: `#41` only when exactly one of them has the number, and
  none when several do or its address is not known. Any other `owner/name#41` is a link when
  `status` lists that pull request of that repository as open, and `#41` alone only when
  `status` lists exactly one repository and left none out. `item#41` and a number cut off
  with "…" name none.
- A text without a list is one item. The last item of a text that `status` cut ends with
  "…" where the cut is, and says in its fold that the notes hold more. A recommendation,
  in the form above, that the cut may have reached reads "The recommendation was cut; see the note." and what
  there is of it is in the fold. A cut just after a marker adds no item: what stands before it says
  that the notes hold more, and only where nothing does is there an item "…".
- A text or an item that is empty, or says only `Nothing.` or `None.`, with or without
  `- `, counts as nothing asked, unless it was cut there.
- A Project whose notes do not tell has nothing under "Asked of you", and Health names it.
  Without a `HANDOFF.md` or the heading it does not change the title of Home. Where the
  notes could not be read for another reason, Home does not say that nothing waits, and it
  and the Project's page say whose notes those are.
- What `status` left out is counted: the notes of Projects on Home, where the page then does
  not say that nothing waits, open pull requests on Health, and tasks and task lists on
  Tasks and Project pages, in place of "No task here." where no task is left to show.

### The whole list

Tasks, Home and the Project pages hold every item that `todo.list` gives for each Project
that `status` gives a list of, over all its pages, in place of the items of `status`. The
lists are asked at once and have a third of the time of a read, 20 seconds, less after a slow
`status`. For a Project where that fails or takes longer, on any page, or with a Host that
does not know the operation, they hold what
`status` gives, the page says how many tasks are left out and Health says why. Items done
more than 7 days ago are in neither; the page says how many. A column of the board shows its
first 30 cards and has a button for the rest.

### The dialog of a task

The title of a task, on the board and in the table, opens its dialog: the title, the Project
and ID, the state with its reason, the pull requests with their state and a link, and its
Works, newest first. A Work's row says what it was ("Change", "Repair", "Review",
"Research" and so on, with the ID of its Workflow where that says more), the pull request it
published to or reviews, its title, how it ended, when it began and how long it took. A
repair and a review stand under the change they belong to where that change is among the
rows. The row folds out the Work's ID, why it ended or what it waits
for, its steps with each Attempt (Worker, model, duration, tokens, outcome and reason, and
the criteria of its report with their evidence folded), the verdict of the Check with its
duration, and the pull request or comment it published.

- The address names the open task (`#<view>?task=<project>/<id>`), so a link and a reload
  open it, and going back closes it.
- The Works are read when the dialog opens, 10 at a time, newest first, with a button for
  older ones. They are not read again while it stays open; its state, reason and pull
  requests follow the reads of the page, and so does the end of a Work that was read while it
  ran. A read that failed says so and can be asked again.
- "This task is not in the list." is said of a list that was read whole, and of a Project
  that no list here is of when no list is unknown or left out; else the dialog says that the
  list is not known. It says so too when `status` cut a long ID that the open one begins
  with. A task with no Work, whose reason says that the Host holds no
  Work it names, says so in place of "No Work yet."
- The dialog is at most 760 px wide.
- A Work is said to have taken the time from its admission to its last event. A running one,
  and one whose publication was tried more than once, says no duration. A time, Worker or
  title that the answers do not give is left out.
- A long title or reason is cut, evidence at 1500 characters. Of a step, the newest 20
  Attempts are shown, and of a report the first 50 criteria; the dialog says how many more
  there are.
- A running Attempt that the last read did not know to be stopped, or that its Work waits
  for as such, reads "not confirmed stopped".
- Without the whole list the Works are not known, and the dialog says so.

## What it reads

One read asks `status`, `host.status`, `worker.list`, `research.list`, one page of
`work.list` (200 Works), every page of `todo.list` for each Project with a list and
`work.show` of at most 20 running Works, and nothing else of the
[client contract](../api/README.md). It never asks `account.list`, which shows emails.

The dialog of a task has a route of its own, `GET /item.json?project=<project>&item=<id>`,
with `from=<n>` for the Works after the first `n`. It is answered as the other routes are,
to the allowed login alone. It takes a task that the last read listed, asks `work.show` for
at most 10 of its Works, and pages on through `work.list` for a title the read did not have.
A query of another form, or a task that the last view does not list, is 404; where System
was never read the answer says why. Requests for the same Works while they are read share that read,
which fails after 60 seconds.

The server keeps the last good view in memory. It reads again when that view is 4.5 minutes
old, or from a time after now, as with a clock set back, and is asked for, or when the page's
Refresh asks, but not sooner than 15 seconds after the last read began; requests during a read wait for it. A read that takes over 60
seconds fails, and a read that is over asks nothing more. After a failed read the page shows the last good view and says why. The
page asks again every 5 minutes while it is visible, and when it becomes visible with an
old view.

A process of the command that does not end when its input is closed gets SIGTERM, then
SIGKILL, and the read ends only when it is gone.

When `status` cannot be read, System was not read. Another operation that fails or that an
older Host lacks leaves its part empty and is named on the Health view.

## Limits

- Any process on the same machine, of any user, can reach `127.0.0.1`: without `--allow`
  it reads the page, and with `--allow` it can write the login header itself. Use `--port`
  on a machine whose users and processes may read what it shows, or
  [a socket](#over-a-socket).
- Two pages started in the same instant on a socket that an ended one left can both
  start, and then only the later one is reached.
- With `--allow` on a port the name of the host is not checked. A website open in a browser on the
  machine, whose name is made to resolve to `127.0.0.1`, could write the header too if it
  knew the login.
- The view holds what `status` and the other operations hold, such as titles, notes and
  reasons of failures, and with `--names` the labels, emails and resets of that file.
- The lists are cut as `status` cuts them, apart from the work lists that `todo.list`
  gives, so the page says how many tasks, running
  Works, open pull requests, task lists and notes of Projects it does not show. Where
  `status` gives a lower bound, it says "at least".
- Of more than 20 running Works, those beyond the 20 show the step and Worker that `status`
  says they wait for, and no other Worker of the same step. An Account's count of running
  Works and its dialog hold only the Workers the page knows of.
- A reading says nothing about why an Account is `over`: one refused for quota whose last
  reading has no window used up also reads "Kept in reserve".
- A Schedule whose last Work is not among the newest 200 shows its
  name alone.
- There is no sign-in of its own, and no action on System: nothing is approved, submitted
  or changed there.

## Tests

`tests/view.test.ts` holds the rules of the view on made-up answers that fit the schemas of
`@system/api`. `tests/names.test.ts` holds what is taken from the names file and what is
refused. `tests/page.test.ts` runs the script of the page against a stand-in DOM.
`tests/socket.test.ts` runs the command on a socket: where it starts, what a write needs
and what it leaves in the names file. `tests/server.test.ts` runs the command and the server against a stand-in
Host on a real socket in a temporary `SYSTEM_HOME`, over the socket and over
`system mcp --read-only`, and shows that the process of a command is gone after its read.
No test uses a browser.

## Merge what the operator approved

`bin/approve.ts` reads the evidence of one pull request into `dev` again and merges only
the head it is given. **The dashboard has no button for it yet**: neither the page nor its
server calls it.

It runs on the Host's machine, from a checkout or an install, and needs what the
[gate](../gate/README.md#run-it) needs: a serving Host in `SYSTEM_HOME` (default
`~/.system`), `git`, and `gh` on the `PATH`, signed in to an account that may here also
merge and comment. Set it up with a checkout of the repository, whose `origin` on
`github.com` names the repository it acts on:

```sh
node ~/.system/current/packages/ui/bin/approve.ts <checkout>
```

`--gate <file>` names another gate than the one beside it, and `--limit <seconds>` gives
every step that one time limit; both are part of the setup, as the checkout is.

It reads one line from standard input, to its end, and writes one JSON line. It takes
nothing of a request from its arguments or from `SSH_ORIGINAL_COMMAND`, so an SSH key can
be bound to it with a
[forced command](https://man.openbsd.org/sshd#command=%22command%22) in `authorized_keys`,
which gives the whole path of `node` and a `PATH` that holds `git` and `gh`:

```text
command="PATH=/usr/local/bin:/usr/bin:/bin /usr/local/bin/node /home/you/.system/current/packages/ui/bin/approve.ts /home/you/System",restrict ssh-ed25519 <key>
```

**Whoever can run it can merge**, and its comment says "approved on the dashboard": give
such a key to the dashboard alone. It does not know who asks.

| Request | Answer, beside `ok` |
| --- | --- |
| `{"do":"read","number":7}` | `number`, `title`, `head`, `url`, and the gate's `answer` and `reasons` |
| `{"do":"merge","number":7,"head":"<40 hex>"}` | `number`, `head`, `url`, `merged` (`true`, `false` or `unknown`), after a merge of this run `commented`, and a `reason` for what did not go as asked; when the gate's answer stopped it, the gate's `answer` and `reasons` |

`ok` is `false`, with a `reason`, when the request was not carried out; the exit status is
then 1, and otherwise 0. An answer to something that failed or was stopped holds `ok`,
`reason` and, but for `read`, `merged`; a failed answer can also hold `number`, `head` and
`url`. A request with another field or `do`, a number that is no positive
whole number, a head that is not 40 lowercase hexadecimal digits, a second line or a line
over 1 KiB is refused before anything is asked.

### What a merge needs

It merges when all of this holds, and otherwise merges nothing:

- the pull request is open and goes into `dev`;
- its head on GitHub is the head named;
- the gate, run now, answers `merge` or `ask` about that head. `ask` is what the operator
  answers by approving; `not-yet` is never merged;
- after the gate, the pull request is read again, and `check` has succeeded on the commit
  `dev` is then at: in each check suite of that commit, such as one of a push and one of a
  pull request, its newest run. So while `dev` is red or its run still goes,
  nothing is merged here, also not the repair: a Coordinator
  [merges that](../../.agents/skills/orchestration/SKILL.md#6-merge);
- right before the merge, after a draft was marked ready, the pull request is still open,
  goes into `dev` and has that head.

It then marks a draft ready, squash-merges with the head as a condition of the call
(`gh pr merge --squash --match-head-commit`), so a head that moved meanwhile is not merged,
and writes the comment that
[records the answer](../../docs/operations/work-and-clients.md#record-an-operators-answer).
A merge that fails, or that the last read refuses, leaves the pull request ready, not a draft
again.

### After something goes wrong

- When a step before the merge fails, such as the gate, a read or `ready`, it reads the pull
  request once more and tells what is there: `merged` is `unknown` when it cannot be read.
- After the merge call, and when `ready` or the comment fails or gets no reply, it reads
  GitHub and tells what is there. It sends none of them twice. With the pull request still
  open after the merge call, `merged` is `false` only when what `gh` says shows clearly that
  GitHub refused: the head or base was modified, the pull request is not mergeable or still
  a draft, or the base branch policy prohibits the merge. Any other end, also a success, a
  lost connection, a 5xx or a time limit, is `unknown`: GitHub can still merge it. It is
  `unknown` too when GitHub cannot be read after the merge call.
- The read after the merge call is tried three times, a second apart, each within the time
  limit of a call of `gh`. When none answers, neither the state nor the base was seen: `ok`
  is `false` and `merged` is `unknown`, also when `gh` confirmed the merge. No comment is
  written then, so look at the address the reason names, and record the approval there if it
  was merged.
- A program that does not start, such as for want of file descriptors, is told as not
  started, and what it was to do was not done. A merge call that did not start is handled
  as a step before the merge that failed.
- A pull request that is merged already is told as merged, also when its comment is missing.
  So is one that someone else merged while the gate ran, whether the gate then answered,
  failed or hit its time limit. Nothing more is sent, and the reason says when
  `ready` was sent before. A merge that the read after the merge call shows in another base
  than `dev` is told with `ok` false and `merged` true.
- A merge whose comment failed is told as merged, with that said and `commented` false.
- Two merges of one repository by this command on one machine never run at once: the
  second waits for the first and then reads the state it left, and gives up after 15 minutes
  of waiting. It then sends nothing and reads the pull request once: `merged` is `true` when
  it is merged, `false` when it is closed, and `unknown` when it is open or cannot be read.
  A merge by hand is not held back, so `dev` can move
  between the read of its `check` and the merge.
- The lock is an abstract Unix socket. It needs Linux: elsewhere the command does not merge.
  It holds within one network namespace, so commands in different ones do not wait for each
  other. Another user of the machine can take its name and so stop every merge; that only
  denies.
- Each step has a time limit: 30 seconds for the request and for `git`, 60 for each call of
  `gh`, 10 minutes for the gate. The answer names the step that did not end.
- Each program it starts is ended with its process group, also when the command gets
  SIGTERM, SIGINT or SIGHUP. A signal leaves no time to read, so `merged` is then `unknown`
  unless the pull request was already seen merged. A process that left that group, such as a connection that
  `ssh` keeps open for later use, is not ended. When the command is killed with SIGKILL it
  ends nothing: a step that runs goes on, so read the pull request before asking again.

`tests/approve.test.ts` runs the command with a stand-in `gh` and a stand-in gate, on a
`PATH` that holds that `gh` and `git` alone. No test calls GitHub.
