---
summary: How launchd keeps the Host on a Mac, what an update does differently there, and how the Mac stays awake
covers: [packages/host/src/unit.ts, packages/host/src/service.ts, packages/host/src/awake.ts]
related: ["[[packages/host/docs/run-the-host]]", "[[packages/host/docs/update]]", "[[docs/operations/setup]]"]
---
# The Host under launchd

Part of [host](../README.md). Code: `src/unit.ts`, `src/service.ts`, `src/awake.ts`. On macOS `host unit` and `host update` speak to launchd in place of systemd. Neither installs anything or asks for root. What has been tried on a Mac: [Add another machine](../../../docs/operations/add-a-machine.md).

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

The block stops at the first command that fails. Run from a checkout, the job serves that checkout. With `~/.system/bin/system unit` in place of `pnpm --silent host unit` it serves the install.

- It is a LaunchDaemon, because a LaunchAgent starts only when the person logs in. It runs as the user who asked. **Run `host unit` without `sudo`**: as root it prints nothing and exits 2.
- Output goes to `logs/host.out.log` and `logs/host.err.log` in the Host home. The directory must be there before the job is loaded.

The list has these keys and no other: `Label`, `UserName`, `ProgramArguments`, `EnvironmentVariables`, `RunAtLoad` and `KeepAlive` (true), `ExitTimeOut` (30), `ThrottleInterval` (5), `StandardOutPath` and `StandardErrorPath`.

## Stop it

`sudo launchctl bootout system/system-host`. After a plain SIGTERM launchd starts the Host again.

## It starts again every 5 seconds

launchd cannot except exit 2 (usage) and 3 (another Host serves the home), as the unit of systemd does. `logs/host.err.log` then gains the same lines each time, and `launchctl print system/system-host` shows no lasting `pid`. Stop the other Host, correct the property list, or unload the job.

## An update

| Part | Under launchd |
| --- | --- |
| Which process is the Host | The line `pid = <n>` of `launchctl print system/system-host`. Apple does not promise that output |
| No such line, or the command fails | Unknown, not "no process": the update exits 1 before it waits or switches. So a Host that runs from a release needs its job loaded and running |
| Restart | Without root: SIGTERM to the Host, SIGKILL after 30 seconds, and launchd starts it again. When no `pid` is told for 30 seconds, no restart was made, and the update goes back or fails |
| A release that exits at start | launchd tries it again and again. The update gives up after 300 seconds and goes back |

**"Could not be confirmed on the new release"** means that the last answer of launchd is unknown, not that the Host failed. The message quotes `launchctl` and names the release that answers. That can be another one than `current` names: launchd starts that one when this Host ends.

## A Mac stays awake

While `serve` runs, `/usr/bin/caffeinate` holds off idle sleep, so Schedules and Works go on when nobody uses the Mac. It ends with the Host, however that ends, and needs no root.

- The display may sleep. A sleep that a person asks for and a closed lid are not held off. A Mac that slept fires a missed Schedule once.
- When `caffeinate` cannot be started or ends early, the Host serves all the same and says so once on stderr.
- No other command starts it, `scratch` included.
