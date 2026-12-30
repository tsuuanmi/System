---
summary: How to go back to a release that cannot read the store, by restoring a backup it can read
related: ["[[docs/operations/restore-a-backup]]"]
---
# Go back with a backup

Only when the older release, `<commit>` below, does not come up because [it cannot read the store](what-closes-the-way-back.md#records-in-the-store).

**You give up every Work and every change of a work list that came after the backup**, which must be one that the older release made or reads. Submit nothing until the last step is done. Set `SYSTEM_HOME` first when the Host home is not `~/.system`.

1. **Stop** what submits, as in [step 1 of a move](move-the-host.md#empty-and-stop-the-old-host), then the Host and the backup timer, as in [step 1 of a restore](restore-a-backup.md#1-stop-the-host).
2. **Switch the release**: `system update --to <commit>`.
3. **Restore** with the block in [step 2 of a restore](restore-a-backup.md#2-move-aside-and-copy). For the backup made before an update, `<time>` is `before-update/<time>`. The logins stay in the home.
4. **Put back what came after the backup**, from the directory that the block made in `<Host home>-replaced`, `<set aside>` below:
   - The notes and the Questions:

     ```sh
     home=$(CDPATH= cd -- "${SYSTEM_HOME:-$HOME/.system}" && pwd) &&
     aside=$home-replaced/'<set aside>' && [ -d "$aside/projects" ] &&
     { [ ! -e "$home/projects" ] || mv "$home/projects" "$aside/projects-of-the-backup"; } &&
     cp -a "$aside/projects" "$home/"
     ```

   - The later settings in `cordis.patch.yml`, by hand, without those that [close the way back](what-closes-the-way-back.md#settings-to-take-out-first); and `reports.yml`.
   - Not `schedules/`: that state belongs to the store it was written with.
   - **Then set the Schedules aside** in `cordis.patch.yml`, as in [step 2 of a move](move-the-host.md#empty-and-stop-the-old-host): one whose time has passed would fire at the start.
5. **Start** as in [steps 4 and 5 of a restore](restore-a-backup.md#4-before-the-first-start). `root` in the status must end in `<commit>`.
6. **Go on**, in this order: [move the other machines](update.md#move-the-other-machines); connect the `system` MCP server again in each open session; put the Schedules back as the `cordis.patch.yml` in `<set aside>` lists them; start again what submits. With later Questions or settings a Schedule can [stand still](../../packages/host/docs/backup.md#a-schedule-that-stands-still).
