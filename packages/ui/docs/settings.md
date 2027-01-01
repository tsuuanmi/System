---
summary: What the row of the Host starts, and how its address and its secret path come and go
covers: [packages/ui/src/row.ts, packages/ui/src/beside.ts, packages/ui/bin/guard.ts]
---
# The row

The [table of settings](../README.md#settings) is in the README. The row `ui` runs the page as a process beside the Host, with the [options](run-by-hand.md) that these settings turn on. The Host applies a change of the row without a restart.

## The address

With `serve`, the row runs `<command> serve --https=<https> http://127.0.0.1:<port>/<path>` in the foreground once the page listens, and ends it with the page. One that ends by itself is started again after 10 seconds. The address is served only while that command runs.

- **What can leave it serving:** a kill of the Host together with `bin/guard.ts`, which ends the command for a killed Host; and a command that leaves its process group, as with `setsid`.
- **Log.** `ui: the address is served on port …` has what the command printed. Read that: a command that waits and serves nothing yet is logged so too.

## The log

`ui: the page runs at …` names the port and process of the page. While the page runs, each line of its error output that begins with `ui:` reaches the Host's log too, such as `ui: TypeError in /view.json` for a request that failed. Its other lines do not.

- **Left out:** the login of `allow`, emails and the path. A long line is cut.
- **A line that keeps coming** is logged at most once in 5 minutes, and in that time at most 20 different lines are. Then `ui: the page says more, …` stands for the rest.
- **A page that ends by itself** is logged with the end of all it wrote to its error output, and nothing is left out of that.

## The path

With `serve` the port answers only a request under `/<path>/`, a secret made anew at each start of the page; every other one gets 403. `tailscale serve` puts the path before each request, so the browser's address has none. With a version that does not, the address answers 403.

The path can still be learnt from the arguments of `tailscale serve` and of its guard, which on Linux every user can list unless `/proc` hides other users' processes; from the environment of the page, which its user and root can read; and from `tailscale serve status --json`.
