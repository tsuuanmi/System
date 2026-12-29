---
summary: The dashboard - one page that shows how System is doing, and can merge what you approve
covers: [packages/ui/src/text.ts]
---
# ui

The dashboard: one page that shows how System is doing. When set up for it, it also labels Accounts, edits Schedules, tells what a release brought, and merges a pull request you approve.

## How it works

1. The row `ui` starts the page as a process beside the Host.
2. `tailscale serve` gives it an HTTPS address inside your tailnet. The server asks the Host.
3. A press on a label, a Schedule or a Question changes files of the Host.
4. "Approve and merge" starts `bin/approve.ts`, which reads all evidence again and merges only the head that was shown.

## Contract

- The page submits nothing, and writes and merges only what its settings turn on.
- With a login to allow, only that login is answered, and on Linux a port takes only connections of the page's own user.
- `approve` and `schedules` work only where the address goes when the page goes: with `serve`, or over a socket.
- Nothing is merged that you were not shown: not another head, and not with a new `ask:` line of the gate.
- What was not read is "not known", never "none". A press without an answer is never "Not done".
- A file you can edit is replaced in one step, and not when a change by someone else is seen.
- A refusal quotes nothing a file holds. What `tailscale serve` prints is logged without the login, the emails and the path of the page.

## Find what you need

| You want to | Read |
| --- | --- |
| Read a page, or hide emails | [What it shows](docs/what-it-shows.md) |
| Read what a release changed | [Changelog](docs/changelog.md) |
| Know a short name, show one Project | [Rows and Projects](docs/rows-and-projects.md) |
| Read answers of research | [Research](docs/research.md) |
| See whether a product keeps its limits | [Operations](docs/operations-page.md) |
| Label an Account | [Names](docs/names.md) |
| Edit a Schedule, ask a Question | [Change Schedules](docs/change-schedules.md) |
| Approve a pull request | [Approve a merge](docs/approve-a-merge.md) |
| Merge by a command | [The merge command](docs/merge-command.md) |
| Read the row's log | [The row](docs/settings.md) |
| Know who can press | [Who can reach it](docs/who-can-reach-it.md) |
| Start it without the row | [Run it by hand](docs/run-by-hand.md) |
| Change its looks | [Change the page](docs/change-the-page.md) |

## Settings

Of the row `ui`. First read [Open the dashboard](../../docs/operations/setup.md#open-the-dashboard): the steps, and what a shared machine needs.

| Setting | Default | Meaning |
| --- | --- | --- |
| `allow` | none | The one Tailscale login that is answered |
| `serve` | none | Gives the page [its address](docs/settings.md#the-address) |
| `serve.https` | none | The port of the address, needed with `serve` |
| `serve.command` | `[tailscale]` | `tailscale` and its options, as a list |
| `port` | a free one with `serve` | The port of 127.0.0.1. Needed without `serve` |
| `names` | `ui/names.json` | The [names file](docs/names.md), a path from the Host home |
| `schedules` | `false` | `true` lets the page [edit Schedules](docs/change-schedules.md). Needs `serve` |
| `approve` | none | `repository` (`owner/name`) and `checkout` (a full path): the [button that merges](docs/approve-a-merge.md). Needs `serve` and Linux |
| `changelog` | none | `owner/name`: the repository of the [Changelog](docs/changelog.md) |

Without `allow`, `port` and `serve` the row starts nothing. With a config that does not fit a Host does not boot; a running one keeps its page and says why in `host.status`.

## Code

| Path | Holds |
| --- | --- |
| `src/row.ts`, `src/beside.ts` | The row, its process and its address |
| `src/server.ts`, `src/read.ts`, `src/view.ts` | The routes, a read of the Host, the view |
| `src/schedules-press.ts`, `src/questions.ts` | The writes of Schedules and Questions |
| `src/approve-button.ts`, `src/approve.ts` | An approval, and the merge |
| `src/page.ts`, `src/page/` | The page of the browser |

`tests/` has stand-ins for `gh`, the gate and the DOM; [`host/tests/ui.test.ts`](../host/tests/ui.test.ts) boots a real Host.

## Connected

It calls [api](../api/README.md) and the [gate](../gate/README.md); [merge](../merge/README.md) shares `src/approve.ts`. Its files: [host](../host/README.md#the-host-home). Who may approve: [why](../../docs/decisions/ADR-0010-task-and-pull-request.md).

## Where a link leads

Links from other documents to a part of this README end here:

- <a id="home"></a>[Home](docs/what-it-shows.md#home)
- <a id="tasks"></a>[Tasks](docs/what-it-shows.md#tasks)
- <a id="what-it-shows"></a>[What it shows](docs/what-it-shows.md)
- <a id="changelog"></a><a id="tell-what-each-release-brought"></a>[Changelog](docs/changelog.md)
- <a id="the-files-of-learning"></a>[Research, its files of learning](docs/research.md#the-files-of-learning)
- <a id="names-of-accounts"></a><a id="save-a-label-on-the-page"></a>[Names of Accounts, and labels](docs/names.md)
- <a id="change-the-schedules-on-the-page"></a><a id="ask-and-rest-questions-on-the-page"></a>[Change the Schedules, ask and rest Questions](docs/change-schedules.md)
- <a id="approve-a-merge-on-the-page"></a><a id="what-the-dialog-does"></a>[Approve a merge](docs/approve-a-merge.md)
- <a id="merge-what-the-operator-approved"></a>[The merge command](docs/merge-command.md)
- <a id="what-a-merge-needs"></a>[What a merge needs](docs/merge-command.md#what-a-merge-needs)
- <a id="the-row-of-the-host"></a><a id="the-address-of-the-row"></a><a id="the-path-of-the-row"></a>[The row, its address and its path](docs/settings.md)
- <a id="what-can-still-reach-it"></a><a id="the-guard-of-a-port"></a>[Who can reach it, and the guard of a port](docs/who-can-reach-it.md)
- <a id="over-a-socket"></a>[Over a socket](docs/run-by-hand.md#over-a-socket)
- <a id="approve-from-another-device"></a>[Approve from another device](docs/run-by-hand.md#approve-from-another-device)
