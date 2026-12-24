# ui

A read-only dashboard: one page, for a computer or a phone, that shows how System is
doing. It shows what waits for the operator, the running Works and their Workers, the
work list of each Project, the research Schedules, the Accounts with how much of each
limit is used, and failures. It only reads: neither the page nor its server can change
anything in System.

## Run it

It runs from a checkout or an [install](../../docs/operations/setup.md#install-the-host)
whose dependencies are installed, on Node 24.

```sh
node packages/ui/bin/ui.ts [--port <n>] [--allow <login>] [--names <file>] [-- <command> ...]
```

It prints its address, `ui: http://127.0.0.1:<port>/`, and listens on `127.0.0.1` alone.
The port is 8787 unless `--port` says otherwise; `--port 0` takes a free one. It runs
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

## Names of Accounts

`--names <file>` gives the page a label and an email for an Account, and the free limit
resets the operator knows of. The file is JSON, by Account ref:

```json
{"claude-code/3": {"label": "Night work", "email": "someone@example.com", "resets": [{"name": "Full reset", "until": "2026-12-25T07:59:00Z"}]}}
```

| Field | What it holds |
| --- | --- |
| `label` | Text of at most 40 characters that the page shows in place of the ref of an Account. |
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
without a restart. The dashboard never writes it. When it is missing, cannot be opened,
is not a file, is over 1 MiB, is not JSON or has a wrong field or one that is not listed
above, the whole file is left out: the page shows refs, and Accounts says in one line why,
without repeating anything the file holds. An entry is named by its number in the file.

The file is for the operator alone: give it mode 0600 and keep it outside any repository.
Anyone who can reach the page can read the emails in it, and that includes any process on
the machine the dashboard runs on. Do not use `--names` on a shared machine.

## What it shows

- Accounts has a heading for each place where Accounts sign in, which opens and closes its
  group; the websites stand under the heading "Website". Each Account is a box headed by its
  label, or its ref, with the ref (under a label) and the email below, then how many Works
  run on it, its state in the warning colour when it is neither `headroom` nor `blind`,
  "Usage limits" and "Limit resets". The button "Manage" opens the Account's dialog, which
  only shows. When `worker.list` failed, Accounts says that the Accounts are not known.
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
- The Due filter narrows the tasks of a page only when one of them has its value.
- Health lists the failed and unpublished Works among the newest ended ones that `status`
  gives, none of them of a Schedule, and says how many more the period has.
- What could not be read is said to be not known, not to be none: the schedules when
  `host.status` failed, the open pull requests of a repository, and the task lists.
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
  it reads the page, and with `--allow` it can write the login header itself. Use it on a
  machine whose users and processes may read what it shows.
- With `--allow` the name of the host is not checked. A website open in a browser on the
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
- There is no sign-in of its own, and no action: nothing is approved, submitted or changed.

## Tests

`tests/view.test.ts` holds the rules of the view on made-up answers that fit the schemas of
`@system/api`. `tests/names.test.ts` holds what is taken from the names file and what is
refused. `tests/page.test.ts` runs the script of the page against a stand-in DOM.
`tests/server.test.ts` runs the command and the server against a stand-in
Host on a real socket in a temporary `SYSTEM_HOME`, over the socket and over
`system mcp --read-only`, and shows that the process of a command is gone after its read.
No test uses a browser.
