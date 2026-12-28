---
summary: How launchd keeps a Host on a Mac - load its job, judge the property list, run it and change it
covers: [install.sh, packages/host/src/unit.ts]
related: ["[[docs/operations/install]]", "[[docs/operations/run-the-host]]", "[[docs/operations/back-up-on-macos]]", "[[docs/operations/add-a-machine]]"]
---
# The Host on macOS

A Host on macOS is a trial, not supported: [what was tried, and what was not](add-a-machine.md#what-has-been-tried). launchd keeps it by the job `system-host`. [The job, and how to install it by hand](../../packages/host/README.md#under-launchd-on-macos).

**Pasting a block.** The interactive zsh of macOS takes a `#` that begins a line for a command and prints `command not found: #`. The lines after it run. `setopt interactive_comments` first avoids it (seen on macOS 27).

## Install

Run [`install.sh`](install.md#with-one-command). It writes the property list to `system-host.plist` in the Host home and asks to run the `sudo` commands that load it. These show a copy in `/var/root` that only root can change, and after your `y` put it in `/Library/LaunchDaemons` and load it. They replace no list that is there, and refuse one whose `UserName` is missing, is root or is no account: launchd would run it as root or not at all.

Without a terminal, on another answer or when `sudo` fails, as for an account that may not use it, the script stops and names what is left in one line. An administrator runs that line from any account and directory. Then run `install.sh` again: it waits for the Host and prints what is left for you.

## What to look for in a property list

The account the Host runs as, and what its Workers run, can change a list in the Host home at any time. So judge the copy that the commands show, not the file. The question names the account that they read: go by that name, as a key with line breaks can draw a `UserName` line of its own. Type `y` only when:

- **The name in the question** is the account the Host runs as. The commands do not refuse another person's account, nor the number of an account written as a string, with which launchd did not run the job (macOS 15 and 26).
- **`ProgramArguments`** starts programs of that Host: for `system-host` a Node and `current/packages/host/bin/host.ts` in the Host home, for `system-backup` `bin/system` there with `backup`.
- **`StandardOutPath` and `StandardErrorPath`** are in `logs/` of the Host home.
- **`EnvironmentVariables`**, only in the list of `system-host`, holds `PATH` and `SYSTEM_HOME`, the Host home.
- **No other key** is there than those of the [Host's list](../../packages/host/README.md#under-launchd-on-macos) or the [backup's](back-up-on-macos.md), such as a `GroupName`.

Answer `n` to a list with a `^[`, which is a control character, or with a key or value over several lines, and scroll back to the `{` that begins a long one. A letter that is not ASCII may show as `M-CM-)` or alike. Do this for one Host at a time: a second run makes the same copy anew.

The programs stay files of that account, which it can change later. They run with its rights, not with root's.

## Run it

| To | Do |
| --- | --- |
| Update, or go back | `system update`, as [on Linux](update.md), without root. While the Host serves, the job must be loaded |
| See why it does not answer | `launchctl print system/system-host` fails when the job is not loaded. The output of the Host is in `logs/` of the Host home |
| Stop | `sudo launchctl bootout system/system-host`. The next start of the Mac loads the job again while its list is there |
| Start | `sudo launchctl bootstrap system /Library/LaunchDaemons/system-host.plist` |
| Change the list, as for another `PATH` | [Write it again](#write-the-property-list-again) |
| Remove | Stop, then `sudo rm /Library/LaunchDaemons/system-host.plist`. The [daily backup](back-up-on-macos.md) is a job of its own. The install in the Host home is [the same as on Linux](run-the-host.md) |

## Write the property list again

A new Node [goes into the launcher first](run-the-host.md#write-the-unit-again). There are two blocks because a [dedicated account](add-a-machine.md#2-make-the-account) has no `sudo`.

**1. As the user the Host is for**, in a shell whose `PATH` finds `claude`, `git` and Node 24. This changes nothing for the Host, and prints the full path of the list:

```sh
(
  set -e
  home=${SYSTEM_HOME:-$HOME/.system}
  list=$home/system-host.plist
  "$home/bin/system" unit > "$list"
  tail -n 1 "$list" | grep -qx '</plist>' || { echo 'the property list was not written whole; nothing was changed' >&2; exit 1; }
  echo "$list"
)
```

**2. As an administrator**, from any account and directory, with no Work running and with that path between the quotes of `list=`. The block shows a copy that only root can change and asks: [what to look for](#what-to-look-for-in-a-property-list). After a `y` it stops the Host, puts the copy in place and loads it. In every other case it stops and replaces nothing. It waits up to a minute for the Host to end:

```sh
(
  set -e
  list='<the path that the first block printed>'
  copy=/var/root/system-host.plist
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
  if launchctl print system/system-host >/dev/null 2>&1; then sudo launchctl bootout system/system-host || true; fi
  tries=0
  while launchctl print system/system-host >/dev/null 2>&1; do
    tries=$((tries + 1))
    [ "$tries" -le 60 ] || { echo 'the job is still loaded; the property list was not replaced' >&2; exit 1; }
    sleep 1
  done
  sudo mv "$copy" /Library/LaunchDaemons/system-host.plist
  sudo launchctl bootstrap system /Library/LaunchDaemons/system-host.plist
  sudo rm "$list"
)
```

It worked when `system host status` answers. When only the last `launchctl bootstrap` fails, the new list is in place and the Host stays stopped: mend what it named, then start the Host as in the table.
