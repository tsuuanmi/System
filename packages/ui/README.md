# ui

A dashboard: one page, for a computer or a phone, that shows how System is doing. It
shows what waits for the operator, the running Works and their Workers, the work list of
each Project, the research Schedules, the Accounts with how much of each limit is used,
and failures. It only reads System: neither the page nor its server can change anything
there. It can do two things, each only when set up for it: write the label of an Account in
the operator's own [names file](#save-a-label-on-the-page), and
[merge a pull request the operator approves](#approve-a-merge-on-the-page), through a
command that [the package also holds](#merge-what-the-operator-approved).

## Run it

It runs from a checkout or an [install](../../docs/operations/setup.md#install-the-host)
whose dependencies are installed, on Node 24.

```sh
node packages/ui/bin/ui.ts [--port <n> | --socket <path>] [--allow <login>] [--names <file>] [--approve <file>] [-- <command> ...]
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
resets the operator knows of. The file is JSON, by Account ref:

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

## Approve a merge on the page

With `--socket`, `--allow` and `--approve` together, "Review" stands on each open pull
request of one repository: in the list on Health, and on an asked item of Home that names
one, by its address, as `owner/name#41`, or as `#41` under the rule of
[a task's reason](#what-it-shows). Without `--approve` the page has no such button and
every such request is refused. `--approve` without `--socket` and `--allow`, or with a
file that is not right, stops the start with the reason.

The file is the operator's, is read once at the start, and holds nothing but these two:

```json
{"repository": "owner/name", "command": ["ssh", "-T", "-o", "BatchMode=yes", "system-approve"]}
```

`command` is a program and its arguments, started without a shell. It gets one line of JSON
on its input and answers one on its output, as
[`bin/approve.ts`](#merge-what-the-operator-approved) does, which it is to reach.
`repository` says where the buttons stand; which repository is merged in is decided by the
checkout that `approve.ts` is set up with, so name the same one. A read whose answer gives
an address other than `https://github.com/<repository>/pull/<number>`, the cases of the name
aside, is a read that failed, and its head cannot be merged.

### Set it up with a bound SSH key

1. On the dashboard's machine, make a key for this alone, not the one that reads the Host:
   `ssh-keygen -t ed25519 -N '' -f ~/.ssh/system-approve`.
2. On the Host's machine, give its public key the
   [forced command](#merge-what-the-operator-approved) in `authorized_keys`.
3. On the dashboard's machine, name it in the SSH configuration, then connect once by hand
   so that the key of the Host's machine is known:

   ```text
   Host system-approve
     HostName <the Host's machine>
     User <the Host's user>
     IdentityFile ~/.ssh/system-approve
     IdentitiesOnly yes
   ```

4. Write the file above, with mode 0600, and start the page with `--approve <file>`.

On the Host's machine itself the command can name `node`, `approve.ts` and the checkout
with no SSH.

### What the dialog does

"Review" asks the command to read the pull request, and shows its title, a link to it, the
head (12 digits, linked to the commit), the gate's answer in words (`merge`: "Everything is
there"; `ask`: "Yours to decide"; `not-yet`: "Evidence is missing") and the reasons, the
missing ones first. Under `merge` and `ask` stands "Approve and merge", which merges that
commit into `dev`; `approve.ts` reads CI and the reviews again right before.

A read takes seconds to minutes and a merge can take over ten, so neither waits on a
request of the browser: the server starts it, keeps its state in memory, and the open
dialog asks for it every 3 seconds while it goes on. Closing the page or losing the
connection stops nothing, and "Review" again shows where it is. One merge runs at a time,
and two presses for it, also from two devices, start one. The server passes a merge on only
for a number and head that a read since its start answered with `merge` or `ask` within the
last 30 minutes, and never sends one again by itself. A read may take 11 minutes and a merge
35; the command is then ended with its process group (SIGTERM, and 2 seconds later
SIGKILL), as when the server gets SIGTERM, SIGINT or SIGHUP, or ends on an error of its
listening socket. A command that cannot be started, also for want of file descriptors, is
told as one that did not start. Over SSH that ends `ssh`
here, not what already runs on the Host's machine.

The dialog then names the commit and the time its merge ended, and says what the command
answered: merged; merged but the record failed; not
merged and why; or, when no answer came or it does not know, that the outcome is not known,
with a link to look. When the pull request is merged and the command did not carry out the
request, as when it was stopped after its merge or the merge was of another head, the dialog
says that it is merged, gives the reason and says to look at it on GitHub, where the comment
that records the approval may be missing. Only a refusal of the server says that a press
started nothing: after any other failure of one, the dialog says that this is not known and
asks for the state, with no button until it has it. A refusal in plain text, with status
403, 404 or 405, as of a server that was started again without `--approve`, ends the asking:
the dialog says that the dashboard cannot approve now, and, where it was watching a merge or
had an unanswered press of one, that the outcome is not known. An end of a merge is kept
until the server stops or the pull request is read again. Opening the dialog on an end that
is over 30 minutes old starts a new read. After a server that was started again with
`--approve`, the state is gone: a dialog
that was watching a merge says that the outcome is not known. After a merge ends, the page
reads System again when the dialog shows it.

### What can still reach it

A press needs what a [save of a label](#save-a-label-on-the-page) needs: the allowed login
over the socket, the page's own `Origin` and the token of this start. Past the page:

- Every process of the dashboard's user and of root can read the key and run the command,
  which merges with no login, no token and no 30 minutes; it can also send any header to
  the socket, or change the file of `--approve` before the next start.
- Whoever holds a device signed in to the allowed Tailscale login, or controls that account
  or the tailnet's administration.
- On the Host's machine, whoever can run `approve.ts` or `gh` as that user.

The forced command with `restrict` keeps the key from running anything else there.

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
- An `over` Account is judged by its windows that had not reset when System was read. With
  such a window and none of them used up, it is stopped by System's ceiling and reads "Kept
  in reserve". A window that has reset since the read still counts.
- Limit resets of the names file that have not expired are listed under their Account, with
  when they expire and how many are available: entries with the same name and expiry share
  a row. Home has a line for each entry that expires within 48 hours; it is nothing System
  waits for. Both need `worker.list`: without it no Account is listed, and no reset.
- A date that is not today's has its day and month, and one in another year its year.
- A label stands for the ref of an Account that the answers name, in running Works, the tags
  of tasks, the Account's dialog, Home, and where the text of what a Work waits for names
  the ref. Reasons of failures and of tasks, and notes, are shown as System gives them.
- A sign-in that `status` lists is shown also when `worker.list` failed.
- Under "Asked of you" on Home each Project has a heading, with when its notes changed.
- The Due filter narrows the tasks of a page only when one of them has its value, and the
  Project filter of Tasks only while its Project is there.
- Health lists the failed and unpublished Works among the newest ended ones that `status`
  gives, none of them of a Schedule, and says how many more the period has.
- What could not be read is said to be not known, not to be none: the schedules when
  `host.status` failed, the open pull requests of a repository, and the task lists, also
  beside the tasks that Tasks does show.
- A Schedule whose Project is not known stands on Research alone. A Project without a
  Schedule then says so in place of "No schedule yet."
- A running Work whose Attempt runs shows its step and Workers. What `status` says it
  waits for is shown only while none of its Attempts runs. A Work that was not read one by
  one and whose `status` names its Check reads "At the Check": the page does not know
  whether the Check runs.
- When `status` left running Works out, the page says how many, on Home, on a Project page
  and in an Account's dialog, and does not say there that nothing is running. They may be of
  any Project and Account.
- In the reason of a task, `owner/name#41` is a link when `status` lists that pull request
  of that repository as open. `#41` alone is one only when `status` lists exactly one
  repository and left none out. `item#41` and a number cut off with "…" name none.
- An asked text is one row for each item of its list (the lines that start with `- `,
  with the lines that belong to them), with what stands before the first item smaller and
  dim. A text without a list is one row. A cut text says how much is missing.
- A text that is empty, or says only `Nothing.` or `None.`, with or without `- `, counts as
  nothing asked, unless it was cut.
- What `status` left out is counted: the notes of Projects on Home, where the page then does
  not say that nothing waits, open pull requests on Health, and tasks and task lists on
  Tasks and Project pages, in place of "No task here." where no task is left to show.

- In the dialog of a pull request "Hide emails" hides the emails too.

## What it reads

One read asks `status`, `host.status`, `worker.list`, `research.list`, one page of
`work.list` (200 Works) and `work.show` of at most 20 running Works, and nothing else of the
[client contract](../api/README.md). It never asks `account.list`, which shows emails.

The server keeps the last good view in memory. It reads again when that view is older than
5 minutes and is asked for, or when the page's Refresh asks, but not sooner than 15 seconds
after the last read began; requests during a read wait for it. A read that takes over 60
seconds fails. After a failed read the page shows the last good view and says why. The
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
- The lists are cut as `status` cuts them, so the page says how many tasks, running
  Works, open pull requests, task lists and notes of Projects it does not show. Where
  `status` gives a lower bound, it says "at least".
- Of more than 20 running Works, those beyond the 20 show the step and Worker that `status`
  says they wait for, and no other Worker of the same step. An Account's count of running
  Works and its dialog hold only the Workers the page knows of.
- A reading says nothing about why an Account is `over`: one refused for quota whose last
  reading has no window used up also reads "Kept in reserve".
- A Schedule whose last Work is not among the newest 200 shows its
  name alone.
- The page has no sign-in of its own, and no action on System: nothing is submitted or
  changed there. A merge it starts is made on GitHub, by
  [`approve.ts`](#merge-what-the-operator-approved).
- What the server knows of reads and merges is lost when it stops. A server that is killed
  with SIGKILL ends no command.

## Tests

`tests/view.test.ts` holds the rules of the view on made-up answers that fit the schemas of
`@system/api`. `tests/names.test.ts` holds what is taken from the names file and what is
refused. `tests/page.test.ts` runs the script of the page against a stand-in DOM.
`tests/socket.test.ts` runs the command on a socket: where it starts, what a write needs
and what it leaves in the names file. `tests/server.test.ts` runs the command and the server against a stand-in
Host on a real socket in a temporary `SYSTEM_HOME`, over the socket and over
`system mcp --read-only`, and shows that the process of a command is gone after its read.
`tests/approve-button.test.ts` holds what the server starts for an approval, with a
stand-in for the command of `--approve`. No test uses a browser.

## Merge what the operator approved

`bin/approve.ts` reads the evidence of one pull request into `dev` again and merges only
the head it is given. The page's [button](#approve-a-merge-on-the-page) reaches it through
the command of `--approve`.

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
  `unknown` too when the merge call failed and GitHub cannot be read after it.
- A pull request that is merged already is told as merged, also when its comment is missing.
  So is one that someone else merged while the gate ran, whether the gate then answered,
  failed or hit its time limit. Nothing more is sent, and the reason says when
  `ready` was sent before. A merge that the read after the merge call shows in another base
  than `dev`, or one made already into another base, is told with `ok` false, `merged` true
  and the name of that branch.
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
