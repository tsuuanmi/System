---
summary: How to turn the Host's web page on at an address of your tailnet, add buttons to it, move it and take it away
related: ["[[packages/ui/README]]", "[[docs/operations/other-devices]]", "[[docs/operations/install]]"]
---
# Open the dashboard

The Host runs the [dashboard](../../packages/ui/README.md) itself. One setting gives it an HTTPS address inside your tailnet, with [Tailscale Serve](https://tailscale.com/kb/1312/serve). It needs no administrator and opens no port of the machine to its network. **Never use `tailscale funnel`.** Its settings: [the row of the Host](../../packages/ui/README.md#the-row-of-the-host).

## Before you turn it on

- **On Linux** `tailscaled` has to run as the user of the Host, else the page [closes each connection](../../packages/ui/README.md#the-guard-of-a-port) and the address shows nothing. Where it runs as root, run the page by hand [over a socket](../../packages/ui/README.md#over-a-socket) instead.
- **On a shared machine** use the page on Linux only, and first see that:
  - the folder of the socket of `tailscaled` is yours alone (`chmod 700 <folder>`). The socket is open to everyone, and through it any account reaches your tailnet as this machine. A folder that was deleted comes back with mode 0755, so look again after that;
  - `tailscaled` offers no SOCKS5 or HTTP proxy, and your tailnet's access rules let only your devices connect ([who can still reach the page](../../packages/ui/README.md#what-can-still-reach-it)).
- **No old entry points at the page.** Run `tailscale serve status`, with the `--socket` you use if any, and turn off each that does, such as one to `http://127.0.0.1:8787` made with `--bg`: `tailscale serve --https=<its port> off`.

## Turn it on

Add to `~/.system/cordis.patch.yml`, in place of a `[]` that stands there:

```yaml
- id: ui
  config:
    allow: you@example.com
    serve:
      https: 8443
```

Where `tailscale` is not on the Host's `PATH`, or its `tailscaled` has a socket of its own, name the program and its options, each as one text, under `serve`:

```yaml
      command: [/home/me/.local/bin/tailscale, --socket=/home/me/run/tailscaled.sock]
```

A serving Host applies it without a restart. **It worked** when the Host's log says `ui: the page runs at …`, then `ui: the address is served on port 8443 …` with what `tailscale serve` printed, which holds the address. Open that from a device signed in with that login.

**When it does not open**, read the end of that line: a command that waits and serves nothing yet is logged so too. `ui: … is not served` or `… does not run` gives the reason. When something else holds the port, also an earlier `--bg`, free it: `tailscale serve --https=8443 off`, with your `--socket` if any.

## Turn on more

Each stands beside `allow` in the same `config`:

```yaml
    changelog: owner/name
    schedules: true
    approve:
      repository: owner/name
      checkout: /home/me/name
```

| Setting | What the page then does | What it needs |
| --- | --- | --- |
| `changelog` | Shows [what comes next and what each release brought](../../packages/ui/README.md#changelog) | `gh` on the Host's `PATH`, signed in under the Host's `HOME` to an account that may read the repository |
| `schedules` | [Changes, pauses and deletes Schedules](../../packages/ui/README.md#change-the-schedules-on-the-page), and [asks and rests their Questions](../../packages/ui/README.md#ask-and-rest-questions-on-the-page), whose text goes to outside websites | `serve` |
| `approve` | [Merges a pull request](../../packages/ui/README.md#approve-a-merge-on-the-page) you approve, with no SSH key | Linux, `serve`, a checkout of the repository by its full path, and `git` and `gh` as above, to an account that may merge and comment |

**Before `schedules` or `approve`**, read [who else can then press](../../packages/ui/README.md#what-can-still-reach-it), and turn off each proxy of your own at the address or to the page's port. If one ever served the page at this address and port, give `serve.https` a port that no proxy of yours ever served.

Labels and emails of Accounts go in `~/.system/ui/names.json` ([format](../../packages/ui/README.md#names-of-accounts)).

## Move it

Change `serve.https` and save: the running Host ends the old address and serves the new one, as the log says. Open the new address on each device and add it to the home screen again. Labels stay, being in the Host home. A change of the row, and a restart or an update of the Host, [cuts a merge off](../../packages/ui/README.md#what-the-dialog-does): look at the pull request on GitHub afterwards.

## Take it away

Remove the row's lines from `cordis.patch.yml`; a serving Host then ends the page and its address. **When they were the only ones, delete the file or leave `[]` in it**: an empty file is refused, so the page stays, and the next start of the Host fails.

The address is gone when `pgrep -u "$(id -u)" -f 'serve --https=8443'` prints nothing, `tailscale serve status --json` lists nothing for the port and the address no longer opens. `ui/` in the Host home stays, with the labels and the Schedules that were paused or deleted on the page.

## With a proxy of your own

Without `serve`, give the row `port` and `allow` and run the proxy yourself, such as `tailscale serve --bg --https=8443 http://127.0.0.1:8787`. The row then takes neither `approve` nor `schedules`. The proxy must send a `Host` of `localhost`, `127.0.0.1` or a name ending in `.ts.net`.

**Its config stays when the page is gone.** Run `tailscale serve --https=8443 off`, with your `--socket` if any, before you turn the page off, stop the Host or change the port. While nothing listens on the port, also during a restart or an update of the Host, another user of the machine can. They are then handed your requests with your login, and show their page at your address.
