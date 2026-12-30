---
summary: How to move an installed Host to a newer or an earlier release, what closes the way back, and how to go back with a backup
covers: [packages/host/src/release.ts]
---
# Update and go back

`system update` moves an [installed Host](install.md) to another release and never reads or rewrites the store or the unit file.

## Update

1. Note the release that runs, `root` of `system host status`: it is the way back.
2. Submit nothing, and see that no Schedule does, until the update is done: the backup below is the only way back once the new release wrote a record that the older one [cannot read](#what-closes-the-way-back).
3. At `works.running` 0, with `SYSTEM_HOME` set for another home than `~/.system`:

   ```sh
   # Where a restore looks, and apart from the daily backups, which are pruned:
   home=$(CDPATH= cd -- "${SYSTEM_HOME:-$HOME/.system}" && pwd)
   # To the head of origin/main; `update --to <commit or branch>` names another release:
   system backup --to "$home/backups/before-update" && system update
   ```

   When the backup is refused as inside the Host home, name `"$home-backups/before-update"`.

**It worked** when `system host status` is `ready` and its `root` ends in the `release` that the update printed. Restart a Host without a `system-host` unit or job yourself. Else see [When something fails](when-something-fails.md#an-update).

The update boots the new release once on a copy of your settings, waits until no Work is unfinished, **without limit or a way to force it**, then switches `current` and restarts the Host. When the Host does not come up within five minutes, it goes back by itself; **interrupted after the switch, neither it nor the next run does**. It keeps this release and the one before.

## What closes the way back

An update converts no store: go back no further than a release that reads what the store holds. `git grep <name> <release>` shows what one knows.

- **Records.** A release whose `record.ts` names `storedRecordSchema` keeps an unknown field of a Work record; an older one refuses the record. Every release refuses an unknown event type, an unknown value of a known field, a missing required field, and an Artifact record with an unknown field, also when the Works have ended. The boot trial does not catch it: the Host exits 1 and logs `does not match its schema`. An update that restarted nothing does not go back.
- **Settings.** A row refuses a setting or value it does not know, such as a list in `accounts[].machine` or `reports: 1`. **Add one that only the newer release knows after the update, and take it out before going back**: added before, it also breaks the automatic way back.
- **Works of [`operations`](judge-a-running-system.md)**, for a release without `packages/work/workflows/operations.yml`, which calls it `engineering`. Let them end before updating from such a release or going back to one, and first name both `engineering.report` and `operations.report` in the [`capabilities`](add-an-account.md#choose-which-steps-it-takes) of each Account that writes its report.
- **An older release that lacks one of these.** First let `elsewhere/` in the Host home be empty, or a step runs twice; revoke a device's SSH key whose mode it does not know; turn off a proxy to a dashboard it lacks; and take `found` out of each `TODO.yml`, once what writes it is stopped.
- **A backup after `research.clean`**, on a release without it: `pnpm --silent host backup` with the same `--to`, in a checkout of the newer one.

## Go back

First take out those settings and let those Works end. Make no new backup: it could remove the one from before the update. While the Host answers, `system update --to <commit>` is enough. When it does not, stop it first, or the update changes nothing ([on a Mac](install-on-macos.md#run-it)):

```sh
systemctl --user stop system-host
system update --to <commit>    # `no Host answers` and `"restarted":false` are expected
systemctl --user start system-host
```

`<commit>` is the release you noted, else `release` in that backup's `backup.json`, or the newest other one of `~/.system/releases`. After a release, follow [its steps](../../.agents/skills/release/SKILL.md#6-go-back).

### Go back with a backup

Only when the older release does not come up because it cannot read the store. **You give up every Work that came after the backup**, which must be one that release made or reads. Submit nothing until the last step is done.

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

After each update, and after going back, move the checkout on each machine that runs Checks, Attempts or website turns to the Host's release, once no Attempt runs there.

```sh
ssh <ssh> 'cd <checkout> && git fetch --quiet origin && git checkout --quiet --detach <commit> && PATH=<directory of its node and corepack>:$PATH corepack pnpm install --frozen-lockfile'
```

Where `install.sh` set the machine up, run [it](../../packages/verification/docs/other-machines.md#set-up-a-machine) there again with `--to <commit>` instead. Leave its `~/.system-workers` as it is.
