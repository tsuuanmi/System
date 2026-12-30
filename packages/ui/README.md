---
summary: The dashboard - one page that shows how System is doing, and a command that merges what you approve
covers: [packages/ui/src/text.ts]
---
# ui

It shows how System is doing. When set up for it, it also labels Accounts, signs in those of websites, edits Schedules and shows a release. A command merges a pull request.

## How it works

1. The row `ui` starts the page as a process beside the Host.
2. `tailscale serve` gives it an HTTPS address inside your tailnet. The server asks the Host.
3. A press on a label, login, Schedule or Question changes files of the Host.
4. `bin/approve.ts`, which the page never starts, reads the evidence of a pull request and merges it.

## Contract

- The page submits and merges nothing, and writes only what its settings turn on.
- With a login to allow, only that login is answered, and on Linux a port takes only connections of the page's own user.
- `schedules` and `logins` need an address that goes with the page: `serve`, or a socket.
- The merge command merges nothing but what its request names: no other head, and no new `ask:` line of the gate.
- What was not read is "not known", never "none". A press without an answer is never "Not done".
- A file you can edit is replaced in one step, and not when a change by someone else is seen.
- A login is stored only when its website takes it. A refusal quotes nothing a file or a pasted login holds. What `tailscale serve` prints is logged without the login, the emails and the path of the page.

## Find what you need

| You want to | Read |
| --- | --- |
| Read Home, or hide emails | [What it shows](docs/what-it-shows.md) |
| Read the tasks | [Tasks](docs/tasks.md) |
| Read a release | [Changelog](docs/changelog.md) |
| Know a short name | [Rows and Projects](docs/rows-and-projects.md) |
| Read research | [Research](docs/research.md) |
| Read product limits | [Operations](docs/operations-page.md) |
| Write a report | [The files of learning](docs/files-of-learning.md) |
| Label an Account | [Names](docs/names.md) |
| Sign one in | [Store a login](docs/store-a-login.md) |
| Edit Schedules or Questions | [Change Schedules](docs/change-schedules.md) |
| Merge by a command | [The merge command](docs/merge-command.md) |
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
| `names` | `ui/names.json` | The [names file](docs/names.md), a path from the Host home |
| `schedules` | `false` | `true`: [edit Schedules](docs/change-schedules.md). Needs `serve` |
| `logins` | `false` | `true`: [store a website login](docs/store-a-login.md). Needs `serve` |
| `changelog` | none | `owner/name`: the repository of the [Changelog](docs/changelog.md) |

Without `allow`, `port` and `serve` the row starts nothing. With a config that does not fit a Host does not boot; a running one keeps its page and says why in `host.status`.

## Code

| Path | Holds |
| --- | --- |
| `src/row.ts`, `src/beside.ts` | The row, its process and its address |
| `src/server.ts`, `src/read.ts`, `src/view.ts` | The routes, a read of the Host, the view |
| `src/schedules-press.ts`, `src/questions.ts`, `src/logins.ts` | The writes of Schedules, Questions and logins |
| `src/changelog.ts`, `src/changelog-read.ts` | The Changelog's command, and its run |
| `src/approve.ts`, `bin/approve.ts` | The merge command |
| `src/page.ts`, `src/page/` | The page of the browser |

`tests/` has stand-ins; [`host/tests/ui.test.ts`](../host/tests/ui.test.ts) boots a real Host.

## Connected

It calls [api](../api/README.md), [gate](../gate/README.md) and [website](../website/README.md); [merge](../merge/README.md) shares `src/approve.ts`. Its files: [host](../host/docs/host-home.md). Who may approve: [why](../../docs/architecture/work-and-pull-request.md).
