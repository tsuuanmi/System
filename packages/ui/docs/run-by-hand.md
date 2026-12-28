---
summary: Start the dashboard without the row - its options, a Unix socket, a proxy of your own, and approving from another device
covers: [packages/ui/bin/ui.ts, packages/ui/src/listen.ts]
related: ["[[docs/operations/setup]]", "[[docs/operations/other-devices]]", "[[packages/ui/docs/who-can-reach-it]]"]
---
# Run it by hand

Part of [ui](../README.md). It runs from a checkout or an [install](../../../docs/operations/setup.md#install-the-host) whose dependencies are installed, on Node 24, and prints its address, `http://127.0.0.1:8787/`:

```sh
node packages/ui/bin/ui.ts [--port <n> | --socket <path>] [--allow <login>] [--names <file>] [--approve <file>] [--changelog <owner/name>] [--schedules] [-- <command> ...]
```

| Option | What it is |
| --- | --- |
| `--port` | The port of 127.0.0.1, default 8787; 0 takes a free one |
| `--socket` | [A Unix socket](#over-a-socket) in place of a port. Needs `--allow` |
| `--allow` | The one login that is answered, also as `SYSTEM_UI_ALLOW`, which other users cannot list. The machine itself then no longer opens the page |
| `--names` | The [names file](names.md) |
| `--approve` | [Approve](#approve-from-another-device). Needs `--socket` and `--allow` ([why](who-can-reach-it.md#why-writing-needs-serve-or-a-socket)) |
| `--schedules` | Edit the Schedules of the page's own `SYSTEM_HOME`. Needs `--socket` and `--allow`, and takes no command |
| `--changelog` | The [Changelog](changelog.md), read by the `gh` of the machine the page runs on |
| `-- <command>` | Reads through this command, which speaks MCP on stdio, in place of the socket in `SYSTEM_HOME` (default `~/.system`). One process of it serves one read |

**From another device,** use a key that is limited to `system mcp --read-only`, made as [Read from another device](../../../docs/operations/setup.md#read-from-another-device) says. `system-host` is a name in your SSH configuration that uses it:

```sh
node packages/ui/bin/ui.ts -- ssh -T -o BatchMode=yes system-host
```

**With a proxy of your own to a port:** `node packages/ui/bin/ui.ts --allow you@example.com`, then `tailscale serve --bg 8787`. On Linux [the guard](who-can-reach-it.md#the-guard-of-a-port) holds here too. `--bg` stays when the page has ended: while nothing of yours listens on the port, another user of the machine can, and is then handed your requests with your login and shows their page at your address. So run `tailscale serve --https=443 off` before you stop the page or change its port.

**Never use `tailscale funnel`**, which serves the whole internet.

## Over a socket

A Unix socket that only you can open needs no guard: `tailscale serve` removes the identity headers a client sent and puts its own ([Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve)). It sends no login for a tagged device or a visitor of Funnel, so `--socket` needs `--allow`.

```sh
mkdir -p -m 700 ~/.system-ui && chmod 700 ~/.system-ui
node packages/ui/bin/ui.ts --socket ~/.system-ui/ui.sock --allow you@example.com --names ~/names.json
sudo tailscale serve --bg unix:$HOME/.system-ui/ui.sock
```

`tailscale` lets only root serve a Unix socket. The directory must be yours and closed to every other user (mode 0700), else the page does not start; the socket has mode 0600. A socket that nothing listens on is replaced. Anything else at the path is left as it is, and the page does not start. The path is at most 103 bytes.

Two pages started in the same instant on a socket that an ended one left can both start; only the later is reached.

## Approve from another device

A page on another device reaches [the merge command](merge-command.md) with an SSH key for this alone:

1. On that device make a key, not the one that reads the Host: `ssh-keygen -t ed25519 -N '' -f ~/.ssh/system-approve`.
2. On the Host's machine bind its public key to the command in `authorized_keys`, with a `PATH` that holds `git` and `gh`:

   ```text
   command="PATH=/usr/local/bin:/usr/bin:/bin /usr/local/bin/node /home/you/.system/current/packages/ui/bin/approve.ts /home/you/System",restrict ssh-ed25519 <key>
   ```

3. On the device, name the key in the SSH configuration as `system-approve` (`HostName`, `User`, `IdentityFile`, `IdentitiesOnly yes`), and connect once by hand so that the key of the Host's machine is known.
4. Write a file with mode 0600 that holds nothing but these two, and start the page over a socket with `--approve <file>`:

   ```json
   {"repository": "owner/name", "command": ["ssh", "-T", "-o", "BatchMode=yes", "system-approve"]}
   ```

On the Host's machine itself `command` can name `node`, `approve.ts` and the checkout, with no SSH. It is started without a shell. A time limit here ends `ssh`, not what already runs on the Host's machine.

**Order of updates:** the Host first, then the dashboard. On a way back, first move the dashboard to the release the Host goes back to, then the Host: an older command refuses a request it does not know, and merges nothing.
