---
summary: How to move an installed Host to a newer or an earlier release, and what the update does by itself
covers: [packages/host/src/release.ts]
related: ["[[docs/operations/what-closes-the-way-back]]", "[[docs/operations/go-back-with-a-backup]]", "[[docs/operations/run-the-host]]", "[[docs/operations/when-something-fails]]", "[[docs/operations/recovery-and-releases]]"]
---
# Update and go back

`system update` moves an [installed Host](install.md) to another release and restarts it once no Work runs. It switches code only: it never reads or rewrites the store or the unit file.

## Before an update

- **Note the release that runs**: `root` of `system host status`. It is the way back.
- **Make a backup**, as below. It is the only way back when the new release writes a record that the older one [cannot read](what-closes-the-way-back.md), and it holds nothing that came after it. So until the update, submit nothing, and see that no Schedule is due and no [run of a finding](carry-findings-through.md) submits a Work.
- **Give an Account `review.finding`** ([how, and to how many](give-an-account-work.md#reviews)) before a release whose `development` Workflow is version 11 or later. While none offers it, that release refuses each `development` submission for a workspace with a pull request destination, except a Task with `repairs` and a replay.
- **Settle the open [runs of findings](carry-findings-through.md)** before the same step from an older version: with the row on, merge or close the pull request of each and see that the run ended. A run whose pull request is still open is `stopped` by the new release, because its change has no review of its own.

## Update

When the Host home is not `~/.system`, set `SYSTEM_HOME` to it in this shell first: `system` knows its home, the other lines do not.

```sh
# The directory of the backup is beside the Host home, where a restore looks:
home=$(CDPATH= cd -- "${SYSTEM_HOME:-$HOME/.system}" && pwd)
# Once no Work runs, to the head of origin/main; a backup that fails starts no update:
system backup --to "$home-backups/before-update" && system update
# Instead, to <commit>, one that is not on main yet:
#   system backup --to "$home-backups/before-update" && system update --to <commit>
# With --to <branch> it is the head of that branch on origin.
# Back to <commit>, an earlier release, without a backup:
#   system update --to <commit>
```

A directory of its own keeps this backup from those that a [daily one](back-up.md) prunes. Make none when you go back to an earlier release: enough of them would remove it.

**It worked** when `system host status` is `ready` and its `root` ends in the `release` that the update printed. That holds where the unit `system-host` (on macOS the job) runs the Host; any other Host is restarted by whoever started it. When it fails, find the message in [When something fails](when-something-fails.md#an-update).

## What it does

1. It boots the new release once on a copy of your settings.
2. It waits until the Host has no unfinished Work, **without a limit and with no way to force it**. One that waits for a Worker to be [back within the hour](../../packages/work/README.md#waiting-for-a-worker-to-be-back) is unfinished too.
3. It switches `current` and restarts the Host. When the Host does not come up within five minutes, it goes back by itself.
4. It keeps the [links to the skills](connect-a-coordinator.md#the-skills) in step, and removes all releases but this one and the one before. It removes none when no ready Host answered from a release before the switch, or when the release before is not known.

**Interrupted while it waits for the Works**, it has changed nothing: run it again. **Interrupted after the switch**, as while it waits for the new Host, it does not go back, and neither does the next run: `current` stays on the new release. The [host package](../../packages/host/README.md#the-install) has each step and the exit statuses.

## Go back

First read [what closes the way back](what-closes-the-way-back.md). While the Host answers, `system update --to <commit>` is enough.

When the Host does not come up, or listens and does not answer, stop it first: beside a Host that does not answer, an update changes nothing.

```sh
systemctl --user stop system-host
system update --to <commit>
systemctl --user start system-host
```

With the Host stopped the update says `no Host answers` and prints `"restarted":false`: both are expected. Then look at `system host status`, as above.

`<commit>` is the release before, still under `~/.system/releases`:

- the one [noted before the update](../../.agents/skills/release/SKILL.md#4-move-main-update-the-host);
- else the `release` in the `backup.json` of the newest backup made just before the update that names another release than `current` does;
- else, with more than two releases there, nothing names it for certain. `ls -lt ~/.system/releases` shows about when each was installed, not which one served, and the newest can be ones whose update failed. Try the newest that `current` does not name, then the next.

## Move the other machines

An update does not move the checkout of System on a machine under `machines` of the [`checks` row](../../packages/verification/README.md#checks-on-other-machines) or of the [`claude-code` row](../../packages/runtime/README.md#set-up-a-machine-for-attempts), or on the `machine` of a [website Account](../../packages/website/README.md#turns-on-another-machine). After each update, and after going back, move each to the release the Host now runs:

```sh
ssh <ssh> 'cd <checkout> && git fetch --quiet origin && git checkout --quiet --detach <commit> && PATH=<node directory>:$PATH corepack pnpm install --frozen-lockfile'
```

- `<node directory>` holds that machine's `node` and `corepack`.
- Move it while no Attempt runs there, and leave its `~/.system-workers` as it is.
- Until then its Checks and Attempts go on with the old code. When the two no longer understand each other, the Host tries the next machine that may have them, and after the last one its own. The turns of a website Account then fail, and do not run on the Host.
