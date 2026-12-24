# ui

A read-only dashboard: one page, for a computer or a phone, that shows how System is
doing. It shows what waits for the operator, the running Works and their Workers, the
work list of each Project, the research Schedules, the Accounts with their quota, and
failures. It only reads: neither the page nor its server can change anything in System.

## Run it

It runs from a checkout or an [install](../../docs/operations/setup.md#install-the-host)
whose dependencies are installed, on Node 24.

```sh
node packages/ui/bin/ui.ts [--port <n>] [--allow <login>] [-- <command> ...]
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

## What it shows

- Home shows the quota first. An Account with a weekly reading (`seven_day`, not reset,
  state not `blind`) is a row with the percent left, a bar, when the week resets and what is
  left of 5 hours. One that System does not use now is in the warning colour and gives its
  state and until when. The other Accounts of a group share one row that counts them: ready,
  out, resting, to sign in.
- An `over` Account with no window used up is stopped by System's ceiling and reads "Kept in
  reserve". Every window is given as the percent left.
- A sign-in that `status` lists is shown also when `worker.list` failed.
- A running Work whose Attempt runs shows its step and Workers. What `status` says it
  waits for is shown only while none of its Attempts runs.
- In the reason of a task, `owner/name#41` is a link when `status` lists that pull request
  of that repository as open. `#41` alone is one only when `status` lists exactly one
  repository and left none out. `item#41` and a number cut off with "…" name none.
- An asked text is one row for each item of its list (the lines that start with `- `,
  with the lines that belong to them), with what stands before the first item smaller and
  dim. A text without a list is one row. A cut text says how much is missing.
- A text that is empty, or says only `Nothing.` or `None.`, with or without `- `, counts as
  nothing asked.
- What `status` left out is counted: the notes of Projects on Home, where the page then does
  not say that nothing waits, open pull requests on Health and task lists on Tasks.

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
  reasons of failures.
- The lists are cut as `status` cuts them, so the page says how many tasks, running
  Works, open pull requests, task lists and notes of Projects it does not show. Where
  `status` gives a lower bound, it says "at least".
- Of more than 20 running Works, those beyond the 20 show the step and Worker that `status`
  says they wait for, and no other Worker of the same step.
- A reading says nothing about why an Account is `over`: one refused for quota whose last
  reading has no window used up also reads "Kept in reserve".
- A Schedule whose last Work is not among the newest 200 shows its
  name alone.
- There is no sign-in of its own, and no action: nothing is approved, submitted or changed.

## Tests

`tests/view.test.ts` holds the rules of the view on made-up answers that fit the schemas of
`@system/api`. `tests/page.test.ts` runs the script of the page against a stand-in DOM. `tests/server.test.ts` runs the command and the server against a stand-in
Host on a real socket in a temporary `SYSTEM_HOME`, over the socket and over
`system mcp --read-only`, and shows that the process of a command is gone after its read.
No test uses a browser.
