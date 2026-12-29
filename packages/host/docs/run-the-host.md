---
summary: The commands of the launcher, their exit statuses, and how a Host starts, stops and is started again
covers: [packages/host/bin/host.ts, packages/host/src/lock.ts, packages/host/src/unit.ts]
related: ["[[packages/host/docs/host-home]]"]
---
# Run the Host

Part of [host](../README.md). On macOS, read [The Host under launchd](launchd.md) too.

```sh
pnpm host check    # boot, print every row's state as JSON, exit; no Work moves
pnpm host serve    # boot and serve clients until SIGTERM or SIGINT
pnpm host unit     # print the unit that runs serve
pnpm host update [--to <rev>]
pnpm host backup [--to <directory>] [--keep <n>]
pnpm host scratch --accounts <ref>[,<ref>...] [--works <n>]
```

More: [update](update.md), [backup](backup.md), [scratch](scratch-host.md). `pnpm --silent` drops pnpm's banner.

## Exit statuses

| Status | Meaning |
| --- | --- |
| 0 | Done, ready, or stopped cleanly |
| 1 | It failed, and the output says why. `unit`: the text is not whole, do not install it. `update`: [what `current` names then](update.md#when-it-fails) |
| 2 | Usage |
| 3 | Another process has the [lock](#locks): a Host, a check, an update, a backup or a [cleaning](../../research/docs/cleaning.md) |

A `serve` that meets a `host check` exits 1: start it again when the check has ended. The unit does so by itself.

## Start

- A row is `mounted`, `disabled` or `not mounted`. A row left out for a wrong option is `not mounted` too but stops nothing: [`settings.reason`](settings.md#what-a-start-passes-over) tells the fault.
- `serve` prints `{"listening": "<socket>", "pid": <pid>}`. That path may have at most 100 bytes.
- Each Schedule [catches up once](../../../docs/operations/execution-and-portability.md#schedule-as-a-coordinator) after downtime.
- After a Host that was killed, the next one [settles its Attempts](../../work/docs/how-a-work-moves.md#what-runs-at-once). `host.status` names under `unconfirmed` those it could not settle.

## Stop

On a signal the Host starts nothing new, cancels every running Attempt, records its outcome and exits 0. After 10 seconds it is cut off with exit 1.

A cancelled or lost Attempt reopens its step once, and the Work goes on. **A second interruption of that step fails the Work.**

## Publish

For a workspace with a pull request destination the Host publishes a passed candidate, once [the Project is set up for it](../../../docs/operations/add-a-project.md). When that fails, `work.publish` tries again once the Work has ended.

## The unit

It runs the Node it was asked with and has the `PATH` of that shell; an install puts `tools/bin` of its Host home, if it is there, right after Node's directory, for every command. Printed from a release it runs whatever `current` names; printed from a checkout, that checkout. [Install it](../../../docs/operations/install.md).

systemd starts a failed Host again after 60 seconds and never gives up, but not after exit 2 or 3 or a clean stop.

## Locks

- `Host`: a Host that serves, and `check` while it boots.
- `Host check` and `Host update`: the command of that name.
- `Host backup`: `backup`, in the home and in its destination, and a cleaning that removes texts.

On Linux a lock is an abstract socket: there is no file, and another network namespace does not see it.
