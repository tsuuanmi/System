---
summary: How to start the dashboard without the row, and over a socket
covers: [packages/ui/bin/ui.ts, packages/ui/src/listen.ts]
---
# Run it by hand

It runs from a checkout or an [install](../../../docs/operations/install.md), and prints its address. It reads the Host of `SYSTEM_HOME`, default `~/.system`:

```sh
node packages/ui/bin/ui.ts [--port <n> | --socket <path>] [--allow <login>] [--names <file>] [--schedules] [--logins] [--feedback]
```

| Option | What it is |
| --- | --- |
| `--port` | The port of 127.0.0.1, default 8787; 0 takes a free one |
| `--socket` | [A Unix socket](#over-a-socket) in place of a port. Needs `--allow` |
| `--allow` | The one login that is answered, or `SYSTEM_UI_ALLOW`, which other users cannot list. **Without it any user of the machine can read the page** |
| `--names` | The [names file](../src/names.ts). Whoever reads the page can read its emails: keep it at mode 0600, outside any repository, and on a shared machine give it with a port only on Linux and with `--allow` |
| `--schedules` | Show the Schedules, Questions, reports and directions of research of `SYSTEM_HOME`. Needs `--socket` and `--allow` ([why](who-can-reach-it.md#why-they-need-serve-or-a-socket)) |
| `--logins` | [Store a website login](store-a-login.md) in `SYSTEM_HOME`. Needs what `--schedules` needs |
| `--feedback` | [Answer research on the page](answer-research.md), which leaves files in `SYSTEM_HOME`. Needs `--schedules` and what that needs |

**With a proxy of your own to a port,** give `--allow`. One made with `--bg` stays when the page has ended, and another user can then take the port, get your requests and show their page at your address: [turn it off first](../../../docs/operations/open-the-dashboard.md#with-a-proxy-of-your-own). **Never use `tailscale funnel`**, which serves the whole internet.

## Over a socket

```sh
mkdir -p -m 700 ~/.system-ui && chmod 700 ~/.system-ui
node packages/ui/bin/ui.ts --socket ~/.system-ui/ui.sock --allow you@example.com --names ~/names.json
sudo tailscale serve --bg unix:$HOME/.system-ui/ui.sock
```

`tailscale` lets only root serve a Unix socket. The directory must be yours and closed to every other user, and the path at most 103 bytes, else the page does not start.
