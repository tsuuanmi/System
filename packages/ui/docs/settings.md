---
summary: What the row of the Host starts, and how its address and its secret path come and go
covers: [packages/ui/src/row.ts, packages/ui/src/beside.ts, packages/ui/bin/guard.ts]
---
# The row

Part of [ui](../README.md), which has the [table of settings](../README.md#settings). The row `ui` runs the page as a process beside the Host, which applies a change of the row without a restart.

## The process

The page gets its login in the environment, since other users can list arguments. The [command of the Changelog](changelog.md) gets `HOME`, `PATH` and `SYSTEM_HOME` of the Host alone. So `gh` has to find its sign-in under `HOME`: a `GH_TOKEN` or `GH_CONFIG_DIR` of the Host does not reach it.

With `logins` the page also gets `HOME`, `PATH`, `LANG`, `SSH_AUTH_SOCK` and each `MUSE_*` of the Host, with which a turn of a website runs.

A page that ends by itself is started again after 10 seconds. The page and that command end with the Host. Only when Host and page are both killed can the command run on.

The setting `approve` is passed over, whatever it holds: the page starts, and the log says once that it is ignored. An approval kept in `ui/approvals.json` is not carried out, and the page does not show it: what became of its merge stands on the pull request.

## The address

With `serve`, the row runs `<command> serve --https=<https> http://127.0.0.1:<port>/<path>` in the foreground once the page listens, and ends it with the page. One that ends by itself is started again after 10 seconds. The address is served only while that command runs.

- **What can leave it serving:** a kill of the Host together with `bin/guard.ts`, which ends the command for a killed Host; and a command that leaves its process group, as with `setsid`.
- **Log.** `ui: the address is served on port …` has what the command printed. Read that: a command that waits and serves nothing yet is logged so too.

## The path

With `serve` the port answers only a request under `/<path>/`, a secret made anew at each start of the page; every other one gets 403. `tailscale serve` puts the path before each request, so the browser's address has none. With a version that does not, the address answers 403.

The path can still be learnt from the arguments of `tailscale serve` and of its guard, which on Linux every user can list unless `/proc` hides other users' processes; from the environment of the page, which its user and root can read; and from `tailscale serve status --json`.
