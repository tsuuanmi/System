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

**It worked** when `system host status` is `ready` and its `root` ends in the `release` that the update printed. Restart a Host without a `system-host` unit or job yourself. Else see [When something fails](when-something-fails.md#an-update).

The update boots the new release once on a copy of your settings, waits until no Work is unfinished, **without limit or a way to force it**, then switches `current` and restarts the Host. When the Host does not come up within five minutes, it goes back by itself; **interrupted after the switch, neither it nor the next run does**. It keeps this release and the one before.

The Host reads the hand-over note of a Project only as `handoff.md`: directly after the update, rename each `projects/<name>/HANDOFF.md` in the Host home to it. Before going back to a release that reads `HANDOFF.md`, rename it back.

## What closes the way back

An older release must read what the store holds. **Go back no further than release `b1704367`.**

- **Records.** A release passes over an unknown field of a Work record and keeps it at its next write, so what it must not pass over gets a new event type. It refuses an unknown event type, an unknown value of a known field, a missing required field, and an Artifact record with an unknown field, also when the Works have ended. The boot trial does not catch it: the Host exits 1 and logs `does not match its schema`. An update that restarted nothing does not go back. A release without `packages/host/src/tasks.ts` does not show the work lists. **One without the operation `todo.ask` does not become ready with a store in which the operator was ever asked with it**: only [the backup](restore-a-backup.md) from before leads back then. The same holds for one that does not know `waits_for`, `waits_until` and `release` once an item was given one of them.
- **Settings.** A row refuses a setting or value it does not know. **Add one that only the newer release knows after the update, and take it out before going back**: added before, it also breaks the automatic way back.
- **Works of [`operations`](judge-a-running-system.md)**, which release `b1704367` calls `engineering`. Let them end before updating from it or going back to it, and first name both `engineering.report` and `operations.report` in the [`capabilities`](add-an-account.md#choose-which-steps-it-takes) of each Account that writes its report.
- **The merge program** of release `b1704367` ignores the label `hold`, and leaves drafts alone: make what you hold back a draft.

## Go back

First take out those settings and let those Works end. Make no new backup: it could remove the one from before the update. While the Host answers, `system update --to <commit>` is enough. When it does not, stop it first, or the update changes nothing ([on a Mac](install-on-macos.md#run-it)):

```sh
systemctl --user stop system-host
system update --to <commit>    # `no Host answers` and `"restarted":false` are expected
systemctl --user start system-host
```

`<commit>` is the release you noted, else `release` in that backup's `backup.json`, or the newest other one of `~/.system/releases`. After a release, follow [its steps](../../.agents/skills/release/SKILL.md#6-go-back).

### Go back with a backup

Only when the older release does not come up because it cannot read the store. **You give up every Work and every change of a work list that came after the backup**, which must be one that release made or reads. Submit nothing until the last step is done.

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
6. [Move the other machines](#move-the-other-machines), connect the `system` MCP server again in an open session [that needs it](../../packages/mcp/docs/connect-a-client.md#after-an-update), put the Schedules back, then start what submits. A Schedule can [stand still](../../packages/host/docs/backup.md#a-schedule-that-stands-still).

## Move the other machines

After each update, and after going back, move the checkout on each machine that runs Checks, Attempts or website turns to the Host's release, once no Attempt runs there.

```sh
ssh <ssh> 'cd <checkout> && git fetch --quiet origin && git checkout --quiet --detach <commit> && PATH=<directory of its node and corepack>:$PATH corepack pnpm install --frozen-lockfile'
```

Where `install.sh` set the machine up, run [it](../../packages/verification/docs/other-machines.md#set-up-a-machine) there again with `--to <commit>` instead. Leave its `~/.system-workers` as it is.
