---
summary: How to move an installed Host to a newer or an earlier release, also with a backup, and what the update does by itself
covers: [packages/host/src/release.ts]
related: ["[[docs/operations/when-something-fails]]"]
---
# Update and go back

`system update` moves an [installed Host](install.md) to another release and never reads or rewrites the store or the unit file.

## Before an update

- **Note the release that runs**, `root` of `system host status`: it is the way back.
- **Submit nothing** between the backup below and the update, and see that no Schedule does. That backup is the only way back once the new release wrote a record that the older one [cannot read](what-closes-the-way-back.md).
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

First take out the [settings that close the way back](what-closes-the-way-back.md#settings-to-take-out-first). Make no new backup: it could remove the one from before the update. While the Host answers, `system update --to <commit>` is enough. When it does not, stop it first, or the update changes nothing ([on a Mac](install-on-macos.md#run-it)):

```sh
systemctl --user stop system-host
system update --to <commit>    # `no Host answers` and `"restarted":false` are expected
systemctl --user start system-host
```

`<commit>` is the release you noted. Else take `release` in the `backup.json` of the backup from before the update, or try the others in `~/.system/releases`, the newest first.

In a release, the numbers are of [its step 4](../../.agents/skills/release/SKILL.md#4-move-main-update-the-host):

- **The new release does not come up:** `system update` went back by itself, unless it was interrupted after the switch: then go back as above. Rule out [a slow start](when-something-fails.md), do steps 6 to 9 and report the reason it printed.
- **It misbehaves:** do step 3 with every Schedule set aside, wait for `works.running` 0 and go back as above. Once the Host is `ready` with that `root`, do steps 6 to 9, the Schedules before the timer.

After any failure but a store that cannot be read, restore nothing: report the reason.

### Go back with a backup

Only when the older release does not come up because it [cannot read the store](what-closes-the-way-back.md#records-in-the-store). **You give up every Work that came after the backup**, which must be one that release made or reads. Submit nothing until the last step is done.

1. Stop [what submits](move-the-host.md#empty-and-stop-the-old-host), then [the Host and the backup timer](restore-a-backup.md#1-stop-the-host).
2. `system update --to <commit>`.
3. [Restore](restore-a-backup.md#2-move-aside-and-copy) `before-update/<time>`. The logins stay in the home.
4. Put back from `<Host home>-replaced/<set aside>` the notes, with this block, `reports.yml` and, by hand, the later settings that do not close the way back. Never `schedules/`. **Then [set the Schedules aside](move-the-host.md#empty-and-stop-the-old-host)**: one whose time has passed fires at the start.

   ```sh
   home=$(CDPATH= cd -- "${SYSTEM_HOME:-$HOME/.system}" && pwd) &&
   aside=$home-replaced/'<set aside>' && [ -d "$aside/projects" ] &&
   { [ ! -e "$home/projects" ] || mv "$home/projects" "$aside/projects-of-the-backup"; } &&
   cp -a "$aside/projects" "$home/"
   ```

5. [Start](restore-a-backup.md#4-before-the-first-start). `root` in the status must end in `<commit>`.
6. [Move the other machines](#move-the-other-machines), connect the `system` MCP server again in each open session, put the Schedules back, then start what submits. A Schedule can [stand still](../../packages/host/docs/backup.md#a-schedule-that-stands-still).

## Move the other machines

After each update, and after going back, move the checkout of System on each machine that runs [Checks](../../packages/verification/docs/other-machines.md), [Attempts](../../packages/runtime/docs/other-machines.md) or [website turns](../../packages/website/docs/other-machine.md) to the release the Host now runs, while no Attempt runs there:

```sh
ssh <ssh> 'cd <checkout> && git fetch --quiet origin && git checkout --quiet --detach <commit> && PATH=<directory of its node and corepack>:$PATH corepack pnpm install --frozen-lockfile'
```

Where `install.sh` set the machine up, run [it](../../packages/verification/docs/other-machines.md#set-up-a-machine) there again with `--to <commit>` instead. Leave its `~/.system-workers` as it is. Until then the old code runs there, or website turns fail.
