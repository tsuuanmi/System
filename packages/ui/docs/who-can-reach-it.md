---
summary: Who can read the dashboard and press on it
covers: [packages/ui/src/peer.ts, packages/ui/src/server.ts, packages/ui/src/read.ts, packages/ui/src/page/script/read.js]
---
# Who can reach it

Read this before you turn on `schedules`, `logins` or `feedback`. These can read the page and press on it:

- **Every process of the page's user.** On the port of the row it first needs [the path](../../beside/docs/address-and-log.md#the-path). These include the Workers of the Host while their sandbox is off, and its Checks, also a sandboxed one without [`network: false`](../../verification/README.md). **With `schedules`, code under review can then read the Questions, the reports and the directions of research of every Project.**
- **`tailscaled` run as that user,** and what it passes on. In userspace networking a device of your tailnet reaches every port of 127.0.0.1 with headers of its choosing, where your tailnet's access rules let it; with `serve` it also needs the path. A SOCKS5 or HTTP proxy of such a `tailscaled` lets other users act on your tailnet as this machine: run none on a shared machine.
- **Root,** and whoever holds a device signed in to the allowed login, or controls that account or the tailnet.

## Who can store a login

Without `logins`, whoever can write `.credentials.yaml`: the processes of the Host's user that no sandbox keeps from it, and root. **With it, also everyone above who can press**: a write needs the HTTPS origin of the address and the token of this start of the page, so a page from before a restart is loaded anew. So a device with the allowed login, and code that reaches the page but not the file. No operation of the Host and no MCP tool stores one.

What such a press can do is [bounded by the check](../src/logins.ts): it shows no stored login, though it can ask the website with those of the other Accounts, and stores only one that the website takes and that is of no other known Account. **But where no `email` is declared, and for Muse, it can put in the login of a stranger**, who then reads the text of each Task that the Account gets. Declare the `email` of each ChatGPT and Gemini Account; for Muse the page only says that it is another person than before.

## Who can answer Research

Without `feedback`, whoever can write the files of `research/` of a Project in the Host home. **With it, also everyone who can read the page and press on it**, by the same guards as a login: the HTTPS origin of the address and the token of this start of the page. A file says `by: dashboard`, not which of these pressed. With or without it, a session on the Host's machine can leave one with [`research.say`](../../research/docs/directions.md), which says `by: session`.

Such a press approves a direction, starts a new one or answers a result, and the program that takes the files acts on it. It changes no file that is there, and at most 50 wait in a Project.

## The guard of a port

On Linux a port with a login to allow answers only connections that the page's own user made. **So `tailscaled` has to run as that user.** Where it runs as root, use [a socket](run-by-hand.md#over-a-socket).

On another system there is no guard: any process of any user can connect and send the login, and is kept out only by the path that `serve` gives. A page on a port there writes nothing.

## Why they need `serve` or a socket

An address that outlives the page can be taken over: another user of the machine listens on the port and serves a page of the same origin, whose script lives on when the real page is back, and reads what you paste. With `serve` this is left:

- the moment between the end of the page and the end of `tailscale serve`, and [the cases in which that one stays](../../beside/docs/address-and-log.md#the-address);
- a proxy of your own, such as one made with `--bg`, that serves the same address or points at the page's port. Turn each off;
- a script left in a browser while such a proxy served the same address. Give `serve.https` a port that no proxy of yours ever served, or, in each browser that opened the address, close every tab and installed app of it and then clear its data and cached files.
