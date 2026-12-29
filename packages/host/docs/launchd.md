---
summary: How launchd keeps the Host on a Mac, and what differs there from the general pages
covers: [packages/host/src/unit.ts, packages/host/src/service.ts, packages/host/src/awake.ts]
related: ["[[packages/host/docs/run-the-host]]"]
---
# The Host under launchd

Part of [host](../README.md). On macOS `host unit` and `host update` speak to launchd, not systemd. Neither installs a job.

## Install the job

[`install.sh`](../../../docs/operations/install-on-macos.md) does this for an install. By hand, only the last two commands need root:

```sh
(
  set -e
  mkdir -p -m 700 ~/.system ~/.system/logs
  pnpm --silent host unit > system-host.plist
  tail -n 1 system-host.plist | grep -qx '</plist>' || { echo 'the property list was not written whole; nothing was installed' >&2; exit 1; }
  sudo install -o root -g wheel -m 0644 system-host.plist /Library/LaunchDaemons/system-host.plist
  sudo launchctl bootstrap system /Library/LaunchDaemons/system-host.plist
)
```

From a checkout, the job serves that checkout. With `~/.system/bin/system unit` in place of `pnpm --silent host unit` it serves the install.

- **Run `host unit` without `sudo`**: as root it prints nothing and exits 2. The job runs as the user who asked, also when nobody is logged in.
- Its output goes to `logs/` in the Host home, which must be there before the job is loaded.

## Stop it

`sudo launchctl bootout system/system-host`. After a plain SIGTERM launchd starts the Host again.

## It starts again every 5 seconds

launchd repeats every exit, also 2 (usage) and 3 (another Host serves the home). Read `logs/host.err.log`. Stop the other Host, correct the property list, or unload the job.

## An update

- A Host that runs from a release needs its job loaded and running. Otherwise the update exits 1 before it switches.
- **"Could not be confirmed on the new release"** means that launchd's last answer is unknown, not that the Host failed. If `current` names another release than the one that answers, launchd starts that one when this Host ends.

## A Mac stays awake

While `serve` runs, `caffeinate` holds off idle sleep, but not a sleep that a person asks for or a closed lid. When it fails, the Host serves all the same and says so on stderr.

## Locks

Each [lock](run-the-host.md#locks) is held on a file of the home, such as `host.lock`, which stays and blocks nothing. **Do not delete it while the lock is held**: the next process would lock a new one.
