---
summary: Who can read the dashboard and press on it, how the guard of a port works, and what to turn off on a shared machine
covers: [packages/ui/src/peer.ts, packages/ui/src/server.ts]
related: ["[[packages/ui/docs/settings]]", "[[packages/ui/docs/run-by-hand]]", "[[docs/operations/setup]]", "[[packages/verification/docs/containment]]"]
---
# Who can reach it

Part of [ui](../README.md). Read this before you turn on `schedules` or `approve`.

- **Every process of the page's user** can read the page and press on it. It can send any header and take the token from `/view.json`; on the port of the row it first needs [the path](settings.md#the-path). These include the Workers of the Host while their sandbox is off, and its Checks, also a sandboxed one without [`network: false`](../../verification/README.md#settings). **Code under review can then approve [what the button merges](merge-command.md#what-a-merge-needs), its own among them.** With `--approve <file>` each can also read the key and run the command.
- **`tailscaled` run as that user,** and so what it passes on. In userspace networking a device of your tailnet reaches every port of 127.0.0.1 with headers of its choosing; with `serve` it also needs the path. The access rules of your tailnet narrow which devices can. A SOCKS5 or HTTP proxy of such a `tailscaled` lets other users of the machine act on your tailnet as this machine: run none on a shared machine.
- **Root,** and whoever holds a device signed in to the allowed login, or controls that account or the tailnet.
- **On the Host's machine,** whoever can run `approve.ts` or `gh` as that user.

## The guard of a port

On Linux a port with a login to allow answers only connections that the page's own user made. Before it reads anything, it looks up the client's end in `/proc/net/tcp`. It closes the connection with no answer unless exactly one line has it, names that user and has a socket behind it, and also when the client is not 127.0.0.1 or the file cannot be read. A read can miss a line while others come and go, so the lookup is repeated up to ten times, for about a second. After that the browser asks again when the page is loaded again.

**So `tailscaled` has to run as the page's own user.** The connections of one that runs as root, or as any other user, are closed. Where it runs as root, use [a socket](run-by-hand.md#over-a-socket).

On another system than Linux there is no guard: any process of any user can connect and send the header, and with `serve` is kept out only by the path. A page on a port there writes nothing, shows the cadences without a button, and does not run with `approve`.

## Why approving and editing need `serve` or a socket

A page that approves or edits the Schedules does so only where its address goes when the page goes. Else another user of the machine who listens on the port after the page could serve a page of the same origin, whose script lives on when the real page is back. With `serve` this is left:

- the moment between the end of the page and the end of `tailscale serve`, and [the two cases in which that one stays](settings.md#the-address);
- a proxy of your own, such as one made with `--bg`, that still serves the same address, or that points at the page's port from another. Turn each off;
- a script that somebody left in a browser while such a proxy served the same address. Turning the proxy off does not take it away. Give `serve.https` a port that no proxy of yours ever served, or, in each browser that opened the address, close every tab and installed app of it and then clear its data and cached files.
