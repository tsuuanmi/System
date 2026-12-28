---
summary: How to have launchd back up a Host on a Mac every day, mend a job that did not load, and read its result
related: ["[[docs/operations/back-up]]", "[[docs/operations/install-on-macos]]"]
---
# Back up a Mac every day

The LaunchDaemon `system-backup` runs [`system backup`](back-up.md) every day at midnight, without a login. launchd runs a time that the Mac slept through after it wakes, and does not make up one missed while the Mac was off. [What was tried on a Mac, and what was not](add-a-machine.md#what-has-been-tried).

## 1. Write the property list

As the user the Host is for. The block prints the full path of the list:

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

For your `--to` or `--keep`, add each word as a `<string>` line of its own after `backup` before you paste the block, with a full path. In such a word write `&amp;`, `&lt;` and `&gt;` for `&`, `<` and `>`, and put a `\` before each `$`, backquote and `\`: the block is XML, and the shell expands what is in it.

## 2. Load it

An administrator does this from any account and directory, with that path between the quotes of `list=`. The block shows a copy that only root can change and asks: [what to look for](install-on-macos.md#what-to-look-for-in-a-property-list). Only after a `y` does it put the copy in its place and load it. It replaces no list that is there, also not one that came during the look:

```sh
(
  set -e
  list='<the path that the block printed>'
  [ ! -e /Library/LaunchDaemons/system-backup.plist ] || { echo 'a system-backup.plist is there already: it was not replaced' >&2; exit 1; }
  copy=/var/root/system-backup.plist
  sudo install -o root -g wheel -m 0644 "$list" "$copy"
  sudo /bin/chmod -N "$copy"
  sudo tail -n 1 "$copy" | grep -qx '</plist>' || { echo 'the property list is not whole or cannot be read; nothing was changed' >&2; exit 1; }
  (set -o pipefail; sudo plutil -p "$copy" | cat -v)
  user=$(sudo plutil -extract UserName raw -expect string "$copy") || user=
  [ "0$(id -u -- "$user" 2>/dev/null)" -gt 0 ] || { echo 'its UserName names no ordinary account; nothing was changed' >&2; exit 1; }
  printf 'Load exactly this list, which runs as %s? Type y: ' "$user"
  answer=
  read -r answer || :
  [ "$answer" = y ] || [ "$answer" = Y ] || { echo 'the answer was not y; nothing was changed' >&2; exit 1; }
  [ ! -e /Library/LaunchDaemons/system-backup.plist ] || { echo 'a system-backup.plist came there meanwhile: it was not replaced' >&2; exit 1; }
  sudo mv "$copy" /Library/LaunchDaemons/system-backup.plist
  sudo launchctl bootstrap system /Library/LaunchDaemons/system-backup.plist
  sudo rm "$list"
)
```

## When the block failed

Mend what the failed command named, such as a full disk, and go on by what is there:

- **It says that a list is there**, or its `bootstrap` line failed. A job that `launchctl print system/system-backup` finds is not always from that list: one loaded from an earlier list since removed runs on until it is unloaded. You are done only when you know that the job was loaded from the list that is there, and that it is the one you want. Otherwise unload the job if it is found (`sudo launchctl bootout system/system-backup`), remove the list (`sudo rm /Library/LaunchDaemons/system-backup.plist`) and run the block again.
- **It stopped before that**, as when `install` failed, the list was refused or you did not type `y`: nothing was put in place. Run the block again; it makes the copy in `/var/root` anew.

The block removes the list at its `list=` only at its end. When that is gone or not whole, run the first block again.

## Run it

| To | Do |
| --- | --- |
| Run one backup now | `sudo launchctl kickstart system/system-backup`. It returns before the backup ends |
| See whether the last one failed | `launchctl print system/system-backup`: `last exit code` is 0 after a backup that was made. Another number means that it failed, and every older copy is in place; `logs/backup.err.log` in the Host home has the reason |
| See whether it is still running | The same command: `state = running` |
| Read its line of JSON | As the user the Host is for, with `SYSTEM_HOME` set when the Host home is another: `tail -n 1 "${SYSTEM_HOME:-$HOME/.system}/logs/backup.out.log"`. A backup that failed writes no line there, so this can be the line of an older one: first see that the last one did not fail, and compare the time in its `path`, which is in UTC |
| Remove it, also before you write a changed list | `sudo launchctl bootout system/system-backup`, then `sudo rm /Library/LaunchDaemons/system-backup.plist`. The copies stay |
