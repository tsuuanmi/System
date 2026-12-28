---
summary: The commands of the launcher, their exit statuses, and how a Host starts, stops and is started again
covers: [packages/host/bin/host.ts, packages/host/src/lock.ts, packages/host/src/unit.ts]
related: ["[[packages/host/docs/host-home]]", "[[packages/host/docs/launchd]]", "[[packages/work/README]]"]
---
# Run the Host

Part of [host](../README.md). Code: `bin/host.ts`, `src/lock.ts`, `src/unit.ts`.

```sh
pnpm host check    # boot, print every row's state as JSON, exit; no Work moves and nothing is published
pnpm host serve    # boot and serve clients until SIGTERM or SIGINT
pnpm host unit    # print the systemd user unit (macOS: launchd property list) that runs serve
pnpm host update [--to <rev>]    # install origin/main (or <rev>) in the Host home and switch to it
pnpm host backup [--to <directory>] [--keep <n>]    # copy what the Host knows out of its home
pnpm host scratch --accounts <ref>[,<ref>...] [--works <n>]    # serve this code on a temporary home and repository
```

More: [update](update.md), [backup](backup.md), [scratch](scratch-host.md). pnpm adds its own banner to stdout; `pnpm --silent host check` prints only the report.

## Exit statuses

| Status | Command | Meaning |
| --- | --- | --- |
| 0 | all | `check`: ready. `serve`, `scratch`: stopped cleanly. The others: done |
| 1 | `check`, `serve`, `update` | The home belongs to another user |
| 1 | `check`, `serve`, `scratch` | No process namespace can be made, or on macOS no [launchd job](../../runtime/README.md#in-place-of-the-namespace-on-macos) for a command |
| 1 | `check`, `serve` | A row did not mount, or the settings file cannot be applied |
| 1 | `serve` | A `host check` holds the home, as stderr says. Start it again when that has ended; the unit does so by itself |
| 1 | `serve`, `scratch` | The stop took over 10 seconds |
| 1 | `unit` | The text was not written whole, as on a full disk. Do not install it |
| 1 | `update` | It failed: [what `current` names then](update.md#when-it-fails) |
| 1 | `backup` | No copy was made, and every older one stays |
| 1 | `scratch` | An Account is refused, or the Host did not start |
| 2 | all | Usage, an empty `--to` included. `unit` on macOS: run as root |
| 3 | `check`, `serve` | A Host already runs on this home: ask it with `pnpm system host status`. For `check` also: another `host check` runs |
| 3 | `update` | Another update of this home runs |
| 3 | `backup` | Another backup of this home or into this destination runs, or a [cleaning](../../research/README.md#what-cleaning-removes) of this home. The message says `Host backup` for both |

## Start

- A row is `mounted`, `disabled` or `not mounted`. A row that the Loader left out because its options are wrong, such as `disabled: no`, is `not mounted` too but keeps no Host from being ready: [`settings.reason`](settings.md#what-a-start-passes-over) tells the fault.
- `serve` prints one line when it listens: `{"listening": "<socket>", "pid": <pid>}`. The path of the socket may have at most 100 bytes.
- Schedules start after all rows are ready. Each catches up once after downtime, and asks a failed Question once more ([operation](../../../docs/operations/execution-and-portability.md#schedule-as-a-coordinator)). A Host whose `schedule` row is disabled serves without them.
- After a Host that was killed, the next one [settles its Attempts](../../work/README.md#slots-ownership-and-restart) before it records them as lost. `host.status` names those that it could not settle under `unconfirmed`.

## Stop

On a signal the Host stops listening and firing, cancels every running Attempt, waits for its outcome, disposes the rows and exits 0. It starts nothing new. After 10 seconds it is cut off with exit 1.

A cancelled or lost Attempt reopens its step once: the same Work goes on with another Worker, or repeats its Check on the same candidate. A step of a program takes the same Worker, and a review or repair step inside a `development` Work any. A second interruption of that step fails the Work.

## Publish

For a workspace with a pull request destination the Host publishes a passed candidate after it recorded the result of the Work, or before that for a `development` Work that [reviews its change](../../work/README.md#review-and-repairs-inside-a-work). It needs git access and a signed-in `gh`: without them publishing fails, not the start. `work.publish` tries again once the Work has ended. [Add a Project](../../../docs/operations/setup.md#add-a-project) sets it up.

## The unit

`unit` boots nothing. The unit runs the Node it was asked with and has the `PATH` of that shell. Printed from a release it runs whatever `current` names; printed from a checkout it runs that checkout. [Install the Host](../../../docs/operations/setup.md#install-the-host) says how to install it. On macOS it is a [property list](launchd.md).

systemd starts a failed Host again after 60 seconds and never gives up, so a cause that passes, such as a full disk, needs no person. It does not after exit 2 or 3, which another start does not cure, nor after a clean stop. `systemctl restart` does not wait.

A start that ends not ready changes no Work. One that fails just after it was ready cuts off what runs, and a step cut off twice fails, so nothing is repeated without end. The pace is at most 1,440 starts a day. A boot on an empty home took under 2 seconds of processor time (2026-12-25), so such a day is under 50 minutes of one core; a home with many Works was not measured.

## Locks

| Lock | Held by |
| --- | --- |
| `Host` | A Host that serves, and `check` while it boots |
| `Host check` | `check`, before and beside `Host`, so that a refused `serve` can tell a check from a Host |
| `Host update` | `update` |
| `Host backup` | `backup`, in the home and in its destination; and a cleaning that removes texts |

A child of the holder does not keep a lock. On Linux it is an abstract Unix socket: there is no file, and another network namespace does not see it. On macOS it is an `flock` on a file, such as `host.lock`, which stays and blocks nothing. **Do not delete that file while the lock is held**: the next process would lock a new one.
