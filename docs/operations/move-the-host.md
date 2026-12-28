---
summary: How to move the Host with its store to another machine, and how to give the move up
related: ["[[docs/operations/restore-a-backup]]"]
---
# Move the Host to another machine

A move is a [restore](restore-a-backup.md) on the new machine. **Only one Host may serve the store.** Nothing stops two copies from each continuing the Works and firing the Schedules.

**First, on the new machine:** the [Host](install.md), at the old Host's release or a newer one, and the old one's time zone, in which a Schedule's `at` is read.

## Empty and stop the old Host

1. **Stop the timers that submit**: `systemctl --user disable --now system-reports.timer`, `systemctl --user stop system-reports.service`, and any of your own. From here on nobody submits, a [run of a finding](give-an-account-work.md#carry-findings-through) included.
2. **Set the Schedules aside.** In `cordis.patch.yml` of the Host home, comment out the `schedules` list of the `schedule` row and write `schedules: []`. A serving Host applies this live: go on once `schedules` in `system host status` is empty and no `settings.reason` refuses the edit.
3. **Let the Works end.** Wait for `works.running` 0 in the status; `system work list` does not count publications in flight.
4. **Stop the Host and its backup** for good. Linux: `systemctl --user disable --now system-host system-backup.timer`. Mac: `sudo launchctl bootout system/system-host`, then `sudo rm /Library/LaunchDaemons/system-host.plist`, or the next start of the Mac loads it again; the same for `system-backup`.
5. **Take the last backup** with `system backup`, and bring it to `~/.system-backups/` on the new machine.

## Fill and start the new one

6. **Bring by hand** what [a backup does not hold](../../packages/host/docs/backup.md): your units and timers, and the repositories, to the **same paths**. Any other path in the settings must exist too, or be corrected between steps 7 and 9.
7. **Restore** with [steps 1 to 3](restore-a-backup.md#1-stop-the-host).
8. **Size it**: `slots` and `checks` on the [`work` row](../../packages/work/README.md#settings), 1 each by default. A Check of this repository wants 8 threads and 4 GB of memory.
9. **Start** with [steps 4 and 5](restore-a-backup.md#4-before-the-first-start), and set up the [backup](back-up.md) and your other timers.
10. **Put the Schedules back**, last: replace `schedules: []` with the commented list. With two `schedules` keys a Host does not boot. A Schedule whose time has passed fires once. See them in `system host status`.

## Give the move up

**Only before the new Host has carried Works.** Going back would lose or repeat them.

Stop and disable the new Host and its timers, as in step 4. On the old one, put the Schedules back as in step 10, and run `systemctl --user enable --now` on each unit and timer you disabled. On a Mac write and load the lists of the [Host](install-on-macos.md#write-the-property-list-again) and the [backup](back-up.md#a-job-on-a-mac) again.
