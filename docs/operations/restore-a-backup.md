---
summary: How to put a backup back into a Host home, on the same or another machine
covers: [packages/host/src/backup.ts]
related: ["[[docs/operations/recovery-and-releases]]", "[[docs/operations/move-the-host]]", "[[docs/operations/setup]]", "[[packages/host/README]]"]
---
# Restore a backup

**First:** a backup. `system backup` (from a checkout, `pnpm host backup`) makes one directory for one moment, opened and checked before it gets its name ([what it does](../../packages/host/README.md#backup); [run it every day](setup.md#back-up-every-day)).

- A copy on the same disk does not survive the loss of that disk. `--to <directory>` names another one, a directory of yours in which nobody else may write.
- It holds **no login**: neither `.credentials.yaml` nor `accounts/` ([what counts as a login, and what is not recognised](../../packages/host/README.md#backup)).
- It does not hold the repositories, so a branch the Host never pushed lives only in its repository.
- The release that restores it must be the one that made it, which `release` in its `backup.json` names, or a newer one.

## 1. Stop the Host

On a new machine, first [install the Host](setup.md#install-the-host), with the repositories of the approved workspaces at the paths the settings name.

- **Linux:** `systemctl --user stop system-host`, and `systemctl --user stop system-backup.timer`, so that it prunes no backup meanwhile.
- **Mac:** `launchctl bootout` can return while the Host still ends. Run this block, and begin step 2 only after it says that the job is gone:

   ```sh
   (
     sudo launchctl bootout system/system-host
     tries=0
     while launchctl print system/system-host >/dev/null 2>&1; do
       tries=$((tries + 1))
       [ "$tries" -le 60 ] || { echo 'system-host is still loaded after a minute: do not begin step 2' >&2; exit 1; }
       sleep 1
     done
     echo 'the job system-host is gone'
   )
   ```

  Stop the backup [job](setup.md#on-macos) too, with `sudo launchctl bootout system/system-backup`, which fails when none is loaded. Do not restart the Mac before step 5: its next start loads both jobs again.
- **Into another home:** stop the Host of the old one too. [Only one may serve the store](move-the-host.md).

## 2. Move aside and copy

**Never leave an old `state.sqlite-wal` or `state.sqlite-shm` beside a restored store.** Run this whole block with the name of the backup's directory for `<time>`, inside the quotes. It sets the old files aside in a directory named by the time, then copies the backup into the home. The backup stays whole.

```sh
(
  home=$(CDPATH= cd -- "${SYSTEM_HOME:-$HOME/.system}" && pwd) || { echo "no Host home there; nothing was moved" >&2; exit 1; }
  backup=$home-backups/'<time>'
  [ -f "$backup/backup.json" ] && [ -f "$backup/state.sqlite" ] || { echo "no backup in $backup; nothing was moved" >&2; exit 1; }
  old=$home-replaced/$(date -u +%Y-%m-%dT%H-%M-%SZ)
  cd "$home" && mkdir -p -m 700 "$home-replaced" && mkdir -m 700 "$old" &&
  for f in state.sqlite state.sqlite-wal state.sqlite-shm attachments cordis.patch.yml projects reports.yml schedules; do
    if [ -e "$f" ] || [ -L "$f" ]; then
      mv "$f" "$old"/ || exit 1
    fi
  done &&
  cp -a "$backup"/. "$home"/ &&
  rm "$home/backup.json"
)
```

- **It looks in `<Host home>-backups/` alone.** First copy a backup made elsewhere with `--to`, or one of another home, whole into that directory (`mkdir -p -m 700` it, then `cp -a`).
- **It stops before copying** when making the directory or moving any file fails. If it was interrupted, run it again before the Host is started: what it set aside is then in two directories.
- **The backup has no `reports.yml`**, such as one an earlier release made: the home is then without the one that was set aside. To keep those settings, copy it back from the new directory in `<Host home>-replaced/` (`~/.system-replaced/` by default).

## 3. Sign in again

Do this for every Account the settings list and whose login is not in the home any more ([Add an Account](setup.md#add-an-account)):

- each Claude Code token (`claude setup-token`) and each website token or cookie into `.credentials.yaml`;
- each Codex login into its directory under `accounts/`;
- on a new machine also `gh`, and `claude` when the Host runs on your own login.

## 4. Before the first start

A Host continues the unfinished Works of its store, and the store does not know what happened after the backup.

- **A branch or pull request made since then exists outside.** Reconcile it before anything is repeated. A continued development Work whose own branch was made since ends `failed` before a Worker starts, or at integration when the branch appears later. The branch is not moved, and the reason names it and its commit. Use the result there, or send the Task again with another `--key`: the same key finds the failed Work.
- **A Task sent again under the key of a Work the backup does not hold** gets that Work's ID. Its branch may be there too, and it ends the same way.
- **Attempts on [another machine](../../packages/runtime/README.md#where-an-attempt-runs).** A backup holds no `elsewhere/`, the files that name them. The Host takes such an Attempt for one of its own, and its step can begin again while the first still runs there. A restore into the same home leaves the directory as it is; for another home, bring it from the old one if you can. Either way, see on that machine that no Attempt runs there: the store does not know one that began after the backup.

To read the records first with no Worker able to run, [open a copy of the store](open-a-copy-of-the-store.md), on a second copy.

## 5. Start and look

1. Start the Host: `systemctl --user start system-host`, on a Mac `sudo launchctl bootstrap system /Library/LaunchDaemons/system-host.plist`.
2. `system host status` is `ready`, and `system work list` names the Works. Until the Host listens, which can take a minute or longer, they answer `not connected`: ask again.
3. `ready` does not show a missing login. `system worker list` says `signed-out` for its Account only once the Host has asked it, as for a step.
4. Start the timer again: `systemctl --user start system-backup.timer`, on a Mac that has its list `sudo launchctl bootstrap system /Library/LaunchDaemons/system-backup.plist`.

**Schedules.** One whose `reason` in the status names a key already admitted for a different request [stands still until you act](../../packages/host/README.md#a-schedule-that-stands-still-after-a-restore). Any other counts on from the backup, so its next Firings get the Work IDs of those made after the backup. The [`reports` command](../../packages/reports/README.md#what-it-writes) and a [Round](follow-a-round.md) take a result whose Work ID is already there (on a Round, with the same version of `research`) for delivered. Read the new answer with `system research show --work <id>`.
