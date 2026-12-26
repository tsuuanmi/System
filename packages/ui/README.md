# ui

A dashboard: one page, for a computer or a phone, that shows how System is doing. It
shows [what waits for the operator and what quota is left](#home), the whole work list
of each Project with [what was done for each task](#the-dialog-of-a-task), the [answers of research](#research)
and the Schedules, how System itself is, with its failures, and, when set up for it, [what changed in System](#changelog), which
`bin/changelog.ts`, [a command of the package](#tell-what-each-release-brought), reads from GitHub. It reads
System and asks it for no change. It can do three things, each only when set up for it: write
the label of an Account in the operator's own [names file](#save-a-label-on-the-page),
[merge a pull request the operator approves](#approve-a-merge-on-the-page), through a
command that [the package also holds](#merge-what-the-operator-approved), and
[edit the Schedules](#change-the-schedules-on-the-page) in the settings file of its Host home and [their Questions](#ask-and-rest-questions-on-the-page),
which the running Host applies.

## The row of the Host

The row `ui` of the [Profile](../host/README.md#rows) (`@system/ui/row`) runs the page of the same
release beside the Host, so a new release brings its new page. The
[setup guide](../../docs/operations/setup.md#open-the-dashboard) says how to turn it on and off.

| Setting | What it is |
| --- | --- |
| `port` | The port of 127.0.0.1, from 1 to 65535; one below the first that your user can take is refused. With `serve` it may be left out, and the system then gives a free one at each start, so that nobody can wait on it. |
| `allow` | The one Tailscale login that is answered. |
| `names` | The [names file](#names-of-accounts), a path from the Host home; default `ui/names.json`. A path that begins with `~` is refused: no shell reads it. |
| `schedules` | `true` lets the page [change, pause and delete the Schedules](#change-the-schedules-on-the-page) and [add and rest their Questions](#ask-and-rest-questions-on-the-page); default `false`. It needs `allow` and `serve`, [with which the address goes when the page goes](#what-can-still-reach-it). |
| `serve` | Has the row give the page its address, with [`tailscale serve`](#the-address-of-the-row). |
| `serve.https` | The port of the address, such as 8443. |
| `serve.command` | `tailscale` and its options, as a list; default `[tailscale]`. |
| `approve` | Turns on the page's [button that merges](#approve-a-merge-on-the-page), on Linux. It needs `allow` and `serve`, [with which the address goes when the page goes](#what-can-still-reach-it). |
| `approve.repository` | `owner/name`: where the buttons stand. |
| `approve.checkout` | The full path of the checkout that [`bin/approve.ts`](#merge-what-the-operator-approved) acts in; its `origin` is to name the same repository. |
| `changelog` | `owner/name`: the repository whose releases the page tells as its [Changelog](#changelog). Without it there is no such page and no link to it. It needs `allow`, and no right to approve. |

Without `port`, `allow`, `serve`, `approve` and `changelog` the row starts nothing. Else it needs `allow`, and
`port` or `serve`; with `approve` or `schedules` it needs `serve`. A config that does not fit, or has
a setting the row does not know, is wrong: the reason is given without the values, a Host does not boot with it,
and a running Host that reads it from `cordis.patch.yml` keeps the page it has and says the reason in
`host.status`. A change that fits is applied by the running Host.

The page starts when the Host serves. `host check`, also the one an update makes of a new release,
checks the config and starts nothing. The page is a process of its own, run by the Host's Node, so
it never holds the Host's thread, and in a process group of its own, so that Ctrl-C at the Host
reaches the Host alone, which then ends the page. It reads the Host through its socket like every
client. Its environment is `SYSTEM_HOME`, the login, in `SYSTEM_UI_ALLOW`, and with `serve` [the
path of the row](#the-path-of-the-row), in `SYSTEM_UI_PATH`, beside what Node
adds for the channel between them, and nothing of the Host's own environment: the login is not in
its arguments, which other users of the machine can list. With `approve` it also has the Host's
`HOME` and `PATH`, and the command to run in `SYSTEM_UI_APPROVE`: the Host's Node, `bin/approve.ts`
of the same release and the checkout, started without a shell or SSH. No file holds that command,
and another user of the machine cannot change it. The command gets `HOME`, `PATH` and `SYSTEM_HOME`
and no other variable, so `gh` has to find its sign-in under `HOME`: a `GH_TOKEN`, `GH_CONFIG_DIR`
or `XDG_CONFIG_HOME` of the Host does not reach it. A `PATH` of the Host without `gh` makes each
read fail, and the dialog says that `gh pr view` could not start. With `changelog` the page has the Host's `HOME` and `PATH` too, and
the name of the repository in its arguments; it runs `bin/changelog.ts` of the same release with the same three variables. It has the Host's `TZ`, where the
Host has one, so that its days are those of the Host; with `schedules` also the Host's `PATH`, so
that the page reads an `at` as the Host does. A names
file that is not there is made
as `{}` with mode 0600, and a directory that is not there with mode 0700; what is there is left as
it is.

The Host is ready whether or not the page runs. A page that ends by itself, a port that is taken
among the causes, or that cannot be started, is started again after 10 seconds. That it does not
run is said in the Host's log (`ui: the page does not run, …`), once while the reason stays the
same, and a reason that changed, such as one with a time or an ID in it, at most once in 5 minutes;
`ui: the page runs at …` is said when it does, and `host.status` does not say either. A page whose
first line is not its address is killed and counts as one that did not start. When the row is
disposed or the Host stops, the page gets SIGTERM, then SIGKILL after 2 seconds, and the Host waits
for its end. A page whose Host was killed ends by itself.

A read, also one of the Changelog, or a merge that runs then is ended too: **a change of the row, a restart of the Host and an
update cut a merge off.** The page ends the command, and the row ends the process group of one that
the page left, as after a page that did not answer: SIGTERM, then SIGKILL after 1 second, and waits
up to 1 second more for it to be gone, so a page that does not answer and such a command take about
4 seconds to end. The same happens when the page ends by itself or is killed. When the
Host and the page are both killed, a command can be left, which then runs to its own end. An
open dialog says that the dashboard could not be asked while no page answers, and keeps asking; once a page answers
again it says that the outcome of the merge is not known, or, from a page without `approve`, that it
cannot approve now, and that the outcome is not known. Look at the pull request on GitHub before you
do anything else: it can be merged, still merge after a moment, or be open, then perhaps no longer
a draft, and perhaps [with the comment that records the approval](#merge-what-the-operator-approved).
"Review" reads it again.

### The address of the row

With `serve`, the row runs `<command> serve --https=<https> http://127.0.0.1:<port>/<path>` in the
foreground, without `--bg`, once the page has said the port it listens on. `tailscaled` then keeps
that config only as long as the command runs, so the address is served only while the page
listens, but for the moment it takes to end the command, and another user of the machine who
listens on the port after the page is not reached through it. It takes no port of the
address that something else serves, and ends with an error instead.

The command is ended with SIGKILL as soon as the Host sees the page end, in any way, and before the page when
the row is disposed or changed. A small process between the Host and the command leads a process
group of its own, and what ends the command ends the whole group, so also a `tailscale` that a
wrapper script runs without `exec`. That process does so when the Host itself is killed, also when
the page is killed with it. Two things leave the command: a kill of that process and the Host
together, and a program that leaves the group by itself, such as with `setsid`, which nothing of
the row ends. A command that ends by itself, or a
program that is not there, leaves the page running: it is started again after 10 seconds, and the
log says `ui: the address is not served, …` as often as it says that of the page, with the login
and every email left out, and [the path](#the-path-of-the-row) written as `<path>`. One that still runs after 2 seconds is logged as
`ui: the address is served on port …`, followed by what it printed: read it, since a command that
waits for something, and serves nothing yet, is logged so too, and one that ends by itself later than
that is logged both ways each time. Its environment is `HOME` and
`PATH` alone.

### The path of the row

With `serve`, the port answers only what came through the address: beside the login and, on Linux,
[the guard](#the-guard-of-a-port), a request has to be under `/<path>/`, and every other one gets
403, so it reads no view and no token and presses nothing. The path is 128 random bits, made anew
each time the page is started; a command that is started again beside a page that runs gets that
page's path. The row gives it to the page in its environment and names it in the target of the
command, and the proxy of `tailscale serve` puts the path of its target before the path of each
request. So the browser's address has no path in it, and the page's links and requests are as they
are without it. Opening `http://127.0.0.1:<port>/` with a header of your own gets 403.

This rests on the proxy of `tailscale serve` joining the path of its target before the path of each
request, as Tailscale v1.102.4 does: `reverseProxy.ServeHTTP` in `ipn/ipnlocal/serve.go`, and
`ExpandProxyTargetValue` in `ipn/serve.go`, which keeps the path of a target. With a Tailscale that
does not, the requests arrive without the path and the address answers 403.

The page puts the path in no answer and no error, and it is not among the page's arguments; the
row leaves it out of the Host's log. It can still be learnt:

- from the arguments of `tailscale serve` and of the process between it and the Host, which on Linux
  every user of the machine can list unless `/proc` hides other users' processes;
- from the environment of the page, which your user and root can read;
- from `tailscaled`, whose `tailscale serve status` shows the target to whoever it lets read that.

Without `serve` there is no path, also for a proxy of your own.

## Run it

By hand, without the row, it runs from a checkout or an [install](../../docs/operations/setup.md#install-the-host)
whose dependencies are installed, on Node 24.

```sh
node packages/ui/bin/ui.ts [--port <n> | --socket <path>] [--allow <login>] [--names <file>] [--approve <file>] [--changelog <owner/name>] [--schedules] [-- <command> ...]
```

It prints its address, `ui: http://127.0.0.1:<port>/`, and listens on `127.0.0.1` alone.
The port is 8787 unless `--port` says otherwise; `--port 0` takes a free one. With
[`--socket`](#over-a-socket) it listens on a Unix socket in place of a port. It runs
until it is stopped. `--changelog` turns on the [Changelog](#changelog), read by the `gh` of the machine the page runs on.
`--approve` and `--schedules` need `--socket` and `--allow`
([why](#what-can-still-reach-it)).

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

`--bg` stays when the page has ended. While nothing listens on the port, another user of the
machine can, and is then handed your requests with your login and shows their page at your
address. So run `tailscale serve --https=443 off` before you stop the page or change its port. The
[row of the Host](#the-address-of-the-row) with `serve` needs no such care.

The login can also come in `SYSTEM_UI_ALLOW`; `--allow` wins over it. With `--allow`, a request
whose header is missing or names another login gets 403 on every path, so the address of this
machine no longer opens the page on the machine itself. On Linux such a port also has
[its guard](#the-guard-of-a-port).
Without `--allow`, a request that carries the header, or that names a host other than
`localhost` or `127.0.0.1`, gets 403. With `--allow`, a port also answers 403 unless the name in
`Host` is `localhost`, `127.0.0.1` or ends in `.ts.net`, so that a website whose name is made to
resolve to this machine reads nothing; a proxy of your own must send such a name. Do not use `tailscale funnel`, which serves the
whole internet.

### The guard of a port

On Linux, a page on a port with a login to allow answers only connections that its own user made.
Before it reads anything of a connection, it looks up in `/proc/net/tcp` the line of the client's
end: the one whose local and remote addresses are the remote and local ones of the page's socket.
The connection is closed with no answer unless there is exactly one such line, it names the page's
own user and it has a socket behind it. So is a connection that is not from 127.0.0.1, also one
that an IPv6 socket made to the IPv4 address, and every one while the file cannot be read. The file
is read for a connection, not for each request, and one read at a time, which answers all
connections that waited when it began. While other connections come and go, a read can miss a line or
give it twice, and so can the reads that follow at once: a connection without exactly one line is
looked up again after a pause that grows, up to ten times more, for about a second in all. One that
waits holds up no other.

What can still reach the page: every process of your own user. Each can send any header; where the
row has `serve`, it also needs [the path](#the-path-of-the-row). A process
of another user is closed, one of root too, also a `tailscaled` run as root, unless the page itself
runs as that user; root can still run a process as yours. Those of your user include the Workers of the Host while their sandbox is off, and
its Checks: also a Check with `sandbox: true` keeps the machine's network, and passes this guard,
unless it has [`network: false`](../verification/README.md#checks-config).
`tailscaled` run as your user is one of them, so whatever it passes on to the port reaches the page.
In userspace networking that is also a connection that a device of your tailnet makes to the port
itself, on any port of 127.0.0.1, with headers of its own choosing: the access rules of your
tailnet narrow who can, and where the row has `serve` it gets 403 without the path. A SOCKS5 or HTTP proxy that such a `tailscaled` offers
on this machine lets other users of it act on your tailnet as this machine; do not run one on a
shared machine.

Where the page can [approve a merge](#approve-a-merge-on-the-page) or
[change the Schedules](#change-the-schedules-on-the-page), each process that reaches it can do that too.

On another system than Linux there is no such guard: any process of any user can connect and send
the header, and is answered, where the row has `serve` only with its path. The page on a port there
writes nothing and approves nothing.

### Over a socket

A Unix socket that only you can open needs no guard: `tailscale serve` removes the identity headers a client sent and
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
[says nothing of resets](#what-it-shows). The file is JSON, by Account ref:

```json
{"claude-code/3": {"label": "Night work", "email": "someone@example.com", "resets": [{"name": "Full reset", "until": "2026-12-25T07:59:00Z"}]}}
```

| Field | What it holds |
| --- | --- |
| `label` | Text of at most 40 characters that the page shows in place of the ref of an Account. The page can [save it](#save-a-label-on-the-page). |
| `email` | Text shown in the Account's dialog, under the label or the ref, and in the list of website Accounts. |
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
above, the whole file is left out: the page shows refs, and System says in one line why,
without repeating anything the file holds. An entry is named by its number in the file.

The file is for the operator alone: give it mode 0600 and keep it outside any repository.
Anyone who can reach the page can read the emails in it: on a port without
[the guard](#the-guard-of-a-port) that includes any process on the machine the dashboard runs on,
so on a shared machine use `--names` with a port only on Linux with `--allow`.
[`host backup`](../host/README.md#backup) does not copy the file of the row.

### Save a label on the page

With `--allow`, `--names` and either `--socket` or, on Linux, a port (as the row has), the dialog of an Account
has the field "Label" with Save, and an empty one removes the label. Otherwise
the page has no field and every write is refused.

One save is sent at a time, [as every press is](#a-press-until-its-answer). One that is refused is
said as "Not saved" with the reason. What is typed while a save is under way stays in the field.

A write is a `POST /label` of JSON `{"token", "ref", "label"}` that carries all of:

- the allowed login, over the socket or the guarded port;
- an `Origin` of `https://` and the `X-Forwarded-Host` of the request, which is the
  address that `tailscale serve` gives the page (an HTTP one cannot write). To a port it
  keeps the name in `Host` too. To a socket it
  sends `Host: localhost` and the name that was asked for in `X-Forwarded-Host`, which it
  sets itself over anything a client sent. A request without that header cannot write;
- the token that this start of the page made and gives only in `/view.json`.

Anything else is refused and nothing is written. So is a label that breaks a rule above
(the dialog says which and keeps what was typed), a ref that is no Account of System, and
any save while the file is refused.

The file is read again at each save, so an edit made by hand since the last read stays. It
is replaced in one step and has mode 0600 afterwards. Right before that step it is compared with
what the save read: when it was edited, made or removed meanwhile, the save is refused, the dialog
says so, and the file stays as it is. Every other field stays, though the
file is laid out anew, indented by two spaces. A file that is not there is made. Where the
path is a link, the file it names is replaced and the link stays. A save that is stopped
halfway can leave a `<file>.<hex>.tmp` beside the file, with the emails in it.

### A press until its answer

This holds for a label, a Schedule and a Question. From the press until its answer the dialog, or Research for a press on a row there, says
"Sending…". The buttons that send are dim meanwhile: a press on one sends nothing, and the page says that the press before is still being
sent. A press without an answer ends after 30 seconds, and the buttons work again.

Without an answer (none came in that time, a status of 500 or more, or one that cannot be read) the page says that it is
not known whether the press was done, never "Not done" or "Not saved", and reads System again. It sends nothing again by itself. A
refusal is said as "Not done" with its reason. The dialog of a pull request says "Sending…" in place of its buttons, with the same time
limit, and then [asks for the state](#what-the-dialog-does). A refusal is said there at once, and the buttons are back only when the state was read.

**Where the outcome is told, and until when.** A refusal, or that the outcome is not known, stands in the dialog of the press while that is open.
When that dialog was closed before the answer, also when it was opened again or another one is open, and for a press on a row, the outcome
stands in a line at the end of the window, on every page and above the bar of a phone, however far the page is scrolled. It begins with what
was pressed: "Pause", "Change" or "Delete" with the title of the Schedule, "Rest" or "Wake" with that of the Question, "Take up again" or
"Put back" with the name of the Schedule, "Ask a question: " with the title typed, "Label of Codex 1". Several stand one under another, the newest first; they take at most a third of the window and scroll in it.

An outcome stays there until its button, "Put away" to a screen reader, is pressed, or the same press on the same thing goes
through; nothing else takes it away. The page keeps it, so loading the page again ends it. A dialog covers the line until it is closed. One that is
open when the answer comes, and has a place for the outcome of a press, says that it is told on the page. Of a press that went through
such a dialog says "This went through:" and what was pressed.

## Change the Schedules on the page

With the setting `schedules: true` of [the row](#the-row-of-the-host), which needs `serve`, or `--schedules` with
`--socket` and `--allow` by hand, the [fold of its Project](#research) on Research shows each
Schedule's cadence (`every 15 minutes`, `every 6 hours`, `daily at 08:00`, in the time zone of the
Host; also `every hour from 00:20 to 08:20` for a range of hours, and `every 5 hours from 00:00 to 20:00` for a step
of hours that begins again each day and runs more than once in it, up to the last time of the day; and with certain days before it, `on day 1 and 15, at 03:10` or `Mondays, every hour from
08:20 to 12:20`). Where no such words would be true, as for
`*:0/45`, which runs once an hour, or are known, as for days of the week and of the month together, the `at` stands as it is written behind "expression". A cadence that begins
a line or follows a full stop begins with a capital letter. A next time that has passed reads "Was due at" that time. The dialog of a Schedule has its name
below a title that is another, and:

- **Pause** takes its entry out of the [settings](../schedule/README.md#settings-and-questions) and
  keeps it. It stands in the list as "Paused", with "Take up again". The row says before the press what that does, as far
  as the state file tells: a request that was still pending is sent at once, and the row adds when it asks next, where
  the stored next time is still ahead and was not the one that request was made for; else, where the Host stored a next time under
  the `at` it still has, a time that has passed, "it asks a Question at once, unless its last Work still runs", and else
  when it asks next. Where the last Work is not known to have succeeded and was not asked again, the row adds that it asks
  at once if that Work failed. Where the file tells none of this, or the Host would refuse it, the row says nothing.
- **Change** sets `at`, by a picked cadence (every 15 or 30 minutes, every 1, 2, 3, 6 or 12 hours,
  daily at a time) or a typed expression, and for a `research` Schedule `reports`; an empty
  "Reports" takes the field out. A picked cadence keeps the minutes at which the Schedule runs today
  where it can. "Show the next times" checks the expression as the Host would read it on this
  machine and shows the next three, in the time zone of the browser; "Save" then writes what was
  checked, unless `at` or `reports` was changed in the file since the page read what the dialog
  shows: then nothing is written. A `reports` that is no plain number, such as `"4"`, is shown as an
  empty field, and a change of it in the file is not seen: a number typed there replaces it, and with
  the field left empty nothing is written.
- **Delete** asks once more, saying that the entry is kept aside, takes it out and keeps it. Deleted ones are folded at the end
  of their Project's list, with "Put back", and say the same of that press.

The page [adds a Question and rests one](#ask-and-rest-questions-on-the-page), and with a Question a new
Schedule. It changes no other field and the text of no Question that is there. A Schedule that is taken up
again or put back has the Host's [rules of one added again](../schedule/README.md#time-and-state):
when its stored due time has passed, it fires once at once. A Work that runs when its Schedule is
paused goes on. The Question files and the state file in `<Host home>/schedules/` are not touched.

`--schedules` needs `--socket` and `--allow`, as `--approve` does and for
[the same reason](#what-can-still-reach-it), and takes no command after `--`: the page edits the files of its own
`SYSTEM_HOME`. A write is a `POST /schedule` that needs all that a
[save of a label](#save-a-label-on-the-page) needs, so a port writes on Linux alone; elsewhere the
page over a port shows the cadences and has no button. Without the setting every such request is
refused.

**The files.** Only the entry asked for is changed or added in `<Host home>/cordis.patch.yml`; every other
byte stays, comments and order included. The new file replaces the old one in one step with its
mode, and a link stays a link. Nothing is written, and the page says why without quoting the file,
when the file does not hold one row `schedule` with a list of `schedules`, when it changed since it
was read, when the change cannot be made to that entry alone (such as one that another entry refers
to by an anchor, or a value with a tag such as `!!js`), when `at` never elapses or is not valid, or
when the Host would not take the `reports` (1 to 100, of a `research` Schedule alone). Nor is it
when an entry to be kept does not stand alone, such as with an alias of another, when an empty list
holds a comment inside its brackets, or when a file that would be made is a link to nothing. Taking
`reports` out removes its line with the comment on it; where it is the first field, the comments
behind it stay. An entry that is put back is as it was kept, and stands where it stood, on the same
side of the comments around it, unless those lines or the entry before it changed meanwhile; should
the Host refuse it, the page shows the Host's reason. Adding, pausing, deleting and putting back
need the list written as lines that begin with `- `. An edit by another program in the instant between the
last look and the replacement is lost.

A paused or deleted entry is kept as it was written, with the time and which of the two it was, in
`<Host home>/ui/schedules-aside.yml` (mode 0600, JSON, which is YAML). It is written there before
it leaves the settings, and leaves it only after it is in the settings again, so a stop between the
two writes leaves it in both: the page then shows it as running. A kept entry that is the same as
one of the settings is not shown. A name that has an entry again is not overwritten by "Take up
again" or "Put back". [`host backup`](../host/README.md#backup) does not copy the file, and a file
over 1 MiB is not written; remove records from it by hand if it gets there.

After a write the page says that the Host takes it over within seconds and reads System again. The
line goes once a read shows it: the Schedule is gone from what the Host lists, or is listed again,
or the Host says a new reason for refusing the settings. Nothing the Host says shows a changed `at`
or `reports`, so for a change a second read of System after it, with no such reason, ends the line.
A view that is given while System is still being read says nothing of the write. When the Host
refused the settings, Research shows the Host's reason. A press that was not done, or of which that is not known, is
[told until it is put away](#a-press-until-its-answer) where its dialog was closed. On a touch screen or a narrow window the buttons and fields of the dialog are at
least 44 px high.

## Ask and rest Questions on the page

With the same setting, login and checks as [a change of a Schedule](#change-the-schedules-on-the-page), Research has
one round button with a plus beside its title, "Ask a question" to a screen reader, and the dialog of a Schedule lists its
[Questions](../schedule/README.md#settings-and-questions).

**Ask.** The form first asks which Project the question is for. The one last chosen in this browser stands first and is
chosen; choosing another keeps what was typed and the order of the list. The Question goes to the Project that the field
shows. The form offers the Projects that the page lists and that the row `work` of the settings file names as a workspace,
since the Host admits no Work of another; where there is none, there is no button. The form takes the fields of a [`research` Task](../../docs/operations/work-and-clients.md#ask-for-research):
the question in one line, what to look at, what the answer decides, what counts as evidence, what the reader has to
know and limits, one a line. The first three are to be filled in; the others start with a text of the
[rules for a Question](../../.agents/skills/research/schedules.md#write-a-research-question) and stand in the fold
"Already filled in", with the Schedule where the Project has one. A new Schedule needs a name, so for a Project without
one it stands in sight. The text goes to outside
websites, so nothing private belongs in it. A title holds at most 300 characters and each other field 20,000. It is
asked in one of the Project's `research` Schedules of the settings, or in a new one, with a name and a cadence.

Before anything is written, the brief is checked with the schema of the Workflow `research` that the Host uses at
admission; a new Schedule with the Host's check of its entry, its `at` as "Change" does, and its Project against the
workspaces that the row `work` of the settings file lists: without one it lists none, and no Project takes a new
Schedule. A new Schedule cannot take the name of an entry that is paused or deleted, nor of one in the settings,
unless that is this very entry and its directory holds this brief. Nor can it take, unless the settings hold this
very entry, a name that has a state file in `<Host home>/schedules/`: an entry taken out of the settings by hand leaves
one, and the Host would take it up, so that a stored time that has passed fires at once. The refusal names the name and
says to take another.

A title that another Question of the Project has is refused, active or resting, in this Schedule or another, unless the brief is the whole text of an active one of this Schedule:
[reports](../reports/README.md) matches a result to a Question by its title alone, so the titles are compared as it
compares them, character for character. A late answer to one of two such Questions would be written as the answer to the
other, also when one rests. Each directory in the Project's `schedules/` counts, also that of a Schedule that is paused
or deleted; another Project's does not. The refusal names the title and the Schedule where the other Question stands, and
says to choose another title; the form keeps what was typed. The page does not compare with what it does not read: a
file over 1 MiB, a link out of `schedules/`, or a directory there that it may not open. Where
`schedules/` itself cannot be listed, the press is refused with its name. Where two Questions have one title already,
a new title in the file of one of them helps.

A refused press says why, in the middle of the dialog, or [in the line at the end of the window](#a-press-until-its-answer) when the dialog was closed; for a field it names the form's words, opens the fold it is in and puts the focus there. Where an existing Schedule was chosen, a refusal that names its name or cadence stands at "When".
What was typed stays in the page, also when another Project is chosen and after the button "Close" or Escape, until its Question is added or the page
is loaded again. A form that is open when its Question is added, as after another Project was chosen meanwhile, is then empty again, with the focus and the fold as they were, unless something else was typed in it. [Without an answer](#a-press-until-its-answer) the page adds that pressing again, with nothing changed, adds nothing twice.

The Question is a new file, with mode 0600 or that of a neighbour, written under a name that does not end in `.yml`
and then given its own, so that a Firing reads it whole or not at all. The name is the title in lower-case letters,
digits and hyphens (`question` when it has none), with `-2`, `-3` where it is taken, also by a resting file. A name
that would begin with the title's own number gets `q-` in front, so a title numbers nothing. Where names of the directory begin with
a number and `-`, the new one gets the number after the highest, as wide as that one; when it needs a digit more, as
after `99-`, the names go on as `z100-`, which sorts behind every number. No file is written over another.

The same brief sent again to the same Schedule adds no file where an active one holds exactly that text, and is
answered as the first press; a resting one does not count. A new Schedule gets its Question first and then its entry,
at the end of the list, so a stop between the two leaves no Schedule without a Question. A stop there may leave the
file, which the same brief then finds. A write of the entry that is refused takes away the file this press made, and
the directories it made where they are empty.

The page then says when the Schedule fires next and how many Questions stand before the new one, counted from the one
the Schedule asked last, as its state file in `<Host home>/schedules/` has it. A new Schedule whose directory
already holds Questions asks those too, and the answer says how many are there. A file over 1 MiB and a link out of
`schedules/` are counted as Questions without being read.

**Rest and wake.** The dialog lists the Questions by title in the order they are asked, a `.yml` entry that is none
with why, and the resting ones folded away; at most 200 of each, with the number of the rest. "Rest" moves a file into
`retired/` and "Wake" moves it back. Neither overwrites a file. A Question rests only beside another that the page
reads and whose Task the Workflow of the entry takes, its `round` included; a link to the file that is to rest does
not count. Otherwise pause the Schedule. A Question whose title another one of the Project has neither rests nor wakes, and is
refused in the same words as a new one; its own file is no other. A file that is a link is moved by hand. After a rest or wake the list is
read again, for at most 30 seconds, also in a dialog of the Schedule that was opened again before the answer, where the focus stays at the Question that has it. Until then "Rest" and "Wake" are dim and do nothing, which the dialog says below the list; what came of the press stays, and every
other button works. The resting ones stay folded or unfolded, and the focus stays in the dialog.

The page reads no file over 1 MiB. For a Question it writes nothing outside
`<Host home>/projects/<project>/schedules/` but the entry of a new Schedule. A directory on the way there that is a link is refused; the directory of one Schedule, or a
file, may be a link only to a place below that `schedules/`.

## Approve a merge on the page

With `--socket`, `--allow` and `--approve` together, or on Linux with the setting `approve` of
[the row](#the-row-of-the-host), which needs `serve`, "Review" stands on each open pull
request of one repository: in the list on System, and in the dialog of a question of Home that
[names one](#home), listed or not. Where System says that open pull
requests of that repository are not shown, a field there takes the number of one, 1 to 9 digits,
and "Review" or Enter opens its dialog. Otherwise the page has no such button and
every such request is refused. `--approve` without `--socket` and `--allow`, or with a file that
is not right, stops the start with the reason: a proxy to a port can stay when the page has ended,
and [then serves whoever listens there](#on-a-phone). The row's page on another system than Linux
does not run with `approve`, and the Host's log says why.

A repository named for the buttons says where they stand; which repository is merged in is decided
by the checkout that `approve.ts` is set up with, so name the same one. A read whose answer gives
an address other than `https://github.com/<repository>/pull/<number>`, the cases of the name
aside, is a read that failed, and its head cannot be merged.

### Set it up beside the Host

On the Host's machine, where `gh` on the Host's `PATH` is signed in to an account that may merge and
comment, add `approve` to the row's config, as the
[setup guide](../../docs/operations/setup.md#open-the-dashboard) shows:

```yaml
    approve:
      repository: owner/name
      checkout: /home/me/name
```

It needs no file of its own and no SSH key.

### Set it up with a bound SSH key

For a page run by hand on another device, `--approve <file>` names the command. The file is the
operator's, is read once at the start, and holds nothing but these two:

```json
{"repository": "owner/name", "command": ["ssh", "-T", "-o", "BatchMode=yes", "system-approve"]}
```

`command` is a program and its arguments, started without a shell. It gets one line of JSON
on its input and answers one on its output, as
[`bin/approve.ts`](#merge-what-the-operator-approved) does, which it is to reach.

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

4. Write the file above, with mode 0600, and start the page
   [over a socket](#over-a-socket) with `--approve <file>` beside `--socket` and `--allow`.

Update the Host first, then the dashboard: an older command refuses a request it does not know, and merges nothing.

On the Host's machine itself the command can name `node`, `approve.ts` and the checkout
with no SSH.

### What the dialog does

"Review" asks the command to read the pull request, and shows, from the top:

- its title, with a link to it and its head (12 digits, linked to the commit);
- the gate's answer in words (`merge`: "Can be merged"; `ask`: "Can be merged if you agree";
  `not-yet`: "Cannot be merged yet");
- one sentence on who acts next. Under `not-yet` it is "You have nothing to do now." only when
  each `missing:` line has a cause that ends without the operator, such as a run of CI, a review
  or a repair. With an open conversation, a check that waits for a person, or a line of a form the page does not know, it says that
  it may wait for the operator;
- under "Still waited for", what the `missing:` lines say, each cause once and nowhere else, in
  short words without a hash, a Work ID or a path. A check that ended otherwise than by failing is said to be what it is:
  cancelled, skipped, out of time or without a result. While tests run, it does not also say that they have not run;
- under "Yours to decide", an item for each `ask:` line, in words that name what it is about
  and, where it has paths, the number of files. Lines that differ only in their path are one item,
  and the paths are folded; an item on the lock file or the workspace file names that file, and
  one on a version that moves names the package it moves in. What the reviews name is said once however many name it: the kinds in the words of the
  gate's own lines, such as "the merge rule" for `merge-rule`, and an unknown kind as it stands; and that what a review found is not known. A kind that only a review of an earlier head names
  stands behind "An earlier review". Weakened tests are one item for the reviews of this head and one for those of earlier heads, since a like number does not say that the tests are the same: the number of
  tests where one review names some, else how many reviews do. Each of these says to read more in the comment on the pull request, with a link to the pull request: the gate does not
  give the address of the comment. Under `not-yet` it says that the
  decision is not for now;
- under `merge` and `ask`, "Approve and merge", the one filled button of the dialog, which
  merges that commit into `dev`; `approve.ts` reads CI and the reviews again right before;
- in a fold, "The lines as they were given", every line of the gate, whole.

A `missing:` or `ask:` line of a form the page does not know is also shown whole on its side,
outside the folds, and so is a line that begins with none of `met:`, `missing:` and `ask:`.

Of a pull request that is no longer open, also one that was merged or closed while the gate ran,
the dialog says that it is merged, into which branch and as which commit, or that it was closed
without a merge. A command that does not say this gives the gate's `missing: the pull request is
closed`, and the dialog then says that it is no longer open. In neither case does it say what a merge
would need, outside the fold, or have a button to merge.

From a press of "Approve and merge" on, the dialog no longer shows the answer, the sentence and the
lists of the read before it: not while the merge runs, nor after it ended, nor when the outcome is
not known. The lines of that read stay in the fold, "The lines as they were given before the press",
unless the end of the merge brings lines of its own, which then stand for them.
The exception is a gate that gives [what the dialog did not show](#what-a-merge-needs): nothing is
merged, and the dialog shows the gate's answer and reasons as they are now, says "Not merged: what
is yours to decide has changed", and has "Approve and merge" again, for a press on those. Where the
read is no longer kept, the reasons stand with the end of the merge.

A read takes seconds to minutes and a merge can take over ten, so neither waits on a
request of the browser: the server starts it, keeps its state in memory, and the open
dialog asks for it every 3 seconds while it goes on. Closing the page or losing the
connection stops nothing, and "Review" again shows where it is while the pull request is in
the list. Two presses for the same head, also from two devices, are one approval.

One merge runs at a time. A press while another runs is taken and waits for its turn: of those that
are due, the one that has been due longest goes next, and a new press is due at once. When the
command answers `merged: false` with `later: true`, nothing is
wrong and only the check of the newest `dev` has not run or not ended: the server keeps the approval and
asks the command again with the same head, answer, reasons and time of the press. It is due for that half a minute after that answer and
then a minute after each further one, until the command answers anything else. Meanwhile other presses go on. An
approval holds for 30 minutes after its press, waiting included: then nothing more is sent, and
the end says "Not merged" and why. A merge that runs at that moment goes on, within [the limit of the command](#what-a-merge-needs), and its answer counts.
While a press waits, a new read of that pull request is not started. A stop of the
dashboard sends none of those that wait. Each ask of a press that waits runs the whole gate again, and a gate that
fails or refuses then ends the press as "Not merged". The dialog says what a press waits for, and so do
[the rows](#what-the-rows-say-of-a-press). The time of the press is that of the server's own clock when
it took the press, never one of the browser, and [the comment](#what-a-merge-needs) names it.

The server passes a merge on only for a number and head that a read since its start
answered with `merge` or `ask` within the last 30 minutes, and only from a page that showed
that answer with those reasons: a page that shows an older read, such as one that another
device has read again since, is refused and then shows the newer one. Those 30 minutes of a read limit
the press, not the sending: a press that waits can be sent up to 30 minutes after it, when the read is older
than that. The server sends the
command the answer and reasons it read, never text of the page, and sends a merge again by
itself only after `later`. A merge that was stopped for what was not shown counts as a read of the
new answer and reasons. A read may take 11 minutes and a merge 35; the command is then ended with its
process group (SIGTERM, and 2 seconds later SIGKILL), as when the server gets SIGTERM,
SIGINT or SIGHUP, or ends on an error of its listening socket. A command that cannot be
started, also for want of file descriptors, is told as one that did not start. Over SSH
that ends `ssh` here, not what already runs on the Host's machine.

The dialog then names the commit and the time its merge ended, and says what the command
answered: merged; not
merged and why; not sent, where [nothing was sent](#what-the-rows-say-of-a-press); or, when no answer came or it does not know, that the outcome is not known,
with a link to look. When the pull request is merged and the command did not carry out the
request, as when the merge was of another head or into another branch, the dialog
says that it is merged, gives the reason and says to look at it on GitHub, where the comment
that records the approval is, or, where the command did not see it written, may be missing, as
for a merge by someone else. "Not merged" says that the pull request holds that comment where
the command wrote it before the merge was refused. Only a refusal of the server says that a press
started nothing: after any other failure of one, the dialog says that this is not known and
asks for the state, with no button until it has it. A refusal in plain text, with status
403, 404 or 405, as of a server that was started again without the button, ends the asking:
the dialog says that the dashboard cannot approve now, and, where it was watching a merge or
had an unanswered press of one, that the outcome is not known. An end of a merge is kept
until the server stops or the pull request is read again. Opening the dialog on an end that
is over 30 minutes old starts a new read. After a new start of the server
the state is gone: a dialog that was watching a merge says that the outcome is not known. When a merge ends, the server
[reads System again](#what-it-reads) by itself, and the page asks for the view until that one is there.

`/view.json` tells a page that may approve, in `approve`, what the server knows of all of them:

| Field | What it holds |
| --- | --- |
| `presses` | Each press that waits or runs, or ended in the last 30 minutes, in the order of the presses: `number`, `head`, `url`, `at` (the press), `state`, `reason` where there is one, and `ended` once it has. `state` is `waits`, `runs`, `merged`, `not-merged` or `not-known`; with `waits`, the field `waits` is the number of the pull request whose merge runs, or `dev` |
| `closed` | Each pull request that a read of the dialog found merged or closed in the last 30 minutes: `number`, `url`, `at` (the read), `merged`, `into` and, when merged, `commit` |

### What the rows say of a press

From the moment of a press, before any answer, the row of each question on Home that names the pull request says at its
right what becomes of it, and the button of its row on System says it in place of "Review". The rows follow the press
when the dialog is closed, on every page, in every browser and after a reload.

| Words | When |
| --- | --- |
| "Merging…" | The press was made, or its merge runs |
| "Waiting for dev", "Waiting for PR 7" | It waits for the check of the newest `dev`, or for the merge that runs |
| "Merged", "Closed" | The command or a read said so |
| "Not merged" | The command merged nothing. The second line says why |
| "Not sent" | Nothing was sent: the 30 minutes were over, the dashboard was stopped or it refused the press |
| "Not known" | The command does not know, or the press got no answer |

The dialog of the row has the reason whole and follows to the end. The page holds only that a press was sent, refused
or not answered, until the view tells of it or of a later press or end. A dashboard started again knows
no press. A question that names several says first what goes on, then what went wrong, with the number, and else how many
are over: "1 of 2 merged", "1 merged, 1 closed" or, with a third that may be open, "1 merged, 1 closed of 3".

[`src/view.ts`](src/view.ts) reads which pull requests a question names in a plain form (`#41`, `owner/name#41`, spoken words such as "PR 41", and
`https://github.com/owner/name/pull/41` with at most one mark of punctuation behind it): `linked` may be open, and `gone` are not in the whole
list of their repository. `unsure` says that one so named is neither, that the text was cut, or that without these forms it still holds a digit or
github.com, as with `utf8` or any other spelling of an address: such a question stays on Home until its line in the notes goes.
Any other is settled when one was merged by a press, or found merged or closed by a read, and no other may be open or an issue (`#7`): it
does not count, and leaves Home with the view that began after that. One in the notes 30 minutes later is shown again.

### What can still reach it

A press needs what a [save of a label](#save-a-label-on-the-page) needs: the allowed login
over the socket or the guarded port, the page's own `Origin` and the token of this start.

Another user of the machine who listens on a port after the page can serve a page of the same
origin, whose script, or service worker, lives on when the real page is back, takes its token and
merges, or edits the Schedules. So the row approves and edits only with
[`serve`](#the-address-of-the-row), and a page run by hand only over a socket. With `serve` this is left:

- the moment between the end of the page and the end of the `tailscale serve` that serves it, and the
  two cases in which [that one stays](#the-address-of-the-row): a kill of its guard and the Host
  together, and a program that leaves the group;
- a proxy of your own, such as one made with `--bg`, that still serves the same address, wherever it
  points, or that points at the page's port from any other address. One that points at the page's
  port without [the path](#the-path-of-the-row) of this start gets 403; where one points elsewhere,
  another user can listen. The log says only of one at the same address that the address is not
  served. Turn each of them off;
- a script that somebody left in a browser earlier, while the same address (its name and port) was
  served by such a proxy. Turning the proxy off does not take it away: give `serve.https` a port that
  no proxy of yours ever served. Or, in each browser that opened it, first close every tab and
  installed app of that address, whose script would run on, and then clear its data
  and cached files.

Past the page:

- Every process of the dashboard's user can send any header to the socket or the port, take
  the token from `/view.json`, and so read and approve; on the port of the row it first has to read
  [the path](#the-path-of-the-row), as from the list of processes. So can root, to the socket, and to
  a port through a process it runs as that user. With a port, as the row has,
  those include the Workers of the Host while their sandbox is off, and its Checks, also a
  sandboxed one without [`network: false`](../verification/README.md#checks-config): code under
  review can then approve a merge, its own among them, that the gate answers `merge` or `ask`.
- What [the guard of a port](#the-guard-of-a-port) says of `tailscaled` run as your user holds
  here: in userspace networking a device of your tailnet that has learnt the path of the row can
  approve with a login of its choosing.
- With `--approve`, every such process can read the key and run the command, which merges with no
  login, no token and no 30 minutes, or change the file before the next start.
- Whoever holds a device signed in to the allowed Tailscale login, or controls that account
  or the tailnet's administration.
- On the Host's machine, whoever can run `approve.ts` or `gh` as that user.

The forced command with `restrict` keeps the key from running anything else there.

## Hide emails

The switch "Hide emails" on the page System makes every email on every page read "hidden", for a
screenshot: the email of an Account, a label that holds one, and an address in any text
that System gives, such as a title or a note. The choice stays in this browser. While it
is on, the dialog has no field for a label that holds an email.

It hides what is on the page, not what the browser received: `/view.json` still holds the
emails. An address is found by its form (a name, `@` and a domain with a dot, or one cut off
with "…" after its `@`) or because it is the email of an Account. A text cut off before the `@` still
shows that part, and the address bar is not part of the page.

## What it shows

- The pages are Home, Tasks, Research and System, in the side list, and [on a phone](#on-a-phone-and-with-a-finger)
  in a bar at the bottom, with the same icons. The list stands at the left and the content takes the rest of the
  window but for one margin, which grows with it. Where there is room, sections stand beside each other, read from
  left to right and from top to bottom in the order of importance. A
  line of running text stays at about 80 characters at most. Text and its sizes grow a
  little on very wide windows. A column of the board without a task is only as wide as its
  heading, on one line, where the window is wider than 1100 px; from there down the board is [one list](#on-a-phone-and-with-a-finger).
- [Changelog](#changelog) is a page of its own that only System leads to, and System is the present page in the list and the bar while
  it is open.
- Three other addresses open the page that holds what they name, and become its address: `#health` opens System,
  `#accounts` the quota on Home, and `#project-<name>` Tasks with the filter of that Project.
- A link to a part of System leads there from any page, opens the part and gives its row the focus.
- The round arrow at the top right, "Read again" to a screen reader, asks for a new view. The time of the view stands
  there only while System is read; a line above the page says when the view is old or the last read failed.
- What opened a dialog has the focus again when it closes, also when a new view was drawn meanwhile; where it is gone,
  the heading of the page has it, as it has for a task opened by its address. "Close" keeps the focus when the dialog is written again.
- The dialogs of an Account, a Schedule and a task end with, or have above the buttons, "Read at" and the time of the view they show; that of a
  task follows the view and adds when its Works were read, and that of a Schedule says apart when its Questions were, where that is another time.
- To a screen reader "Rest" and "Wake" name their Question, and "Take up again" and "Put back" their Schedule.
- The dialog of an Account is its one full account: the name that [Home](#home) gives it, with the whole ref and the email
  below, the field of the label where the page can write, its state, in the warning colour when it is neither
  `headroom` nor `blind`, "Usage limits", "Limit resets" and the Works that run on it. A press on its row in the
  [quota](#home) or in the list of website Accounts opens it.
- Each window of a reading that has not reset is a row under "Usage limits": its name
  ("5-hour limit", "Weekly limit" or the Provider's own), when it resets, a bar and the
  percent used. Where the reading was more than an hour old when System was read, or the Account is `blind`, the row says, behind when it
  resets, when it was read, and the dialog of a `blind` Account then says "Quota read at" that time in place of "Quota not known". A `headroom` or `blind`
  Account whose windows have all reset reads "Reset since the last reading", and one without any
  window "Gives no number". A window that Home has no column for and that is fuller than the two it has stands first.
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
  names file. From 48 hours before the first of them expires, the row of the Account on [Home](#home) says "reset expires",
  and for a website Account its row in the list that "13 website accounts" opens, with when; it is nothing System waits for. Both need `worker.list`: without it no Account is listed, and no reset.
- A date that is not today's has its day and month, and one in another year its year.
- A label stands for the ref of an Account that the answers name, in running Works, the tags
  of tasks, the steps in a task's dialog, the Account's dialog, Home, and where the text of what a Work waits for names
  the ref. Reasons of failures and of tasks, and notes, are shown as System gives them.
- A sign-in that `status` lists is shown also when `worker.list` failed.
- What [waits on Home](#home) are the items of each Project's
  [notes](../../docs/operations/coordinator-notes.md#the-notes) under "Asked of the
  operator". An item in the form `<date> <time> UTC: <question?> Recommend: <answer>.`
  is a question. Its row opens a dialog with, from the top: the question whole, the Project and how long ago it was
  asked, the title of each listed pull request it names, "I recommend: <answer>" where there is one, its options, the buttons that open
  [Review](#home), the
  rest of the note folded under "Why", and that the operator answers in the chat with the Coordinator. That rest is
  what follows an empty line, and, right below the item, the indented lines from the
  first that begins a list or follows a line ending a sentence. A line goes with the text
  above while the question or a `Recommend:` of the item is still to come. A line that begins
  with a small letter begins no detail unless it begins a list. A numbered line begins a list
  where the line above ends a sentence or with ":", or where it is 1 and a 2 follows.
- The recommendation stands whole while it has at most 200 characters. A longer one is cut at the end of a word with "…"
  and stands whole under "Why". Its answer is bold: it ends before the first comma, stop, colon or semicolon with a space
  after it, or before "because".
- An item that begins with a date in another form, such as `2026-12-25:` or `2026-12-25 07:4x UTC:`, is read in the same way.
  The date is in neither the row nor the heading: the dialog says how many days ago that day was, and the date as it is written, which is all it
  says of a day that the calendar does not have.
- The question of an item in another form is its first sentence, at most 160 characters, and the
  rest is under "Why"; an opened fold stays open over a read. It says how long ago
  it was asked when it begins with a date and time as above, else when its notes changed.
- A question in prose before a list is shown when its paragraph, the last one before the
  list, ends with "?" and the list begins with a numbered entry without a date and time as
  above: the paragraph is the question, and the numbered entries from there up to the first one
  that is not numbered, or has a date and time, are its options.
- An item begins with `-`, `*` or a number of at most three digits with `.` or `)`. In the first
  sentence of a note, a dot after a number or an abbreviation such as "e.g." ends no sentence
  where the paragraph goes on, nor does "no." before a number.
- Items with a date stand first, the newest first over all Projects, then the others.
- What else stands before the first item of a list is an item of its own where it holds a question, also above "- Nothing.",
  which alone asks nothing. The question is its heading, and where other sentences stand before it, also after a date, the whole text is under "Why". Other text there is not shown: Home then does not say that all is quiet, and System says under
  "Not read" which Project's notes hold more than is shown.
- Not shown either are backticks,
  the `**`, the `#` of a heading below `##` and the boxes `[ ]` of Markdown; a `**` beside a
  `/`, as in a path pattern, stays.
- A task on the board is one row that opens [its dialog](#the-dialog-of-a-task): its title on at most two lines, or three in a column of a computer, and,
  dimmed, its Project and its time, which goes to a line of its own where a column has no room beside the Project and is how long ago its newest Work began or, without a Work whose beginning the page knows, when it is due;
  a done task without one has no time. A sign at the right, read as a word by a screen reader, says "Running" where a Work
  of the task runs, else "Failed" where its last Work failed and the task is not done, else "Stalled" for a stalled one.
- "Find a task", above the board and the table, holds back each task that lacks one of the words typed: each word is looked for, without regard to case
  or accents, in the title, the ID and the Project. While something is typed only the tasks, their count and "Clear filters" are
  written again, and a read keeps what was typed with the focus and the cursor. While a letter is still being put
  together from several keys, in any field, a new view waits until it is whole, but only as long as that field has the focus: within half a second after that it is drawn.
- Tasks has filters for Project, status, Worker ("Nobody" among
  them) and due date. Each lists only the values that
  occur, and they hold for the board and the table and stay when the page reads again. One
  whose value no task has after a read that knows the task lists, and the Project filter
  whose Project is gone, are
  set back to all and stay so. "Nobody" leaves out a task with a running Work whose Worker the page does not
  know. While a filter or a typed word holds, the page says how many of how many tasks
  are shown and has "Clear filters", which clears them all and leaves
  the focus on the first filter; else it says how many tasks there are.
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
- The table and the dialog give the reason of a task. That of one whose state rests on words of the list (waiting, doing
  or done) is marked "Written by hand"; of a list that `todo.list` did not give, only waiting and done
  are. One whose state is not known reads "Could not be checked:" and why.
- Below the tasks, "N Works running" is a fold with the running Works that `status` lists, the one that began last
  first, of one Project where that filter is set. Each shows its step in the words of the dialog of a task, how long
  ago the Work, not the step, began, its Project and its Workers, or the tag "Host" while a Check of a Work that was read one by one runs.
- A second fold, "N published changes beside the tasks", holds the changes that no task there names, by its Works, its pull
  requests or, where `todo.list` did not give them, the numbers in its reason: of
  `ended.latest` of `status` the `development` Works that succeeded and have a pull request, one row for each pull
  request. These are Works that a Coordinator submitted, at most 10. The fold says that more Works ended than the
  Host lists, where that list was cut. `status` only counts the Works of Schedules, so it also says how many of them
  succeeded in its period and may have published a change. Where a change may belong to a task all the same, the fold is
  "N published changes" and says so: a task list of its Project was cut or not read, or a task that only `status` gives
  names no pull request, or not all of them.
- System counts the Schedules that are not kept aside and report a reason, a trouble or a failed last question, names them and leads
  to Research, which shows [which they are](#research). There, and in the reason of a Work, an ISO time is said as every time
  of the page is; in those of a Schedule a Work ID reads "a Work" and a "Firing" a run, and its dialog gives each Work
  they name by its ID, with its title while it runs.
- "Most common reasons" holds only reasons that came at least twice, each with "a commit", "a Work",
  "an Artifact", "a time", "N" for a number or "some Workers" where its Works differ, cut at a word after 300 characters, with the
  whole reason in a fold.
- A line of System that begins with an operation that failed names it in the page's words.
- The reason of a failure that the answers do not hold reads "The reason was not read."
- System lists the failed Works of the period and those whose result was not published: those
  of `work.list` that began in it, and those `status` names, save that a Work named only in a
  group of reasons and held by no page is counted as not listed, not listed. Each row has the
  title (that of `work.list` where a page holds the Work: `status` may cut its own), the
  Project, the reason, when it began (when it ended, where no page of the list holds it) and
  what became of it later: whether it is settled (see below), "running again" or nothing. The same
  work is a Work with the same Project, Workflow and title, and later is one admitted after it;
  a Work without a title is the same as none. Several failed Works of the same work are one row
  that says how often, and its unpublished Works are another. Of a Work that no page holds,
  nothing is said of what came after it, and it is a row of its own. A success that is known as
  unpublished does not count; while `status` counts unpublished Works that the list does not
  have, no success does, since it may be one of them. One whose last publication attempt failed
  before the period is in no count of `status`, and counts as a success.
- A failed Work is settled when a later success of the same work is known, when a later repair of
  the same Work succeeded, or when an item of the work list that names it is done. Where that list says on which day
  the item was done, this holds for a Work that ended before that day, or on it unless the Host says it is the item's
  last Work and failed: else which came first is not known. Such a day settles no unpublished Work, since the Host does
  not tell when a publication failed; its item settles it where its merged pull requests alone make it done and it is the item's last
  Work, the only one the Host compares with the last merge. Of an earlier one the Host's answer does not tell whether its
  publication failed before or after that merge, so it stays under "Succeeded, not published". The day a
  Work ended is taken in the time zone of the Host, and a Work whose end time `status` does not give is not settled by
  a day. A row is settled when all its Works are, and says which: "succeeded later", "repaired later" or "its task is
  done".
  The page takes what a Work repairs from the lists of `todo.list`, and a repair counts under the same rule of
  unpublished Works as a success. A Work whose publication is still open counts as running. It cannot
  see: a task that went on in a Work that neither repairs the failed one nor has its title (a second
  try under another key) while its item is not done; a repair that no work list names; an item that
  does not name the Work; an item done over 7 days ago, which `todo.list` leaves out; and any of
  this of a Project whose list was not read.
- Failed rows that are not settled come first, under "Not succeeded since"; those of which that
  is not known stand under "Not known whether succeeded since". Unpublished rows that are not
  settled stand under "Succeeded, not published", and settled rows under "Settled since". Where
  `work.list` was not read, there are no such headings. System shows
  20 rows and a button for the rest, and says how many failed and unpublished Works of the
  counts of `status` it does not list, such as one that began before the period and that
  `status` does not name. A failed Work that ran when `status` was read, or began after, is
  listed and stands for none of its counts; where `status` leaves running Works out, one of
  those that failed before its page was read may stand for one that is not listed.
- A press on a row opens a [dialog](#the-dialog-of-a-task) with its Works, read then, the pressed one
  unfolded. A pull request that a Work published to is a link.
- A row cuts a reason after 300 characters and its dialog after 600.
- What was not read may hide a thing to look at, so [System](#system) then has a "+" in its heading, or says how many
  parts were not read and never that System is well. Such a part is an operation that failed or that the Host lacks, a task list, notes or pull requests that could not be read, a list that was cut, a task whose state could not be
  checked, the settings of the Schedules, and all that changed since the view when the last read failed.
- A view over 10 minutes old tells nothing of now: the page then begins with "3 h old, not known now", also while System
  is read again, and never says that it is well.
- The words that begin System are, with their dot, also the sign of Home, which leads there: green with "System is well", amber with
  "3 to check" ("3+ to check" when a part was not read) or, with nothing to check, "2 parts not read", and in the colour of
  trouble, words too, "Host not ready" or "3 h old, not known now". The words alone tell each from the others.
- System also says why the
  names file could not be read, which also counts as a part that was not read; and of an open pull request whose checks passed that it "waits for its merge", a draft
  too, unless it is known to belong to work
  that still runs: a running review of `work.list` names it, a running Work that `work.show` was asked for published it or repairs its change, of a task or not, or it is the pull request of a running
  Work of a task. That is the one the Work published or reads, and for a repair or a review that of
  its change, as `work.show`, `work.list` or `status` tells. Where no answer tells that of a repair or
  a review, where `work.show` of the running Work failed, and where `todo.list` failed and the reason in `status` names a running Work, every pull
  request of the task counts. A [`diff-review`](../work/README.md#diff-review) holds no merge and does not
  count here, except in that last case.
- The row of failed Works that need a look leaves out the settled ones, and there is none when all are settled. It never says more than the count of
  `status` and the failed Works that ran when `status` was read or began after it, which that does not count: "3+", and "At least 3" in the part that lists them, where some are not listed, it is not known of some or `status` leaves running Works out.
  Where that leaves open whether there is any, what came after them counts as not read. The row of results that were
  not published leaves out the settled ones too.
- What could not be read is said to be not known, not to be none: the schedules when
  `host.status` failed, the open pull requests of a repository, and the task lists, also
  beside the tasks that Tasks does show.
- With [`schedules`](#change-the-schedules-on-the-page), the Project of a Schedule is that of its
  entry, and an entry that `host.status` does not list yet reads "Not read by the Host yet".
- A running Work whose Attempt runs shows its step and Workers. What `status` says it
  waits for is shown only while none of its Attempts runs, and one that names a Worker on a
  step that has ended meanwhile is left out. An Attempt that is of an earlier Host and not
  confirmed stopped is not at work: its Worker is not shown on the Work, its Account or its
  task. These are all that `status` lists as such and the one that the Work waits for, so one
  that is cut off the list and not named there still shows. A Work that waits for one keeps
  that text. A Work that was not read one by one and whose `status` names its Check reads
  "At the Check": the page does not know whether the Check runs.
- When `status` left running Works out, the page says how many, on Tasks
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
  with "…" name none. Of a list from `todo.list`, `#41` alone never links to a repository that
  a reason of the Project names before a number, as `owner/name#7`: that is not the Project's
  own.
- A text without a list is one item. The last item of a text that `status` cut ends with
  "…" where the cut is, and says in its fold that the notes hold more. A recommendation,
  in the form above, that the cut may have reached reads "The recommendation was cut; see “Why”." and what
  there is of it is in the fold. A cut just after a marker adds no item: what stands before it says
  that the notes hold more, and only where nothing does is there an item "…".
- A text or an item that is empty, or says only `Nothing.` or `None.`, with or without
  `- `, counts as nothing asked, unless it was cut there.
- A Project without a `HANDOFF.md` or the heading asks nothing: it has no row on Home, and no
  page names that. Where the notes could not be read for another reason, System says why, Home does not say that
  nothing waits, and System says whose notes those are.
- What `status` left out is counted: the notes of Projects, sign-ins and open pull requests on System, where Home then
  has a "+" or does not say that nothing waits, and tasks and task lists on Tasks, in place of "No task here." where no
  task is left to show.

- In the dialog of a pull request "Hide emails" hides the emails too.

### Home

Home holds what waits for the operator and what quota is left, and nothing else: names, numbers and signs, each a
press away from its explanation. The rows stand on the page itself, without a box. With three questions, a signed-out Account and
six Accounts it is at most 850 points high at 402 x 714 and has at most 110 words, which `tests/page.test.ts` holds.

**What waits.** The heading counts it: "3 things for you". It is "3+ things for you" where more may wait: notes of
Projects that were left out or not read, notes with [text before their list](#what-it-shows) that is not shown, a note that was cut, sign-ins that `status` left out, a read that failed, or a
view over 10 minutes old. Without a row it is "All quiet", and where more may wait "Not known what waits". The line under it is [how System is](#what-it-shows).

Each thing is one row with an icon, at most two lines high, and a press opens it. A question whose pull request was approved
here also says [what became of that](#what-the-rows-say-of-a-press), and one that is settled by it is not counted. First come the questions and notes that
[the notes of the Projects](#what-it-shows) ask (`operator.asked` of `status`), then the signed-out Accounts
(`operator.signedOut` of `status` and `worker.list`).

| Row | What it reads | What it opens |
| --- | --- | --- |
| A question or note | Its text from the first word: the question or first sentence, "Recommend: …", the options and the rest, in one line of single spaces. It is cut at the end of a word with "…" after at most 85 characters, or before that where its two lines are full, and ends with "…" also where the notes were cut | The dialog of the question |
| One whose whole text is "Merge PR 41?" or "May PR 41 be merged?", alone or with "Recommend: " and one word | "Merge PR 41?" and, where `status` lists it, the title of the pull request | The dialog of the question |
| An Account that is signed out | "Sign in" and its name, and since when it was seen so | The dialog of the Account |

The page does not judge what a note asks: what is not seen of it is behind the "…". For the short row the number may also stand as "pull request 41",
`example/shop#41` or the address, and the note has exactly one pull request linked, with that number, of the repository that is named and that `status`
lists or the page can approve in; and the notes were not cut.

The address of a pull request of a repository that `status` lists, or that the page can approve in, reads "PR 41"
in a row and in the dialog, where it is a link. Any other address of a pull request on GitHub stands as it is written, in the dialog as a link.
A row whose note has exactly one pull request linked has the icon of a merge, whatever it says; every other question or note has that of a question.

A question or note that names open pull requests of `status` has each in its dialog, with its title, repository and
number, which is a link, and, where the page can [approve](#approve-a-merge-on-the-page), the button "Review PR 41". It
names one by its address or as `owner/name#41`, with the letters of `owner/name` in either case.
Where `status` lists only one repository and leaves none out, it also names one by number alone:
as `#41`, "pull request 41" or "PR 41", and after "pull requests" or "PRs" each number of a list.
A bare number can be that of another repository, which no rule on words can rule out, so the dialog
says which pull request "Review" reads. With several repositories a number alone names none: whoever
writes the question gives the address or `owner/name#41`.

A pull request that `status` does not list has no line of its own: its words are a link. Where the page can approve, the
dialog also has the button for one of that repository, unless `status` lists all of its open ones. It is named by its address or as
`owner/name#41`, and, with one repository, as "pull request 41" or "PR 41", but not as `#41`,
which may be an option or an issue. A spoken number gives no such button where the question says it is
of another repository: it also stands in that one's address or as its `owner/name#41`, or that
`owner/name` comes just before "PR 41", or just after it with "of", "in", "on", "from" or "at".

**Quota.** One row of one line for each Account of `worker.list` that a command signs in, Claude Code or Codex; those that can
work first, then the others, dimmed. It is called by its label, else "Claude 2" for `claude-code/2` and "Codex 1" for `codex/1`.
Beside the name stands a dot while a Work runs on it (to a screen reader how many, "at least" where `status` leaves running
Works out). Then come the 5-hour and the weekly window, each with a thin meter and the percent used. "5 h" and "Week" stand
once above the rows; a screen reader has them in each row. A window that has reset, or that the reading lacks, is "–", "not
known" to a screen reader.

A meter has a mark at the ceiling of the Account unless that is 80%, the default of the
[`work` row](../work/README.md#config): `worker.list` gives the ceiling in force and not who set it, so one that the
operator set to 80 has no mark here either. The dialog says each ceiling.

| Words | Where | When |
| --- | --- | --- |
| "signed out", "out of quota", "resting" | In place of the meters | The Account cannot work, and no time is known at which it can |
| "back 14:00", with the day when that is not today, or its date when it is six days away or more | In place of the meters | It cannot work until then |
| "at its ceiling" | In place of the meters | A window reached System's ceiling, also where its state does not say so yet |
| "quota not known", "no number" | In place of the meters | It has no reading, or one without a window |
| "~35%", dimmed | At the meter | Its state is `blind`, or the reading was more than an hour old when System was read; a screen reader has when it was read |
| "reset expires" | Beside the name | A free limit reset expires within 48 hours; a screen reader has when |
| "other 96%" | Beside the name | A window that has no column here is fuller than both that have one |

Where a label and such words do not fit beside each other, both are cut; the [dialog of the Account](#what-it-shows), which a
press opens, has them whole, and the meters of an Account that cannot work. Below the rows, "13 website accounts" opens a list of the
Accounts that no command signs in, under a heading for each place where they sign in, each with its ref, email, running
Works, a limit reset that expires within 48 hours and, where it cannot work, why; a press opens its dialog. Where
`worker.list` failed, the section says that the quota is not known.

### System

System begins with whether it is well, in [a few words with a dot](#what-it-shows), "Host not ready" among them. Then comes one row for each kind
of thing to look at, then what was not read, the open pull requests, the Host and the failed Works. A usual day, with four things to look
at, eight open pull requests and the row of the Changelog, has at most 120 words, which `tests/page.test.ts` holds.

A row of a thing to look at is one link: a sign, which a screen reader reads as "Trouble" or "To check", a name with its number,
in a second line what it is about, cut after 60 characters, and at the right a time where one is known.

| Row | Second line | Time | Leads to |
| --- | --- | --- | --- |
| "1 Host problem" | What the Host reports of itself | | The part "Host" |
| "2 stalled, nobody on them" | The titles of the tasks | When the newest Work of them began | Tasks |
| "3 failed Works", those that have not succeeded since | Their titles | When the newest began, or ended where that is not known | The part "Failed Works" |
| "1 result not published" | The titles of the Works | The same | The part "Failed Works" |
| "1 Schedule in trouble" | The titles or names of the Schedules | When the next of them asks, where that is still to come | Research |

Each row below those is one button that opens its part under it and closes it again, with a number or a state at the right. What is open
stays open, and the focus stays on its row, when the page reads again; the heading has the focus of a row that is gone.

| Row | At its right | Its part |
| --- | --- | --- |
| "Not read", only where something was not | How many parts | Each part, with why where the Host says it |
| "Release 27", the one that runs, or "Changelog" where none of those known does; only with [the setting](#the-row-of-the-host) | How many changes come next, those inside System included, such as "29 next"; nothing where none is known and [some were not read](#tell-what-each-release-brought) | No part: it is a link to the [Changelog](#changelog) |
| "Open pull requests" | How many, those that a list left out included, with "+" where there may be more, or "not known"; before it how many of those listed have a failed CI, with "+" where some are not listed | Each with its link, title, CI and [Review](#approve-a-merge-on-the-page); how many are not shown |
| "Host" | Whether it is ready, and its release, cut where it is a long path | The same whole, and each problem whole |
| "Failed Works" | How many of the period | The counts of the period, how many have not succeeded since and were not published, the Works, and "Most common reasons" |

### Changelog

The Changelog tells what changed in System, in the sentences that [pull requests hold for the operator](../../docs/operations/work-and-clients.md#write-a-task).
Its row on System opens it, and "System" above its heading leads back. From top to bottom it has:

| Part | What it holds |
| --- | --- |
| "Release 27 is running." | The release whose commit the Host runs. Where that is none of the five that are told: "Another version is running." |
| "Coming next" | What was merged after the last release |
| "Release 27", with its time | What that release brought. One that is newer than the one that runs stands above it with "not running yet"; where another version runs, the newest stands here |
| "Earlier" | One fold for each older release |
| "24 older releases", "2 changes not listed here" | What [`older` and `unread`](#tell-what-each-release-brought) count, each a link to the commits on GitHub; only where there are any |

- **A row** is one link to its pull request: the whole sentence, on as many lines as it needs, and at the right "PR 530" and the time of its merge,
  with the day where that is not the day of its release or, under "Coming next", not today. The newest is first.
- **A pull request without a line** stands only in the fold "25 changes inside System" under the rows of its part, by its title, cut after two lines.
- **A part without a line** says "Nothing new for you." before that fold. With nothing merged since the release "Coming next" says
  "Nothing waits.", or, where a change could not be placed, "Nothing is known to wait.". A release without any change that was read says
  "No change is known.".
- **When GitHub is read.** The page asks the dashboard at `GET /changelog.json`, which answers at once with what it knows and never waits
  for GitHub. With `?read`, as when the page is opened and on the round arrow, GitHub is read then. Without it, as by the page every
  five minutes while it is seen and by System for its row, GitHub is read only when the last read began at least five minutes ago. One read runs at a
  time, whoever asks. No other page asks.
- **A read that failed** leaves the last good answer, and one line above it says why, and from when that answer is. System says nothing of it.
  Of a command that cannot start it says only that, without its path.
  A read has the 120 seconds of [the command](#tell-what-each-release-brought), and ends with the dashboard, with the `gh` it started.

Like every page it is drawn once System was read, which tells the release that runs: until then it says that System is read, or why it was not.

What was read is kept in memory only, and is text of others: the page shows it as text, and [Hide emails](#hide-emails) holds for it.

### Research

Research begins with the latest answers of `research.list`, newest first: the first 10, and a button for the rest of
those that were read. An answer is a row with its title on at most two lines and, below it, its Project and how long ago it was
asked. A sign at its right, which a screen reader has as a word, says that it "Failed", or "Found nothing" where none of its points was found or its
evidence was not. The Works that still run are one line with their number, which folds out their titles. With answers
of several Projects, a filter shows those of one; it holds back no Schedule. Where `research.list` failed, the page says that the answers are not known, and where it has more than one page, that older ones are not read.

**An answer.** A press opens its dialog: the title, the Project, the outcome, how many points were found, when it was asked and
its whole text. The text is [read when the dialog opens](#what-it-reads), not before; until it is there the dialog shows
the conclusion as the list gives it, and says that it reads. A read that failed says why and has the button "Try
again". An answer that failed says its reason. The text was written by a Worker and holds words of websites, so it is
shown as text: marks of Markdown for headings, lists, quotations, code and bold give those, any other line stands as it
is written, and HTML in it is letters. A line or a list item that begins with three backticks or three tildes and holds another after them is such a line, and a block of
code ends only at a line with the fence alone. A fence on the line of a list marker opens its block in that item. A line after an empty one, a block of code or a quotation ends the lists whose items it is not set in to. Of a fence only one word, the name of a language, is not shown. Characters that turn the direction of writing are taken out, also of addresses. A link is one only to an `http` or `https` address, and the address is always seen, behind the
words of the link. Every line wraps.

**Schedules.** Below the answers each Project that has a Schedule has one fold. Its line has how many there are, how many are paused, when the next
one asks, of the times still to come, or, where none is, since when one was due, and, with a sign, how many report a reason, a trouble or a failed last question, and their names. In the fold a Schedule is a
row of two lines, its title and its cadence with its next time, or in place of these what troubles it, behind "Asking now" while it asks; a press opens
[its dialog](#change-the-schedules-on-the-page), which says all of its troubles. Paused ones follow, and deleted ones in a fold of their own. A fold
stays open or closed when the page reads again. A Project without any has no line. Schedules whose Project is not known have a
fold "No project known".

### The whole list

Tasks holds every item that `todo.list` gives for each Project
that `status` gives a list of, over all its pages, in place of the items of `status`. The
lists are asked at once and have a third of the time of a read, 20 seconds, less after a slow
`status`. For a Project where that fails or takes longer, on any page, or with a Host that
does not know the operation, it holds what
`status` gives, the page says how many tasks are left out and System says why. Items done
more than 7 days ago are in neither; the page says how many. A column of the board shows its
first 30 tasks and has a button for the rest; [in the list](#on-a-phone-and-with-a-finger) a state shows its first 10.
After a press on that button the first row that it brought has the focus.

### The dialog of a task

The row of a task on the board and its title in the table open its dialog: the title, the Project
and ID, the state with its reason, the pull requests with their state and a link, and its
Works, newest first. A Work's row says what it was ("Change", "Repair", "Review",
"Research" and so on, with the ID of its Workflow where that says more), the pull request it
published to or reviews, its title, how it ended, when it began and how long it took, but for a Work whose result was
published again after its end: when it ended is then not known. A
repair and a review stand under the change they belong to where that change is among the
rows. The row folds out the Work's ID, why it ended or what it waits
for, its steps with each Attempt (Worker, model, duration, tokens, outcome and reason, and
the criteria of its report with their evidence folded), the Verdict of the newest Check with its
duration at the step of that Check, and the pull request or comment it published.

- The address names the open task (`#<view>?task=<project>/<id>`), so a link and a reload
  open it, and going back closes it.
- The Works are read when the dialog opens, 10 at a time, newest first, with a button for
  older ones. They are not read again while it stays open; its state, reason and pull
  requests follow the reads of the page, and so does the end of a Work that was read while it
  ran. A read that failed, or that has no answer [in time](#what-it-reads), says so and can be asked again.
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

## On a phone and with a finger

A phone is a window of 820 px or narrower, or one of 500 px or lower with a coarse pointer,
such as a phone on its side.

- A bar at the bottom holds Home, Tasks, Research and System; the present page has the ink of the text and
  bolder type. The bar stands above the home indicator, and each page has
  room below its end so that the last row can be read above the bar.
- The board of Tasks is "List", here and in every window of 1100 px or narrower, whose columns would break words: one list down the page, with a heading and its number for each state, in the order in
  progress, stalled, to do, waiting, done and, where there is one, not known. A window that comes to that width or leaves it
  is drawn anew. The table keeps its order.
- "Find a task" has the whole width. Below it stand the switch between list and table and "Filters", which folds the
  filters away and says how many are set. Nothing there scrolls sideways: what does not fit goes to the next line.
- A dialog comes up from the bottom at full width. Its heading stays in sight at the
  top while its content scrolls, with the round button "Close" at its right, and "Approve and merge" stays at
  the bottom, away from it; "Save" stays beside its field. A field that is brought into view
  stands above the bar of pages.
  The page behind does not scroll. How far the keyboard of the phone leaves the buttons in
  sight is up to the browser.
- Where the pointer is coarse, at any width, buttons, fields, links and folds are at least
  44 px high. A field's text is at least 16 px at every width, so that Safari does not zoom in
  on it.

### From the home screen

Open the address [on the phone](#on-a-phone) in Safari, then Share and "Add to Home Screen".
The page then runs without Safari's bars under the name "System", its status bar takes the
colours of the page in light and dark, and a link to another site, such as a pull request,
opens outside it. The page keeps nothing for use without a connection.

The manifest is `/manifest.webmanifest`, and the icons are `/apple-touch-icon.png` (180 px)
and `/icon-512.png`. They are answered as the other routes are. The icons are drawn by
[`src/icons.ts`](src/icons.ts) when first asked for, so the repository holds no binary file
and the mark uses the colours of the page. The manifest has one colour, the light one, so what
a system draws from the manifest alone is light also in dark mode.

## What it reads

One read asks `status`, `host.status`, `worker.list`, `research.list`, pages of `work.list`
(200 Works each), every page of `todo.list` for each Project with a list and `work.show` of
at most 20 running Works and of the Works that these repair, and, but for the dialogs below, nothing else of the [client contract](../api/README.md). It
never asks `account.list`, which shows emails. The pages of `work.list` go back until one ends
before the period of `status`, at most 30 of them. The pages after the first have a third of
the read, and less after a slow `status`; where one fails or is not in by then, the view has
the Works so far and System says why.

The dialog of a task has a route of its own, `GET /item.json?project=<project>&item=<id>`,
with `from=<n>` for the Works after the first `n`. It is answered as the other routes are. It takes a task that the last read
listed, asks `work.show` for
at most 10 of its Works, and pages on through `work.list` for a title the read did not have.
A query of another form, or a task that the last view does not list, is 404. A row of failed
Works is read through `GET /failed.json?work=<id>`, with `from=<n>`, in the same way: the ID is
one of a Work that the last view lists as failed or unpublished, and any other is 404; where System
was never read the answer says why. Requests for the same Works while they are read share that read,
which fails after 60 seconds. A Work that does not answer in nine tenths of that is given as one that
could not be read, beside the others, and a title that is not found by then is left out.

The text of an answer is read through `GET /answer.json?work=<id>`, for a Work that the last view lists among the
answers; any other query is 404. It asks `research.show` and, where that names a final text, `artifact.read` until its end.

The server keeps the last good view in memory. It reads again when that view is 4.5
minutes old, or from a time after now, as with a clock set back, and is asked for, when it is
asked for with `?open`, as a page does when it is opened or reloaded and when it is seen again after more than 15 seconds, or when
its button "Read again" asks, but not sooner than 15 seconds after the last read began, and,
while there is a good view, not sooner than a minute after a read that failed ended, but
for a press on that button. After a change of a Schedule the next ask reads at once. When
[a merge](#what-the-dialog-does) ends, the server reads at once without being asked, or, where a
read runs, once more after it. `/view.json` answers with the last good view at once, also while a
read runs, and then has `"reading": true`; after a failed read it also has `error`, why
the last read that ended failed. Only while there is no good view yet does a request wait
for the read. A read that takes over 60 seconds fails, and a read that is over asks
nothing more. After a failed read the page shows the last good view and says why. The page
asks again every 5 minutes while it is visible, and when it becomes visible with an old
view. While it is visible and shows a pull request that it [may approve](#approve-a-merge-on-the-page), it asks 8 seconds after
each answer, so that a press in another browser shows, and 3 seconds after it while a press goes on
or ended after the view began.

An ask names the view that the page holds by its `tag`, as `have=<tag>`. While nothing in that changed, the answer
is the tag, `reading`, `error` and `approve`.

While the answer says `reading`, the page shows the view with its time and "Reading…", and
asks again 3 seconds after each answer, or 15 seconds after a request that failed, which it
says. The server begins no read within 15 seconds of the last: after a press on "Read again" the page then asks again in
the same way, and "Reading…" stands until the new view is there. A window that is not visible asks when it is seen again. While the page reads, by itself or after a press, the time of the view stands beside "Reading…". A view over 10 minutes old is said to be so
old, also while a request has no answer, and what it says of System is then not said to be so now. A request for the view ends after 90 seconds, since a server
without a view answers only after a whole read; the page then says that the dashboard did not answer. One for the text of an answer or
for Works ends after 90 seconds too, and one for the Changelog after 30, with the same reason; the Changelog is then asked for again as after any request that failed. An answer that says nothing new draws nothing. A new view is drawn over the old one:
the open dialog, the filters and what was typed stay, but a list of a filter that is
open at that moment may close.

An approval does not rest on the view: it rests on [the command's own read](#what-the-dialog-does).

A process of the command that does not end when its input is closed gets SIGTERM, then
SIGKILL, and the read ends only when it is gone.

When `status` cannot be read, System was not read. Another operation that fails, or does not
answer in nine tenths of the time that `status` left of the read, leaves its
part empty and is named on the page System. One that the Host does not have is no failure:
that page says once, in plain words, what needs a newer release of the Host, and so does the page
where that part would be. It is told by the code `unknown_operation`, over MCP by the whole
answer "Tool research_list not found" of a server without that tool.

A page that is still open after the Host went back to the release before draws every page from the view of that server. Where that view does not
tell which notes hold more than is shown, the page says nothing of it, and where it does not name the workspaces, Research has no button to ask a question.

An exception in a request is answered with 500 and "The page could not answer.", or ends the answer
where it had begun, and the page goes on, with a read or a merge that runs. The page writes one line
to its standard error, `ui: <name of the error> in <route>`, such as `ui: TypeError in /view.json`,
and nothing else of the error or the request; a route the page does not have is "another route".
The row keeps what its page writes there, and says the end of it in the Host's log only when the page
ends by itself.

## Limits

- Any process on the same machine, of any user, can reach `127.0.0.1`. Without `--allow` it
  reads the page. With `--allow` on another system than Linux it can write the login header
  itself. Use such a port on a machine whose users and processes may read what it shows. On
  Linux, `--allow` [guards the port](#the-guard-of-a-port).
- Two pages started in the same instant on a socket that an ended one left can both
  start, and then only the later one is reached.
- A connection that the guard could not place, such as one whose line a read of the table missed,
  is closed; the browser asks again when the page is loaded again.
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
- A Schedule whose last Work is not in [the pages of `work.list`](#what-it-reads) that were read
  shows its name alone.
- The page has no sign-in of its own, and submits nothing to System; the only changes the Host
  takes from it are [an edit of the settings file](#change-the-schedules-on-the-page) and the
  [Question files it adds and rests](#ask-and-rest-questions-on-the-page). A merge it starts is made on GitHub, by
  [`approve.ts`](#merge-what-the-operator-approved).
- What the server knows of reads and merges is lost when it stops. A server that is killed
  with SIGKILL ends no command, but for the [page of the row](#the-row-of-the-host), whose row
  ends it.

## Tests

`tests/view.test.ts` holds the rules of the view on made-up answers that fit the schemas of
`@system/api`. `tests/names.test.ts` holds what is taken from the names file and what is
refused. `tests/page.test.ts` runs the script of the page against a stand-in DOM.
`tests/socket.test.ts` runs the command on a socket: where it starts, what a write needs
and what it leaves in the names file, over a port of Linux too. `tests/peer.test.ts` holds the guard
of a port, `tests/row.test.ts` the row's page, the command of `serve`, with a stand-in for
`tailscale`, the path of the row, and that of `approve`, with the stand-in of the approval, and
[`host/tests/ui.test.ts`](../host/tests/ui.test.ts) boots a real Host with the row. `tests/server.test.ts` runs the command and the server against a stand-in
Host on a real socket in a temporary `SYSTEM_HOME`, over the socket and over
`system mcp --read-only`, and shows that the process of a command is gone after its read.
`tests/approve-button.test.ts` holds what the server starts for an approval, with a
stand-in for the command, over a socket and a port, and that a merge outlives an exception in a request. `tests/schedules.test.ts` holds what an edit of
the Schedules leaves in the two files and what a write needs; `host/tests/ui.test.ts` shows it in a
real Host. No test uses a browser: of the style for a phone and a finger, `tests/page.test.ts` holds
only that the rules are there, and how they look is checked by hand in WebKit at 402 x 714 and
874 x 340 with touch, and at 1470 x 820 and 1710 x 976.

## Merge what the operator approved

`bin/approve.ts` reads the evidence of one pull request into `dev` again and merges only
the head it is given. The page's [button](#approve-a-merge-on-the-page) reaches it through
the command of `--approve`, or as the row runs it.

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
| `{"do":"read","number":7}` | `number`, `title`, `head`, `url`, and the gate's `answer` and `reasons`. Of a pull request that is no longer open, before the gate or once it has run, `closed` holds `merged`, `into` (its base) and, when merged, `commit`, beside `answer` `not-yet` and the one line that it is closed, which a page that knows no `closed` shows |
| `{"do":"merge","number":7,"head":"<40 hex>","answer":"ask","reasons":["ask: …"],"pressed":"2026-01-15T10:00:00.000Z"}` | `number`, `head`, `url`, `merged` (`true`, `false` or `unknown`), and a `reason` for what did not go as asked; when the gate's answer stopped it, the gate's `answer` and `reasons`, and `unshown: true` when it stopped for what was not shown; `later: true` when nothing was sent and only [the end of `check` on the newest `dev`](#what-a-merge-needs) is missing; `recorded: true` when it did not succeed after the command saw the comment written |

`ok` is `false`, with a `reason`, when the request was not carried out; the exit status is
then 1, and otherwise 0. An answer to something that failed or was stopped holds `ok`,
`reason` and, but for `read`, `merged`; a failed answer can also hold `number`, `head` and
`url`. A request with another field or `do`, a number that is no positive
whole number, a head that is not 40 lowercase hexadecimal digits, a second line or a line
over 2 MiB is refused before anything is asked. So is a `merge` without `answer`, `merge` or
`ask`, and `reasons`, a list of texts: what the operator was shown of the gate. `pressed` is the time
of the press, in UTC and in the form above, and may be left out. One of another form, one more than a minute in the
future and one more than 40 minutes ago are refused too, by the clock of the Host's machine: on a dashboard on another
device whose clock runs ahead, a press can be refused. One up to a minute in the future is taken as pressed now.

### What a merge needs

It merges when all of this holds, and otherwise merges nothing:

- the pull request is open and goes into `dev`;
- its head on GitHub is the head named;
- the gate, run now, answers `merge` or `ask` about that head. `ask` is what the operator
  answers by approving; `not-yet` is never merged;
- where the gate answers `ask`, the request's `answer` is `ask` too and its `reasons` hold each
  one the gate gives, in any order; so a `merge` that became `ask`, or a reason added by a
  review that ended meanwhile, stops it, and fewer reasons do not. The reasons of `merge` say
  what holds, such as which `dev` was tested, and are not compared;
- after the gate, the pull request is read again, and `check` has succeeded on the commit
  `dev` is then at: in each check suite of that commit, such as one of a push and one of a
  pull request, its newest run. So while `dev` is red or its run still goes,
  nothing is merged here, also not the repair: a Coordinator
  [merges that](../../.agents/skills/orchestration/SKILL.md#6-merge). Where nothing else is in the
  way and `check` has not run on that commit or a newest run is `queued`, `in_progress`, `waiting`,
  `requested` or `pending`, the answer has `later: true`: the same request can be sent again. It has not
  when a run ended other than well or its state is another one;
- after a draft was marked ready, and again right before the merge, after the comment, the
  pull request is still open, goes into `dev` and has that head;
- `pressed`, where it is given, is at most 40 minutes ago right before that comment is written. The
  comment and the reads after it can take 3 minutes more, so a merge can still be sent up to about 43 minutes
  after the press;
- the comment that records the approval is seen to be written.

It then, in this order, marks a draft ready, reads the pull request, writes the comment that
[records the answer](../../docs/operations/work-and-clients.md#record-an-operators-answer),
reads the pull request again and squash-merges with the head as a condition of the call
(`gh pr merge --squash --match-head-commit`), so a head that moved meanwhile is not merged.
So no merge of this command is without its record. A merge that fails or is refused leaves the
pull request ready, not a draft again.

**A comment without a merge** says that the operator approved the merge of the head it names,
and when: the time of the press in UTC, as `pressed` gives it, however long the press waited, or, without
`pressed`, the time at which the command read its request, before it waited for the lock
and ran the gate. A review that ended after that time was not there at the press. The comment
does not say that the pull request was merged, and it holds for that head alone: whether it was
merged is what GitHub shows. It is left when a step after it refused or failed,
or the command was ended there. When the head has moved since and the command reads the pull
request, also one that was closed or retargeted, the reason says that the approval was written
for the earlier head, where the command saw the comment written. The answer then has
`recorded: true`, as it has for any merge that did not succeed after that comment. It cannot say so where that read fails. A
[signal](#after-something-goes-wrong) leaves no time to read, so the answer after one does not say
whether the head moved, and a command killed with SIGKILL gives none. A second press on the same
head writes a second comment.

### After something goes wrong

- When a step before the merge fails, such as the gate, a read or `ready`, it reads the pull
  request once more and tells what is there: `merged` is `unknown` when it cannot be read.
- When the comment fails or gets no reply, it reads the comments of the pull request. Where the
  comment is there, it goes on. Where it is not, or the comments cannot be read, no merge is
  sent, and the reason says which of the two it is and why: that the comment was not seen to be
  written, since it may still arrive, or that it is not known whether it was. A comment that did
  not start could not be written.
- After the merge call, and when `ready` or the comment fails or gets no reply, it reads
  GitHub and tells what is there. It sends none of them twice. With the pull request still
  open after the merge call, `merged` is `false` only when what `gh` says shows clearly that
  GitHub refused: the head or base was modified, the pull request is not mergeable or still
  a draft, or the base branch policy prohibits the merge. Any other end, also a success, a
  lost connection, a 5xx or a time limit, is `unknown`: GitHub can still merge it. It is
  `unknown` too when GitHub cannot be read after the merge call.
- The read after the merge call is tried three times, a second apart, each within the time
  limit of a call of `gh`. When none answers, neither the state nor the base was seen: `ok`
  is `false` and `merged` is `unknown`, also when `gh` confirmed the merge. Look at the
  address the reason names, where the approval is already written.
- A program that does not start, such as for want of file descriptors, is told as not
  started, and what it was to do was not done. A merge call that did not start is handled
  as a step before the merge that failed.
- A pull request that is merged already is told as merged, also when its comment is missing.
  So is one that someone else merged while the gate ran, whether the gate then answered,
  failed or hit its time limit. Nothing more is sent, and the reason says when
  `ready` or the comment was sent before, and, when the comment failed, that it did and why. A
  merge that the read after the merge call shows in another base than `dev`, or one made already
  into another base, is told with `ok` false, `merged` true and the name of that branch.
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
  SIGTERM, SIGINT or SIGHUP. A signal leaves no time to read, so `merged` is then `unknown`.
  A process that left that group, such as a connection that `ssh` keeps open for later use, is
  not ended. When the command is killed with SIGKILL it
  ends nothing: a step that runs goes on, so read the pull request before asking again.

`tests/approve.test.ts` runs the command with a stand-in `gh` and a stand-in gate, on a
`PATH` that holds that `gh` and `git` alone. No test calls GitHub.

## Tell what each release brought

`bin/changelog.ts` reads the line `Changelog: <sentence>` of the pull requests into `dev` and puts each under the
release that first held it. When a pull request has that line, and how it is written, is in
[Write a Task](../../docs/operations/work-and-clients.md#write-a-task). It needs `gh` on the `PATH`, signed in to an
account that may read the repository, and sends GitHub nothing but reads (GET):

```sh
node packages/ui/bin/changelog.ts <owner/name>
```

It prints one JSON line. With `ok` true, and exit status 0, it holds:

| Field | Holds |
| --- | --- |
| `next` | What was merged into `dev` after the last release: `lines` and `inside` |
| `releases` | The last five releases, newest first, each with its `number`, `commit`, `time`, `lines` and `inside` |
| `older` | How many releases came before those and are not told |
| `unread` | How many commits of `dev` in what is told have no pull request among those read; they stand under no release |

`lines` has the pull requests with a line, each with its `sentence`, `number`, `url` and the `time` of its merge.
`inside` has those without one, each with its `title`, `number` and `url`. Both are newest first.

- **A release** is a move of `main`, and the first after `main` was made has the number 1. What `main` held when it was
  made stands under none. With no release yet, `next` holds all of `dev`.
- **The line** is the first that begins with `Changelog:`, also after `- ` or in bold, and has a sentence. `none`, in any case and with
  or without a full stop, is no sentence. The marks of bold are left out, and a sentence over 200 characters is cut to 200, the last of them `…`.
- **What it reads** of the pull requests are the 1000 closed ones into `dev` that were changed last, and fewer when it has found all it
  needs. `unread` counts what was not among them, and a commit that was pushed to `dev` without a pull request.
- **A failure** gives `ok` false with a `reason`, and exit status 1. So does a value that is no `owner/name`, an answer
  that is cut, of another form or over 32 MiB, and a commit of `main` that is not on `dev`. Of what `gh` says the reason holds
  the HTTP status alone, or the exit status where there is none (4: `gh` is not signed in), since its words can hold a login or a path.
- **Time.** The whole command ends within 120 seconds, or those of `--limit <seconds>`, given before the repository, at most
  2147483, which a timer of Node can hold; all its reads share that time. At the limit, and on
  SIGTERM, SIGINT or SIGHUP, it ends the `gh` that runs with its process group and gives a reason. Killed with SIGKILL it ends
  nothing.

`tests/changelog.test.ts` runs the command with a stand-in `gh`, alone on its `PATH`, and the dashboard that starts it.
