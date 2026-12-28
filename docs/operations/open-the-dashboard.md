---
summary: How to turn the Host's web page on for your devices, add buttons to it and take it away
---
# Open the dashboard

The Host serves the [dashboard](../../packages/ui/README.md) at an HTTPS address inside your tailnet, with [Tailscale Serve](https://tailscale.com/kb/1312/serve). **Never use `tailscale funnel`**, which serves the whole internet. Where your `tailscaled` has a socket of its own, add `--socket` to each command below.

## Before you turn it on

- **On Linux** `tailscaled` has to run as the user of the Host. Where it runs as root, run the page [over a socket](../../packages/ui/docs/run-by-hand.md#over-a-socket).
- **On a shared machine** use the page on Linux only, and first see that:
  - the folder of the socket of `tailscaled` is yours alone (`chmod 700 <folder>`, again when it was made anew), or any user reaches your tailnet as this machine;
  - `tailscaled` offers no SOCKS5 or HTTP proxy, and your tailnet lets only your devices connect ([who can reach the page](../../packages/ui/docs/who-can-reach-it.md)).
- **No old entry points at the page.** Look with `tailscale serve status`, and turn off each that does: `tailscale serve --https=<its port> off`.

## Turn it on

Add to `cordis.patch.yml`, in place of a `[]` that stands there. The Host applies it without a restart:

```yaml
- id: ui
  config:
    allow: you@example.com
    serve:
      https: 8443
```

For a `tailscale` that is not on the Host's `PATH`, or a socket, add under `serve`: `command: [/home/me/.local/bin/tailscale, --socket=/home/me/run/tailscaled.sock]`.

The Host's log then has the address, or the reason. It worked when the address opens, for that login only: a command that serves nothing yet is logged too.

## Turn on more

Each stands beside `allow` and is off by default ([all settings](../../packages/ui/README.md#settings)):

| Setting | What the page then does | What it needs |
| --- | --- | --- |
| `changelog: owner/name` | Shows [each release](../../packages/ui/docs/what-it-shows.md#changelog) | `gh` on the Host's `PATH`, signed in under its `HOME` |
| `schedules: true` | [Changes and deletes Schedules](../../packages/ui/docs/change-schedules.md), and asks Questions, whose text goes to outside websites | `serve` |
| `approve: { repository: owner/name, checkout: /home/me/name }` | [Merges a pull request](../../packages/ui/docs/approve-a-merge.md) you approve | Linux, `serve`, `git`, and `gh` as above, with leave to merge |

**Before `schedules` or `approve`**, read [who else can then press](../../packages/ui/docs/who-can-reach-it.md), and turn off each proxy of your own at the address or to the page's port. If one ever served the page there, give `serve.https` a port that no proxy of yours ever served.

## Move it

Change `serve.https`. A change of the row, and a restart of the Host, [cuts a merge off](../../packages/ui/docs/approve-a-merge.md#how-long-an-approval-holds): look at the pull request afterwards.

## Take it away

Remove the row's lines. **When they were the only ones, leave `[]` in the file**: with an empty one the page stays, and the next start of the Host fails. It is gone when `tailscale serve status --json` lists nothing for the port and the address no longer opens.

## With a proxy of your own

Without `serve`, give the row `port` and `allow` and run the proxy yourself, such as `tailscale serve --bg --https=8443 http://127.0.0.1:<port>`. `approve` and `schedules` are then refused.

**The proxy stays when the page is gone.** Turn it off before you turn the page off, stop the Host or change the port. While nothing listens there, also during a restart, another user of the machine can: they are handed your requests with your login, and show their page at your address.
