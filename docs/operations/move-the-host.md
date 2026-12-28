---
summary: How to move the Host with its store to another machine, and how to give the move up
related: ["[[docs/operations/restore-a-backup]]", "[[docs/operations/setup]]", "[[docs/operations/add-a-machine]]"]
---
# Move the Host to another machine

A move is a [restore](restore-a-backup.md) on the new machine. **Only one Host may serve the store.** The [Host's lock](../../packages/host/src/lock.ts) holds within one machine only: two copies would each continue the Works and fire the Schedules.

**First, on the new machine:** the [prerequisites](setup.md#prerequisites), the [Host](setup.md#install-the-host), and the old one's time zone, in which a Schedule's `at` is read. It must run the old Host's release or a newer one. Compare `root` in both `system host status` (it ends in `releases/<commit>`); `system update --to <commit>` installs the same one.

## Empty and stop the old Host

1. **Stop the timers that submit**, such as the [reports one](../../packages/reports/README.md#run-it): `systemctl --user disable --now system-reports.timer`, then `systemctl --user stop system-reports.service` ends a run still going. From here on, neither you nor a session submits anything.
2. **Set the Schedules aside.** In `~/.system/cordis.patch.yml`, comment out the `schedules` list of the `schedule` row and write `schedules: []`; the comment goes into the backup. The Host applies this live: go on once `schedules` in `system host status` is empty and no `settings.reason` refuses the edit. A [run of a finding](setup.md#carry-findings-through-as-runs) submits by itself too: see that none does.
3. **Let the Works end.** Wait for `works.running` 0 in the status, which counts publication tries in flight. `system work list` is not enough.
4. **Stop the Host and its backup timer** for good:
   - Linux: `systemctl --user disable --now system-host system-backup.timer`.
   - Mac: `sudo launchctl bootout system/system-host`, then `sudo rm /Library/LaunchDaemons/system-host.plist`. While that list is there, the next start of the Mac [loads the job again](setup.md#the-host-on-macos). The same for the [backup job](setup.md#on-macos): `sudo launchctl bootout system/system-backup`, then `sudo rm /Library/LaunchDaemons/system-backup.plist`.
5. **Take the last backup** with `system backup`, and bring it to `~/.system-backups/` on the new machine.

## Fill and start the new one

6. **Bring by hand** what [a backup does not hold](../../packages/host/README.md#backup): your units and timers, and anything else you put in the home. Copy the repositories to the **same paths**: Works and the settings name absolute paths. The settings also name Accounts' commands (`command`, such as a Muse Account's `muse-cli`) and may open directories to Checks (`readable`, `writable`). Have each at its path, or correct it in `cordis.patch.yml` after step 7, which restores that file, and before the start.
7. **Restore** with [steps 1 to 3](restore-a-backup.md#1-stop-the-host), signing in to every Account again.
8. **Size it.** `slots` and `checks` on the `work` row ([config](../../packages/work/README.md#config)) are 1 each by default. Allow about 8 threads and 4 GB of memory for each Check of this repository. On a 16-thread Linux workstation (2026-12-23, commit `32dd0cb`) one took 210 s on 4 threads, 130 s on 8, 127 s on 12, and two at once on 12 took 168 s each.
9. **Start** with [steps 4 and 5](restore-a-backup.md#4-before-the-first-start), and set up the [backup timer](setup.md#back-up-every-day) and your other timers.
10. **Put the Schedules back**, last. In the new Host's `cordis.patch.yml`, replace `schedules: []` with the commented list, uncommented. Two `schedules` keys are refused, and a stopped Host would not boot.

It worked when `schedules` in `system host status` names them and no `settings.reason` refuses the edit. A Schedule whose time has passed fires once.

## Give the move up

**Do this only before the new Host has carried Works.** The old store does not know them: going back would lose or repeat them.

1. Stop and disable the new Host and its timers, as in step 4.
2. On the old one, replace `schedules: []` with the commented list, as in step 10.
3. Run `systemctl --user enable --now` on `system-host`, `system-backup.timer` and each other timer you disabled. On a Mac [write the property list again](setup.md#write-the-property-list-again) for the Host, and [write and load the backup job's list](setup.md#on-macos).
4. Check the status, as after step 10.

## What has been tried

As of 2026-12-23:

- **Tried**, on a second Linux machine with stand-in Workers: a Host killed while busy and started again, and a backup and its restore there, with ended Works and Artifacts unchanged. Development Works running in the backup failed, because their branch was made after it: hence [step 4 of a restore](restore-a-backup.md#4-before-the-first-start).
- **Not tried:** moving a store in real use between machines, and signing in again on the new machine.
- **Not tried: moving to a Mac.** A Host on macOS is a trial, not supported; [what has been tried there](add-a-machine.md#what-has-been-tried).
