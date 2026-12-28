---
summary: How to copy what the Host knows every day with a systemd timer, and see whether the last backup failed
covers: [packages/host/src/backup.ts]
related: ["[[docs/operations/back-up-on-macos]]", "[[docs/operations/recovery-and-releases]]", "[[docs/operations/keep-the-host-home-in-git]]"]
---
# Back up every day

`system backup` copies what the Host knows into a new directory of `~/.system-backups` and keeps the newest 7. The Host goes on serving. [What the copy holds](../../packages/host/README.md#backup) and [how to restore one](recovery-and-releases.md#back-up-and-restore) have their own places. **It holds no login.**

**A copy on the same disk does not survive the loss of that disk.** Add `--to <directory>` on another one: a directory of yours in which nobody else may write ([what is refused](../../packages/host/README.md#backup)). `--keep <n>` keeps another number.

**Give each Host a directory of its own there.** Where two machines back up into one, each can remove a copy that the other is making. A backup names its home by the path alone, so with homes of one path each also prunes the other's backups.

## A timer on Linux

On a Mac, launchd does it: [Back up a Mac every day](back-up-on-macos.md). You need an [installed Host](install.md) that has served.

1. Write `~/.config/systemd/user/system-backup.service`. Your `--to` and `--keep` go on the `ExecStart` line. So does the full path of a Host home other than `~/.system`, since a unit does not see your shell's `SYSTEM_HOME`:

   ```ini
   [Unit]
   Description=Back up the System Host home

   [Service]
   Type=oneshot
   ExecStart=%h/.system/bin/system backup
   ```

2. Write `~/.config/systemd/user/system-backup.timer`. `Persistent=true` makes up a day the machine was off:

   ```ini
   [Unit]
   Description=Back up the System Host home every day

   [Timer]
   OnCalendar=daily
   Persistent=true

   [Install]
   WantedBy=timers.target
   ```

3. Enable it and run one backup now:

   ```sh
   systemctl --user daemon-reload
   systemctl --user enable --now system-backup.timer
   systemctl --user start system-backup.service
   journalctl --user -u system-backup -n 20
   systemctl --user list-timers system-backup.timer
   ```

`loginctl enable-linger`, as for the [Host's unit](install.md#by-hand), lets it run without a login.

**It worked** when the log has a line of JSON with the `path` of the backup and the counts of `works` and `artifacts`. A backup that failed leaves the unit `failed` (`systemctl --user status system-backup`) and every older copy in place.
