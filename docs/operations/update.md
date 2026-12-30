---
summary: How to move an installed Host to a newer or an earlier release, and what the update does by itself
covers: [packages/host/src/release.ts]
related: ["[[docs/operations/when-something-fails]]"]
---
# Update and go back

`system update` moves an [installed Host](install.md) to another release and never reads or rewrites the store or the unit file.

## Before an update

- **Note the release that runs**, `root` of `system host status`: it is the way back.
- **Submit nothing** between the backup below and the update, and see that no Schedule does. That backup is the only way back once the new release wrote a record that the older one [cannot read](what-closes-the-way-back.md).
- **From a `development` Workflow before version 11 to a later one:** give an Account [`review.finding`](give-an-account-work.md#reviews), or most `development` submissions are refused.
- **A patch for a row that the new release does not have**, such as `- id: evolution` in `cordis.patch.yml`, changes nothing, and `settings.reason` of `system host status` says `patch: entry "evolution" not found` until you take it out.

## Update

Run this once `works.running` of `system host status` is 0. For a Host home other than `~/.system`, set `SYSTEM_HOME` in this shell first.

```sh
# Where a restore looks, and apart from the daily backups, which are pruned:
home=$(CDPATH= cd -- "${SYSTEM_HOME:-$HOME/.system}" && pwd)
# To the head of origin/main; `update --to <commit or branch>` names another release:
system backup --to "$home/backups/before-update" && system update
```

**When the backup is refused as inside the Host home**, the release that runs is one that writes beside it: name `"$home-backups/before-update"`, where a restore looks too.

**It worked** when `system host status` is `ready` and its `root` ends in the `release` that the update printed. Restart yourself a Host that no `system-host` unit or job runs. Else see [When something fails](when-something-fails.md#an-update).

## What it does

1. It boots the new release once on a copy of your settings.
2. It waits until the Host has no unfinished Work, **without a limit and with no way to force it**.
3. It switches `current` and restarts the Host. When the Host does not come up within five minutes, it goes back by itself.
4. It updates the [links to the skills](connect-a-coordinator.md#the-skills) and keeps this release and the one before.

**Interrupted after the switch**, it does [not go back](../../packages/host/docs/update.md), and neither does the next run.

## Go back

First read [what closes the way back](what-closes-the-way-back.md). Make no new backup: it could remove the one from before the update. While the Host answers, `system update --to <commit>` is enough. When it does not, stop it first, or the update changes nothing ([on a Mac](install-on-macos.md#run-it)):

```sh
systemctl --user stop system-host
system update --to <commit>    # `no Host answers` and `"restarted":false` are expected
systemctl --user start system-host
```

`<commit>` is the release you noted. Else take `release` in the `backup.json` of the backup from before the update, or try the others in `~/.system/releases`, the newest first.

## Move the other machines

After each update, and after going back, move the checkout of System on each machine that runs [Checks](../../packages/verification/docs/other-machines.md), [Attempts](../../packages/runtime/docs/other-machines.md) or [website turns](../../packages/website/docs/other-machine.md) to the release the Host now runs, while no Attempt runs there:

```sh
ssh <ssh> 'cd <checkout> && git fetch --quiet origin && git checkout --quiet --detach <commit> && PATH=<directory of its node and corepack>:$PATH corepack pnpm install --frozen-lockfile'
```

Where `install.sh` set the machine up, run [it](../../packages/verification/docs/other-machines.md#set-up-a-machine) there again with `--to <commit>` instead. Leave its `~/.system-workers` as it is. Until then the old code runs there, or website turns fail.
