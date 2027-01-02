---
summary: How the address and the secret path of a process beside the Host come and go, and what the log says of it
covers: [packages/beside/src/index.ts, packages/beside/bin/guard.ts]
---
# The address, the log and the path

This holds for the rows [`ui`](../../ui/docs/settings.md), whose process the log calls the page, and [`mcp`](../../mcp/docs/serve-devices.md), whose process it calls the server. `<row>` is the name of the row.

## The address

With `serve`, the row runs `<command> serve --https=<https> http://127.0.0.1:<port>/<path>` in the foreground once the process listens, and ends it with the process. One that ends by itself is started again after 10 seconds. The address is served only while that command runs.

- **What can leave it serving:** a kill of the Host together with `bin/guard.ts`, which ends the command for a killed Host; and a command that leaves its process group, as with `setsid`.
- **Log.** `<row>: the address is served on port …` has what the command printed. Read that: a command that waits and serves nothing yet is logged so too.

## The log

`<row>: the page runs at …`, or `the server runs at …`, names the port and the ID of the process. While it runs, each line of its error output that begins with `<row>:` reaches the Host's log too. Its other lines do not.

- **Left out:** emails, the path, and the login that the row names. A long line is cut.
- **A line that keeps coming** is logged at most once in 5 minutes, and in that time at most 20 different lines are. Then `<row>: the page says more, …` stands for the rest.
- **A process that ends by itself** is logged with the end of all it wrote to its error output, and nothing is left out of that.

## The path

With `serve` the port answers only a request under `/<path>/`, a secret made anew at each start of the process; every other one gets 403. `tailscale serve` puts the path before each request, so the address that a client uses has none. With a version that does not, the address answers 403.

The path can still be learnt from the arguments of `tailscale serve` and of its guard, which on Linux every user can list unless `/proc` hides other users' processes; from the environment of the process, which its user and root can read; and from `tailscale serve status --json`.
