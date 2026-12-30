---
summary: How to start the dashboard without the row, and over a socket
covers: [packages/ui/bin/ui.ts, packages/ui/src/listen.ts]
---
# Run it by hand

It runs from a checkout or an [install](../../../docs/operations/install.md), and prints its address:

```sh
node packages/ui/bin/ui.ts [--port <n> | --socket <path>] [--allow <login>] [--names <file>] [--schedules] [--logins] [-- <command> ...]
```

| Option | What it is |
| --- | --- |
| `--port` | The port of 127.0.0.1, default 8787; 0 takes a free one |
| `--socket` | [A Unix socket](#over-a-socket) in place of a port. Needs `--allow` |
| `--allow` | The one login that is answered, or `SYSTEM_UI_ALLOW`, which other users cannot list. **Without it any user of the machine can read the page** |
<<<<<<< HEAD
| `--names` | The [names file](names.md) |
| `--schedules` | Show the [Schedules, Questions and reports](research.md) of `SYSTEM_HOME`. Needs `--socket` and `--allow` ([why](who-can-reach-it.md#why-they-need-serve-or-a-socket)), and no command |
=======
| `--names` | The [names file](../src/names.ts), with emails that whoever reads the page can read |
| `--approve` | Ignored, with one line that says so |
| `--schedules` | [Edit the Schedules](change-schedules.md) of `SYSTEM_HOME`. Needs `--socket` and `--allow` ([why](who-can-reach-it.md#why-editing-needs-serve-or-a-socket)), and no command |
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8
| `--logins` | [Store a website login](store-a-login.md) in `SYSTEM_HOME`. Needs what `--schedules` needs |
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
