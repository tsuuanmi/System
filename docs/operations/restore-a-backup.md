---
summary: How to put a backup back into a Host home, on the same or another machine
covers: [packages/host/src/backup.ts]
related: ["[[packages/host/docs/backup]]"]
---
# Restore a backup

A [backup](back-up.md) holds **no login** and no repository: a branch the Host never pushed lives only in its repository. Restore it with the release that `release` in its `backup.json` names, or a newer one.

**When the store was lost or damaged**, restore first to an isolated environment: read records back, open the Artifacts they name, and report what is missing. An integrity check repairs nothing.

## 1. Stop the Host

On a new machine, first [install the Host](install.md), with the repositories at the paths the settings name. For another home, stop the Host of the old one too: [only one may serve the store](move-the-host.md).

- **Linux:** `systemctl --user stop system-host system-backup.timer`.
- **Mac:** begin step 2 only after `gone`. A restart of the Mac before step 5 would load both jobs again:

  ```sh
  (
    for job in system-backup system-host; do
      sudo launchctl bootout "system/$job"
      n=0
      # Only a refusal with these words, without a process, says that there is no such job.
      until told=$(sudo launchctl print "system/$job" 2>&1); case "$? $told" in *pid*) false ;; 113\ *"Could not find service \"$job\""*) ;; *) false ;; esac; do
        n=$((n + 1))
        [ "$n" -le 60 ] || { echo "$job is not known to be gone: do not begin step 2. $told" >&2; exit 1; }
        sleep 1
      done
    done
    echo gone
  )
  ```

## 2. Move aside and copy

**Never leave an old `state.sqlite-wal` or `state.sqlite-shm` beside a restored store.** Run this whole block with the name of the backup's directory for `<time>`, or its path below `backups/`, such as `before-update/<time>`. It sets the old files aside, then copies the backup:

```sh
(
  home=$(CDPATH= cd -- "${SYSTEM_HOME:-$HOME/.system}" && pwd) || exit 1
  backup=$home/backups/'<time>'
  [ -f "$backup/backup.json" ] && [ -f "$backup/state.sqlite" ] || backup=$home-backups/'<time>'
  [ -f "$backup/backup.json" ] && [ -f "$backup/state.sqlite" ] || { echo "no backup in $home/backups or $backup; nothing was moved" >&2; exit 1; }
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

- **It looks in `<Host home>/backups/`, then in `<Host home>-backups/`**, where some releases put theirs, and changes neither. First copy one from elsewhere into `<Host home>/backups/`, whole (`mkdir -p -m 700`, then `cp -a`).
- **When it was interrupted**, run it again before the Host is started. What it set aside is then in two directories.
- **When the backup has no `reports.yml`**, copy yours back from what was set aside.

## 3. Sign in again

[Sign in](add-an-account.md) every Account of the settings whose login is not in the home. On a new machine also sign in `gh`, and the CLI of a Worker that runs on your own login.

## 4. Before the first start

- **The Host continues the unfinished Works of the backup.** First reconcile each branch or pull request made since. A continued `development` Work whose branch is there ends `failed` and names it; the branch is not moved. Use that result, or send the Task again with another `--key`. A Task sent again under the key of a Work that the backup does not hold gets that Work's ID, so it can meet its branch and end the same way.
- **An Attempt on [another machine](../../packages/runtime/docs/other-machines.md#where-an-attempt-runs) can run twice**: a backup does not hold `elsewhere/`, which names them. For another home, bring that directory from the old one if you can. See on that machine that no Attempt runs there.

To read the records first, [open a copy of the store](rehearse-a-release.md#open-a-copy-of-the-store).

## 5. Start and look

1. Start the Host: `systemctl --user start system-host`. On a Mac, `sudo launchctl bootstrap system /Library/LaunchDaemons/system-host.plist`.
2. `system host status` is `ready`, and `system work list` names the Works. That can take a minute or longer.
3. `ready` does not show a missing login. `system worker list` says `signed-out` only once the Host has asked the Account.
4. **Only now start the backup**, which deletes older backups: `systemctl --user start system-backup.timer`. On a Mac, the `bootstrap` of step 1 with `system-backup.plist`.

**Schedules.** One can [stand still until you act](../../packages/host/docs/backup.md#a-schedule-that-stands-still). Any other counts on from the backup, so its next Works get the IDs of those made after it. [Reports](../../packages/reports/docs/files-it-writes.md) and [Rounds](ask-for-research.md#follow-a-round) take those for delivered: read them with `system research show --work <id>`.
