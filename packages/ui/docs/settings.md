---
summary: What the row of the Host starts, what the page is given, and how its address and its secret path come and go
covers: [packages/ui/src/row.ts, packages/ui/src/beside.ts, packages/ui/bin/guard.ts]
related: ["[[packages/ui/docs/who-can-reach-it]]", "[[packages/host/README]]", "[[packages/mcp/README]]", "[[docs/operations/setup]]"]
---
# The row

Part of [ui](../README.md), which has the [table of settings](../README.md#settings). The row `ui` of the [Profile](../../host/docs/rows.md) (`@system/ui/row`) runs the page of the same release beside the Host. A change that fits is applied by the running Host. `host check` checks the config and starts nothing. The [`mcp` row](../../mcp/docs/serve-devices.md) keeps its process and its address with the same code.

Without `port` it gets a free one at each start, so that nobody can wait on it.

## The process

It is a process of its own, so it never holds the Host's thread, in a process group of its own, so Ctrl-C at the Host reaches the Host alone.

| It is given | When |
| --- | --- |
| `SYSTEM_HOME`, the Host's `TZ`, the login in `SYSTEM_UI_ALLOW` | Always. In the environment, since other users can list arguments |
| The path in `SYSTEM_UI_PATH` | With `serve` |
| The Host's `PATH` | With `schedules`, so that an `at` is read as the Host reads it |
| The Host's `HOME` and `PATH` | With `approve` or `changelog` |
| `SYSTEM_UI_APPROVE`, the repository and the merge command | With `approve`. It stands in no file |

Nothing else of the Host's environment. The commands it starts get `HOME`, `PATH` and `SYSTEM_HOME` alone, so `gh` has to find its sign-in under `HOME`: a `GH_TOKEN` or `GH_CONFIG_DIR` of the Host does not reach it.

- **Start.** The Host is ready whether or not the page runs. A page that ends by itself or cannot start is started again after 10 seconds. The names file is made where there is none, with mode 0600.
- **Log.** `ui: the page runs at …`, or `ui: the page does not run, …`, once while the reason stays the same and at most every 5 minutes when it changes.
- **End.** The page gets SIGTERM, and SIGKILL after 2 seconds. One whose Host was killed ends by itself. Its commands end with it, also when it ends by itself. Only when the Host and the page are both killed can a command be left, which runs to its own end.

## The address

With `serve`, the row runs `<command> serve --https=<https> http://127.0.0.1:<port>/<path>` in the foreground once the page listens. `tailscaled` keeps that config only while the command runs, so the address is served only while the page listens, but for the moment it takes to end the command. It takes no port of the address that something else serves.

- **End.** The command is killed as soon as the page has ended, and before the page when the row is changed or the Host stops. `bin/guard.ts`, a small process between the Host and the command, ends it when the Host is killed.
- **What can leave it:** a kill of that process and the Host together, and a program that leaves the process group by itself, as with `setsid`.
- **Log.** A command that ends by itself is started again after 10 seconds: `ui: the address is not served, …`. One that runs for 2 seconds is logged as `ui: the address is served on port …` with what it printed. Read it: a command that waits for something and serves nothing yet is logged so too. The login, every email and each part of the path of four characters or more are left out.
- The command gets `HOME` and `PATH` alone.

## The path

With `serve` the port answers only a request under `/<path>/`, 128 random bits made anew at each start of the page; every other one gets 403. The proxy of `tailscale serve` puts the path before that of each request, so the browser's address has none. This rests on how Tailscale v1.102.4 joins the two (`ipn/ipnlocal/serve.go` and `ExpandProxyTargetValue` in `ipn/serve.go`); with one that does not, the address answers 403.

The page puts the path in no answer, error or argument. It can still be learnt:

- from the arguments of `tailscale serve` and of the process before it, which on Linux every user can list unless `/proc` hides other users' processes;
- from the environment of the page, which its user and root can read;
- from `tailscale serve status --json`.

Without `serve` there is no path.
