---
summary: The dashboard - one page that shows how System is doing
covers: [packages/ui/src/text.ts, packages/ui/src/names.ts, packages/ui/src/operations.ts, packages/ui/src/questions.ts, packages/ui/src/schedules.ts, packages/ui/src/page/script/answer.js, packages/ui/src/page/script/directions.js, packages/ui/src/page/script/operations.js, packages/ui/src/page/script/outline.js, packages/ui/src/page/script/press.js, packages/ui/src/page/script/report.js, packages/ui/src/page/script/research.js, packages/ui/src/page/script/schedules.js, packages/ui/src/page/script/steps.js, packages/ui/src/page/script/task-dialog.js, packages/ui/src/page/script/task-rows.js, packages/ui/src/page/script/tasks.js, packages/ui/src/page/script/works.js, packages/ui/src/page/style/answer.css, packages/ui/src/page/style/operations.css, packages/ui/src/page/style/report.css, packages/ui/src/page/style/research.css]
---
# ui

It shows how System is doing. When set up for it, it also signs in the Accounts of websites and takes your answers on Research.

## How it works

1. The row `ui` starts the page as a process beside the Host.
2. `tailscale serve` gives it an HTTPS address inside your tailnet. The server asks the Host.
3. A press that stores a login changes files of the Host. A press on Research leaves a file, which the Host takes where the Project is given to it, else a program outside it.

## Contract

- The page submits and merges nothing, and writes only what its settings turn on.
- With a login to allow, only that login is answered, and on Linux a port takes only connections of the page's own user.
- `schedules`, `logins` and `feedback` need an address that goes with the page: `serve`, or a socket. `feedback` needs `schedules` too.
- With `feedback` the page writes in `projects/<project>/research/inbox/` of the Host home alone: [one new file for each press](docs/answer-research.md#the-file-of-a-press), which it never changes afterwards.
- What was not read is "not known", never "none". A press without an answer is never "Not done".
- A file you can edit is replaced in one step, and not when a change by someone else is seen.
- A login is stored only when its website takes it. A refusal quotes nothing a file or a pasted login holds. The log leaves out the login of `allow` too, but for [the end of a page](../beside/docs/address-and-log.md#the-log).

## Find what you need

| You want to | Read |
| --- | --- |
| Write a question | [What it shows](docs/what-it-shows.md) |
| Mend a refused Question | [`question.change`](../api/docs/schedules.md#change-a-question) |
| Sign one in | [Store a login](docs/store-a-login.md) |
| Know what the row starts | [The row](docs/settings.md) |
| Read the row's log | [The log](../beside/docs/address-and-log.md#the-log) |
| Answer Research on the page | [Answer Research](docs/answer-research.md) |
| See who can press | [Who can reach it](docs/who-can-reach-it.md) |
| Start it by hand | [Run it by hand](docs/run-by-hand.md) |
| Change its looks | [Change the page](docs/change-the-page.md) |

## Settings

Of the row `ui`. A page needs `allow`, and `port` or `serve`. First read [Open the dashboard](../../docs/operations/open-the-dashboard.md).

| Setting | Default | Meaning |
| --- | --- | --- |
| `allow` | none | The one Tailscale login that is answered |
| `serve` | none | Gives the page [its address](../beside/docs/address-and-log.md#the-address) |
| `serve.https` | none | The port of the address, needed with `serve` |
| `serve.command` | `[tailscale]` | `tailscale` and its options, as a list |
| `port` | a free one with `serve` | The port of 127.0.0.1. Needed without `serve` |
| `names` | `ui/names.json` | The [names file](src/names.ts), a path from the Host home |
| `schedules` | `false` | `true`: shows Schedules, Questions, reports and the [directions of research](docs/what-it-shows.md#research). Needs `serve` |
| `logins` | `false` | `true`: [store a website login](docs/store-a-login.md). Needs `serve` |
| `feedback` | `false` | `true`: [answer Research on the page](docs/answer-research.md). Needs `serve` and `schedules` |

Without `allow`, `port` and `serve` the row starts nothing. With a config that does not fit a Host does not boot; a running one keeps its page and says why in `host.status`.
