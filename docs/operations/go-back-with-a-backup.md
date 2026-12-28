---
summary: How to go back to a release that cannot read the store, by restoring a backup it can read
related: ["[[docs/operations/what-closes-the-way-back]]", "[[docs/operations/recovery-and-releases]]", "[[docs/operations/back-up]]", "[[docs/operations/update]]"]
---
# Go back with a backup

Only when the older release, `<commit>` below, does not come up because it cannot read the store, as the Host's log says (`journalctl --user -u system-host`). A release that reads the store needs no restore.

**You give up every Work that came after the backup**, which must be one that the older release made or reads. The settings with the Schedules, the notes with the work list, and the Questions go back to that backup too, being [in it](../../packages/host/docs/backup.md). Copy nothing away first: step 3 sets the later ones aside, and steps 4 and 6 put them back.

Submit nothing until the last step is done. The steps of a restore are those of [Back up and restore](restore-a-backup.md); set `SYSTEM_HOME` first when the Host home is not `~/.system`. A Host that the unit `system-host` does not run is stopped and started the way it was started, and its log is where that way writes it: on a Mac, see [its table](install-on-macos.md#run-it).

1. **Stop what submits**: each timer or program of yours, as in [step 1 of a move](move-the-host.md#empty-and-stop-the-old-host). It stays off until step 6. Then stop the Host and the backup timer, as in step 1 of a restore.
2. **Switch the release**: `system update --to <commit>`. With no Host serving, it only switches `current`.
3. **Move the store aside and copy the backup**, with the block in step 2 of a restore. For the backup made before an update, `<time>` there is `before-update/<time>`. The logins stay in the home, so there is nothing to sign in to.
4. **Put back what came after the backup**, from the directory that the block made in `<Host home>-replaced` (`~/.system-replaced` by default), `<set aside>` below:
   - The notes, the work list and the Questions, all in `projects/`. The notes then name Works that the store no longer has.

     ```sh
     (
       home=$(CDPATH= cd -- "${SYSTEM_HOME:-$HOME/.system}" && pwd) || { echo "no Host home there; nothing was moved" >&2; exit 1; }
       aside=$home-replaced/'<set aside>'
       [ -d "$aside/projects" ] || { echo "no projects in $aside; nothing was moved" >&2; exit 1; }
       if [ -e "$home/projects" ]; then mv "$home/projects" "$aside/projects-of-the-backup" || exit 1; fi
       cp -a "$aside/projects" "$home/"
     )
     ```

   - The later settings in `cordis.patch.yml`, by hand, without those that [close the way back](what-closes-the-way-back.md#settings-to-take-out-first), and `reports.yml`, copied over the one of the backup where it holds one.
   - Not `schedules/`: that state belongs to the store it was written with.
   - **Then set the Schedules aside** in the `cordis.patch.yml` that is in the home now, as in [step 2 of a move](move-the-host.md#empty-and-stop-the-old-host), until step 6: the file has active ones, and one whose time has passed would fire at the start.
5. **Start.** Read step 4 of a restore, on what happened outside after the backup, then start and look as in its step 5.
6. **Go on**, in this order:
   1. Move the [machines that run Checks or Attempts](update.md#move-the-other-machines) to this release.
   2. Connect the `system` MCP server again in each open session (`/mcp` in Claude Code).
   3. Put the Schedules back as the `cordis.patch.yml` in `<set aside>` lists them, in its comment where they were set aside before. Those paused or deleted on the dashboard are in `ui/`, which a restore leaves as it is.
   4. Start again what submits (`systemctl --user enable --now` on each timer you disabled in step 1), and submit again.

It worked when `system host status` is `ready`, with `<commit>` at the end of `root`.

With later Questions or settings a Schedule can [stand still after the restore](../../packages/host/docs/after-a-restore.md#a-schedule-that-stands-still): when its `reason` in `system host status` names a key already admitted for a different request, take a way out from there.
