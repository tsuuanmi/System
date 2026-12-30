---
summary: The commands of the launcher, their exit statuses, what a stop does to a Work, and the unit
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
| 3 | Another process has the lock: a Host, a check, an update, a backup or a [cleaning](../../research/docs/cleaning.md) |

**On Linux a lock holds only between commands in one network namespace that are given the same canonical path of the home:** run them all so.

A `serve` that meets a `host check` exits 1: start it again when the check has ended. The unit does so by itself.

## Stop

Stopping cancels every running Attempt. A cancelled or lost Attempt reopens its step once, and the Work goes on. **A second interruption of that step fails the Work.**

## The unit

It runs the Node it was asked with and has the `PATH` of that shell. Printed from a release it runs whatever `current` names; printed from a checkout, that checkout. [Install it](../../../docs/operations/install.md).

systemd starts a failed Host again after 60 seconds and never gives up, but not after exit 2 or 3 or a clean stop.
