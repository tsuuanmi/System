---
summary: Who can read the dashboard and press on it, what the server answers, and when it reads the Host
covers: [packages/ui/src/peer.ts, packages/ui/src/server.ts, packages/ui/src/read.ts, packages/ui/src/page/script/read.js]
---
# Who can reach it

Part of [ui](../README.md). Read this before you turn on `schedules` or `approve`. These can read the page and press on it:

- **Every process of the page's user.** On the port of the row it first needs [the path](settings.md#the-path). These include the Workers of the Host while their sandbox is off, and its Checks, also a sandboxed one without [`network: false`](../../verification/README.md). **Code under review can then approve [what the button merges](merge-command.md#what-a-merge-needs), its own among them.** With `--approve <file>` each can also read the key and run the command.
- **`tailscaled` run as that user,** and what it passes on. In userspace networking a device of your tailnet reaches every port of 127.0.0.1 with headers of its choosing, where your tailnet's access rules let it; with `serve` it also needs the path. A SOCKS5 or HTTP proxy of such a `tailscaled` lets other users act on your tailnet as this machine: run none on a shared machine.
- **Whoever can run `approve.ts` or `gh` as that user** on the machine of the Host: they need no page to merge.
- **Root,** and whoever holds a device signed in to the allowed login, or controls that account or the tailnet.

## The guard of a port

On Linux a port with a login to allow answers only connections that the page's own user made. **So `tailscaled` has to run as that user.** Where it runs as root, use [a socket](run-by-hand.md#over-a-socket).

On another system there is no guard: any process of any user can connect and send the login, and is kept out only by the path that `serve` gives. A page on a port there writes nothing.

## What the server answers

A request without the allowed login gets 403, and with `serve` one without the path. **Without a login to allow, any user of the machine can read the page.** On a port `Host` must be `localhost`, `127.0.0.1` or, with a login, end in `.ts.net`, so that no website reads the page through your browser.

A write needs a login to allow, the origin of the address and the token that this start of the page gives in `/view.json`.

The server gives the last good view at once. It reads the Host again when asked after 4.5 minutes, when a page is opened, on the round arrow, after a change of a Schedule or a Question and when a merge ends. Reads run one at a time, and begin at least 15 seconds apart but for those after a change or a merge.

## Why approving and editing need `serve` or a socket

An address that outlives the page can be taken over: another user of the machine listens on the port and serves a page of the same origin, whose script lives on when the real page is back. With `serve` this is left:

- the moment between the end of the page and the end of `tailscale serve`, and [the cases in which that one stays](settings.md#the-address);
- a proxy of your own, such as one made with `--bg`, that serves the same address or points at the page's port. Turn each off;
- a script left in a browser while such a proxy served the same address. Give `serve.https` a port that no proxy of yours ever served, or, in each browser that opened the address, close every tab and installed app of it and then clear its data and cached files.
