---
summary: How to copy what the Host knows every day, on Linux or a Mac, and see whether the last backup failed
covers: [packages/host/src/backup.ts]
related: ["[[docs/operations/restore-a-backup]]"]
---
# Back up every day

`system backup` copies [what the Host knows](../../packages/host/docs/backup.md) into a new directory of `~/.system/backups`, in the Host home, and keeps the newest 7 (`--keep <n>`). The Host goes on serving. **The copy holds no login and no repository.**

**A backup inside the Host home is lost with the home**: when the home is deleted or its disk fails, both are gone. Only a copy on another disk or machine protects against that. `--to <directory>` names a directory on another disk, in which nobody else may write. **Give each Host its own**, or one can remove the backups of the other.

A backup that failed leaves every older copy in place.

## A timer on Linux

1. Write `~/.config/systemd/user/system-backup.service`. Your options, and the full path of a Host home other than `~/.system`, go on the `ExecStart` line:

   ```ini
   [Service]
   Type=oneshot
   ExecStart=%h/.system/bin/system backup
   ```

2. Write `~/.config/systemd/user/system-backup.timer`:

   ```ini
   [Timer]
   OnCalendar=daily
   Persistent=true

   [Install]
   WantedBy=timers.target
   ```

3. Enable it and run one backup now. `loginctl enable-linger` lets it run without a login.

   ```sh
   systemctl --user daemon-reload
   systemctl --user enable --now system-backup.timer
   systemctl --user start system-backup.service
   journalctl --user -u system-backup -n 20
   ```

**It worked** when the log has a line of JSON with the `path` of the backup. After a failure `systemctl --user status system-backup` says `failed`.

## A job on a Mac

The LaunchDaemon `system-backup` runs at midnight, without a login. It does not make up a time missed while the Mac was off.

1. As the user the Host is for, write the property list with the block below, which prints its path. First add each word of your `--to` or `--keep` as a `<string>` line of its own after `backup`, with a full path. Write `&amp;`, `&lt;` and `&gt;` for `&`, `<` and `>`, and a `\` before each `$`, backquote and `\`.

```sh
(
  set -e
  home=${SYSTEM_HOME:-$HOME/.system}
  list=$home/system-backup.plist
  xml=$(printf '%s\n' "$home" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g')
  mkdir -p -m 700 "$home/logs"
  cat > "$list" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>system-backup</string>
  <key>UserName</key>
  <string>$(id -un)</string>
  <key>ProgramArguments</key>
  <array>
    <string>$xml/bin/system</string>
    <string>backup</string>
  </array>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key>
    <integer>0</integer>
    <key>Minute</key>
    <integer>0</integer>
  </dict>
  <key>StandardOutPath</key>
  <string>$xml/logs/backup.out.log</string>
  <key>StandardErrorPath</key>
  <string>$xml/logs/backup.err.log</string>
</dict>
</plist>
EOF
  plutil -lint "$list"
  echo "$list"
)
```

2. As an administrator, make a copy that only root can change, and [judge it](install-on-macos.md#what-to-look-for-in-a-property-list):

   ```sh
   copy=/var/root/system-backup.plist
   sudo install -o root -g wheel -m 0644 '<path of the list>' "$copy" &&
   sudo /bin/chmod -N "$copy" && sudo plutil -lint "$copy" && sudo plutil -p "$copy" | cat -v &&
   sudo plutil -extract UserName raw -expect string "$copy"
   ```

3. Only when it is right and the last line is the Host's account, load it in the same shell. This refuses a list that would run as root, and replaces none that is there:

   ```sh
   [ "0$(id -u -- "$(sudo plutil -extract UserName raw -expect string "$copy")" 2>/dev/null)" -gt 0 ] &&
   [ ! -e /Library/LaunchDaemons/system-backup.plist ] &&
   sudo mv "$copy" /Library/LaunchDaemons/system-backup.plist &&
   sudo launchctl bootstrap system /Library/LaunchDaemons/system-backup.plist && echo loaded
   ```

Without `loaded`, mend what failed. First unload a job that `launchctl print system/system-backup` still finds, unless you know that it is the one you want: `sudo launchctl bootout system/system-backup`. When a list is there, see whose it is before you remove it, and begin again at step 2.

| To | Do |
| --- | --- |
| Run one backup now | `sudo launchctl kickstart system/system-backup` |
| See the last result | `launchctl print system/system-backup`: `last exit code` is 0 after a good one. In `logs/` of the Host home `backup.err.log` has the reason of a failure |
| Remove it, also before a changed list | `sudo launchctl bootout system/system-backup`, then `sudo rm /Library/LaunchDaemons/system-backup.plist`. The copies stay |
