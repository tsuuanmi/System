---
summary: What the server of the dashboard answers and refuses, what one read asks of the Host, and when it reads again
covers: [packages/ui/src/server.ts, packages/ui/src/read.ts, packages/ui/src/page/script/read.js]
related: ["[[packages/ui/docs/who-can-reach-it]]", "[[packages/api/README]]"]
---
# The server

Part of [ui](../README.md).

## What it answers

- **With a login to allow,** a request whose `Tailscale-User-Login` is missing or another gets 403 on every path. On a port `Host` must also be `localhost`, `127.0.0.1` or end in `.ts.net`, so that a website whose name resolves to this machine reads nothing.
- **Without one,** a request that carries that header, or names a host other than `localhost` or `127.0.0.1`, gets 403. Any process of any user of the machine can then read the page.
- **With `serve`** a request without [the page's path](settings.md#the-path) gets 403 too.
- **Every answer** forbids the browser all but the page's own script, style, images and origin, and is not stored.
- **An exception** is answered with 500, and the page goes on. It writes one line, `ui: <name of the error> in <route>`, and nothing else of the error or the request.

**A write** is a `POST` of JSON: a label, a Schedule, a Question, and a read, an approval or a take-back of a pull request. It needs all of:

- a login to allow, over the socket or the guarded port of Linux; elsewhere there is no button and every write is refused;
- an `Origin` of `https://` and the `X-Forwarded-Host` of the request, which `tailscale serve` sets itself over anything a client sent;
- the token that this start of the page made and gives only in `/view.json`.

## What one read asks

`status`, `host.status`, `worker.list`, `research.list`, `work.list` (200 Works a page, back to the start of the period of `status`, at most 30 pages), every page of `todo.list` for each Project with a list, and `work.show` of at most 20 running Works and of those they repair. It never asks `account.list`, which shows emails. With `schedules` each answer of `/view.json` also reads the settings file, the Question files and state file of each Schedule, and the files of `learning`.

A dialog reads apart: a task by `/item.json`, a failed or running Work or a published change by `/failed.json`, and an answer of research by `/answer.json`. These are read only where the last good view lists them, else the answer is 404. While there is no good view it is 200, with why in `failed`. `/questions.json` gives the Questions of a Schedule that the settings file has at that moment.

- **Time.** A read ends within 60 seconds. The task lists and the further pages of `work.list` have a third of it.
- **A failure.** When `status` cannot be read, System was not read. Another operation that fails or is late leaves its part empty and is named on System. One that the Host does not have is no failure.
- **A command** that does not end when its input is closed is killed, and the read ends only when it is gone.

## When it reads

The server gives the last good view at once; only without one does a request wait. It reads again when it is asked and the view is 4.5 minutes old, when a page is opened, or seen again after more than 15 seconds or with a view of 5 minutes, on the round arrow, after a write of a Schedule or a Question, and by itself when a merge ends. No read begins within 15 seconds of the one before, but after such a write or a merge; nor within a minute of one that failed, but on the arrow or after those.

A page that is seen asks every 5 minutes, and every few seconds while something goes on. A request for the view, an answer or Works ends after 90 seconds, any other after 30, and the page says that the dashboard did not answer. An approval never rests on the view: it rests on [the command's own read](merge-command.md#what-a-merge-needs).

What the server knows of reads, and of merges that ended, is lost when it stops.
