---
summary: The dashboard - one page that shows how System is doing, and that can label Accounts, edit Schedules and merge what you approve
covers: [packages/ui/src/text.ts]
related: ["[[packages/gate/README]]", "[[packages/schedule/README]]", "[[packages/mcp/README]]", "[[docs/operations/setup]]"]
---
# ui

The dashboard: one page, for a computer or a phone, that shows how System is doing. It submits nothing to System. When set up for it, it also writes the label of an Account, edits Schedules and their Questions, tells what each release brought, and merges a pull request you approve.

## How it works

1. The row `ui` starts the page as a process beside the Host, once the Host serves. `bin/ui.ts` starts it by hand.
2. `tailscale serve` gives it an HTTPS address inside your tailnet. The server answers one login.
3. The server asks the Host over its socket, or through a command that speaks MCP. It keeps the last good view in memory and gives it at once.
4. The browser gets the page as one answer, and asks again while it is seen.
5. A press on a label, a Schedule or a Question is a `POST`. The server changes files of the Host home.
6. "Approve and merge" starts `bin/approve.ts`. It reads all evidence again and merges only the head that was shown.

## Contract

- The page asks System for no change. It writes and merges only what its settings turn on.
- Only the allowed login is answered. On Linux a port takes only connections of the page's own user. A write also needs the origin and the token of the page.
- `approve` and `schedules` work only where the address goes when the page goes: with `serve`, or over a socket.
- Nothing is merged that you were not shown: not another head, and not with a new `ask:` line of the gate.
- What was not read is "not known", never "none". A press without an answer is never "Not done".
- A file you can edit is replaced in one step, and not when a change by someone else is seen. A refusal quotes nothing a file holds.
- What `tailscale serve` prints is logged without the login, the emails and the path of the page.

## Find what you need

| You want to | Read |
| --- | --- |
| Know what a page shows and what its words mean, or hide emails | [What it shows](docs/what-it-shows.md) |
| Read answers and insights, or write the files of `learning` | [Research](docs/research.md) |
| See or ask what each release brought | [Changelog](docs/changelog.md) |
| Give an Account a label, an email or its limit resets | [Names of Accounts](docs/names.md) |
| Pause, change or delete a Schedule, ask or rest a Question | [Change Schedules](docs/change-schedules.md) |
| Approve a merge, and know what became of it | [Approve a merge](docs/approve-a-merge.md) |
| Run the command that merges, or read its answer | [The merge command](docs/merge-command.md) |
| Know what the row starts, gives and logs | [The row](docs/settings.md) |
| Know who can read the page and press on it | [Who can reach it](docs/who-can-reach-it.md) |
| Start the page without the row, over a socket or on another device | [Run it by hand](docs/run-by-hand.md) |
| Know what the server answers, asks and keeps | [The server](docs/server.md) |
| Change how the page looks or works | [Change the page](docs/change-the-page.md) |

## Settings

The row `ui`, in `~/.system/cordis.patch.yml`:

```yaml
- id: ui
  config:
    allow: you@example.com
    serve:
      https: 8443
```

First read [Open the dashboard](../../docs/operations/open-the-dashboard.md): the steps, a shared machine, and how to move the page or take it away. On Linux `tailscaled` has to run as the user of the Host, else each connection is closed. The Host's log then says the address.

| Setting | Default | Meaning |
| --- | --- | --- |
| `allow` | none | The one Tailscale login that is answered. Every page needs it |
| `serve` | none | Gives the page its address with [`tailscale serve`](docs/settings.md#the-address) |
| `serve.https` | none | The port of the address. `serve` needs it |
| `serve.command` | `[tailscale]` | `tailscale` and its options, as a list |
| `port` | a free one with `serve` | The port of 127.0.0.1. Without `serve` it is needed. One that only root can take is refused |
| `names` | `ui/names.json` | The [names file](docs/names.md), a path from the Host home. One that begins with `~` is refused |
| `schedules` | `false` | `true` lets the page [edit the Schedules and their Questions](docs/change-schedules.md). Needs `serve` |
| `approve` | none | `repository` (`owner/name`) and `checkout` (a full path): the [button that merges](docs/approve-a-merge.md). Needs `serve` and Linux |
| `changelog` | none | `owner/name`: the repository whose [releases](docs/changelog.md) the page tells |

Without `allow`, `port` and `serve` the row starts nothing. A config that does not fit is refused, with no value repeated: a Host does not boot with it, and a running Host keeps the page it has and says why in `host.status`.

## Code

| Path | Holds |
| --- | --- |
| `src/row.ts`, `src/beside.ts`, `bin/guard.ts` | The row, its process and its address |
| `bin/ui.ts`, `src/listen.ts`, `src/peer.ts` | The options, the socket, the guard of a port |
| `src/server.ts`, `src/read.ts` | The routes, the last good view, one read of the Host |
| `src/view.ts` | What the page shows, made from the answers of the Host |
| `src/schedules-press.ts`, `src/questions.ts` | The writes of Schedules and Questions |
| `src/approve-button.ts` | The server's side of an approval |
| `src/approve.ts`, `bin/approve.ts` | The command that merges |
| `src/page.ts`, `src/page/` | The page of the browser |

Test it: `node --test packages/ui/tests/<name>.test.ts`, named by what it holds. No test calls GitHub or opens a browser: `gh`, the gate and the DOM are stand-ins. [`host/tests/ui.test.ts`](../host/tests/ui.test.ts) boots a real Host with the row.

## Connected

It calls the operations of [api](../api/README.md), and `bin/approve.ts` runs the [gate](../gate/README.md); [merge](../merge/README.md) shares `src/approve.ts`. Its files: [host](../host/docs/host-home.md). Who may approve, and why: [ADR-0010](../../docs/decisions/ADR-0010-task-and-pull-request.md). What it is built on: [packages](../../docs/architecture/built-on.md).
