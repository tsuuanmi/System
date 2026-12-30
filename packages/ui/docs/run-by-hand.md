---
summary: How to start the dashboard without the row
covers: [packages/ui/bin/ui.ts]
---
# Run it by hand

It runs from a checkout or an [install](../../../docs/operations/install.md), and prints its address. It reads the Host of `SYSTEM_HOME`, default `~/.system`:

```sh
node packages/ui/bin/ui.ts [--port <n>] [--allow <login>] [--names <file>]
```

| Option | What it is |
| --- | --- |
| `--port` | The port of 127.0.0.1, default 8787; 0 takes a free one |
| `--allow` | The one login that is answered, or `SYSTEM_UI_ALLOW`, which other users cannot list. **Without it any user of the machine can read the page** |
| `--names` | The [names file](../src/names.ts). Whoever reads the page can read its emails: keep it at mode 0600, outside any repository, and on a shared machine give it only on Linux and with `--allow` |

`--schedules` and `--logins` are refused by hand: they are [settings of the row](../README.md#settings), with `serve` ([why](who-can-reach-it.md#why-they-need-serve)).

**With a proxy of your own to a port,** give `--allow`. One made with `--bg` stays when the page has ended, and another user can then take the port, get your requests and show their page at your address: [turn it off first](../../../docs/operations/open-the-dashboard.md#with-a-proxy-of-your-own). **Never use `tailscale funnel`**, which serves the whole internet.
