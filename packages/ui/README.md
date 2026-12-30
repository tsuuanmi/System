---
<<<<<<< HEAD
summary: The dashboard - one page that shows how System is doing
covers: [packages/ui/src/text.ts]
=======
summary: The dashboard - one page that shows how System is doing, and a command that merges what you approve
covers: [packages/ui/src/text.ts, packages/ui/src/learning.ts, packages/ui/src/names.ts, packages/ui/src/operations.ts, packages/ui/src/page/script/answer.js, packages/ui/src/page/script/looks.js, packages/ui/src/page/script/operations.js, packages/ui/src/page/script/report.js, packages/ui/src/page/script/research.js, packages/ui/src/page/script/schedules.js, packages/ui/src/page/script/steps.js, packages/ui/src/page/script/task-dialog.js, packages/ui/src/page/script/task-rows.js, packages/ui/src/page/script/tasks.js, packages/ui/src/page/script/works.js, packages/ui/src/page/style/answer.css, packages/ui/src/page/style/operations.css, packages/ui/src/page/style/report.css, packages/ui/src/page/style/research.css]
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8
---
# ui

It shows how System is doing. When set up for it, it also labels Accounts and signs in those of websites.

## How it works

1. The row `ui` starts the page as a process beside the Host.
2. `tailscale serve` gives it an HTTPS address inside your tailnet. The server asks the Host.
3. A press on a label or a login changes files of the Host.

## Contract

- The page submits and merges nothing, and writes only what its settings turn on.
- With a login to allow, only that login is answered, and on Linux a port takes only connections of the page's own user.
- `schedules` and `logins` need an address that goes with the page: `serve`, or a socket.
- What was not read is "not known", never "none". A press without an answer is never "Not done".
- A file you can edit is replaced in one step, and not when a change by someone else is seen.
- A login is stored only when its website takes it. A refusal quotes nothing a file or a pasted login holds. What `tailscale serve` prints is logged without the login, the emails and the path of the page.

## Find what you need

| You want to | Read |
| --- | --- |
| Write a question, or hide emails | [What it shows](docs/what-it-shows.md) |
<<<<<<< HEAD
| Know what a cost means | [Tasks](docs/tasks.md) |
| Mend a refused Question | [Research](docs/research.md) |
| Write the file of a product | [Operations](docs/operations-page.md) |
| Write a report | [The files of learning](docs/files-of-learning.md) |
| Label an Account | [Names](docs/names.md) |
=======
| Run the Changelog's command | [Changelog](docs/changelog.md) |
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8
| Sign one in | [Store a login](docs/store-a-login.md) |
| Read the row's log | [The row](docs/settings.md) |
| See who can press | [Who can reach it](docs/who-can-reach-it.md) |
| Start it by hand | [Run it by hand](docs/run-by-hand.md) |
| Change its looks | [Change the page](docs/change-the-page.md) |

## Settings

Of the row `ui`. A page needs `allow`, and `port` or `serve`. First read [Open the dashboard](../../docs/operations/open-the-dashboard.md).

| Setting | Default | Meaning |
| --- | --- | --- |
| `allow` | none | The one Tailscale login that is answered |
| `serve` | none | Gives the page [its address](docs/settings.md#the-address) |
| `serve.https` | none | The port of the address, needed with `serve` |
| `serve.command` | `[tailscale]` | `tailscale` and its options, as a list |
| `port` | a free one with `serve` | The port of 127.0.0.1. Needed without `serve` |
<<<<<<< HEAD
| `names` | `ui/names.json` | The [names file](docs/names.md), a path from the Host home |
| `schedules` | `false` | `true`: shows [Schedules, Questions and reports](docs/research.md). Needs `serve` |
=======
| `names` | `ui/names.json` | The [names file](src/names.ts), a path from the Host home |
| `schedules` | `false` | `true`: [edit Schedules](docs/change-schedules.md). Needs `serve` |
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8
| `logins` | `false` | `true`: [store a website login](docs/store-a-login.md). Needs `serve` |

Without `allow`, `port` and `serve` the row starts nothing. With a config that does not fit a Host does not boot; a running one keeps its page and says why in `host.status`.
<<<<<<< HEAD

## Code

| Path | Holds |
| --- | --- |
| `src/row.ts`, `src/beside.ts` | The row, its process and its address |
| `src/server.ts`, `src/read.ts`, `src/view.ts` | The routes, a read of the Host, the view |
| `src/schedules.ts`, `src/questions.ts` | The reads of Schedules and Questions |
| `src/logins.ts` | The write of a login |
| `src/page.ts`, `src/page/` | The page of the browser |

`tests/` has stand-ins; [`host/tests/ui.test.ts`](../host/tests/ui.test.ts) boots a real Host.

## Connected

It calls [api](../api/README.md) and [website](../website/README.md). Its files: [host](../host/docs/host-home.md). Who merges: [why](../../docs/architecture/work-and-pull-request.md).
=======
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8
