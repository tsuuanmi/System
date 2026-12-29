---
summary: How to start the dashboard without the row, over a socket, and to approve from another device
covers: [packages/ui/bin/ui.ts, packages/ui/src/listen.ts]
---
# Run it by hand

Part of [ui](../README.md). It runs from a checkout or an [install](../../../docs/operations/install.md), and prints its address:

```sh
node packages/ui/bin/ui.ts [--port <n> | --socket <path>] [--allow <login>] [--names <file>] [--approve <file>] [--changelog <owner/name>] [--schedules] [-- <command> ...]
```

| Option | What it is |
| --- | --- |
| `--port` | The port of 127.0.0.1, default 8787; 0 takes a free one |
| `--socket` | [A Unix socket](#over-a-socket) in place of a port. Needs `--allow` |
| `--allow` | The one login that is answered, or `SYSTEM_UI_ALLOW`, which other users cannot list. **Without it any user of the machine can read the page** |
| `--names` | The [names file](names.md) |
| `--approve` | [Approve](#approve-from-another-device). Needs `--socket` and `--allow` ([why](who-can-reach-it.md#why-approving-and-editing-need-serve-or-a-socket)) |
| `--schedules` | [Edit the Schedules](change-schedules.md) of `SYSTEM_HOME`. Needs `--socket` and `--allow`, and no command |
| `--changelog` | The repository of the [Changelog](what-it-shows.md#changelog) |
| `-- <command>` | Reads through this command, which speaks MCP on stdio, not the Host of `SYSTEM_HOME` (default `~/.system`) |

**From another device,** use a [key that only reads](../../../docs/operations/connect-with-an-ssh-key.md), under a name of your SSH configuration: `node packages/ui/bin/ui.ts -- ssh -T -o BatchMode=yes system-host`.

**With a proxy of your own to a port,** give `--allow`. One made with `--bg` stays when the page has ended, and another user can then take the port, get your requests and show their page at your address: [turn it off first](../../../docs/operations/open-the-dashboard.md#with-a-proxy-of-your-own). **Never use `tailscale funnel`**, which serves the whole internet.

## Over a socket

```sh
mkdir -p -m 700 ~/.system-ui && chmod 700 ~/.system-ui
node packages/ui/bin/ui.ts --socket ~/.system-ui/ui.sock --allow you@example.com --names ~/names.json
sudo tailscale serve --bg unix:$HOME/.system-ui/ui.sock
```

`tailscale` lets only root serve a Unix socket. The directory must be yours and closed to every other user, and the path at most 103 bytes, else the page does not start.

## Approve from another device

A page there reaches [the merge command](merge-command.md) with a key of its own:

1. On that device make a key, not the one that reads the Host: `ssh-keygen -t ed25519 -N '' -f ~/.ssh/system-approve`.
2. On the Host's machine bind its public key to the command in `authorized_keys`, with `git` and `gh` on its `PATH`:

   ```text
   command="PATH=/usr/local/bin:/usr/bin:/bin /usr/local/bin/node /home/you/.system/current/packages/ui/bin/approve.ts /home/you/name",restrict ssh-ed25519 <key>
   ```

3. On the device, name the key in the SSH configuration as `system-approve` (`HostName`, `User`, `IdentityFile`, `IdentitiesOnly yes`), and connect once by hand to accept the key of the Host's machine.
4. Write a file with mode 0600 that holds only these two, and start the page over a socket with `--approve <file>`:

   ```json
   {"repository": "owner/name", "command": ["ssh", "-T", "-o", "BatchMode=yes", "system-approve"]}
   ```

On the Host's machine, `command` names `node`, `approve.ts` and the checkout. A time limit ends `ssh`, not what runs on the Host's machine.

**Update** the Host first, then the dashboard; on a way back, the dashboard first.
