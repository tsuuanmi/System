---
summary: How to load, judge, run and change the launchd job of a Host
covers: [install.sh, packages/host/src/unit.ts]
---
# The Host on macOS

A trial, not supported: [what was tried](add-a-machine.md#on-a-mac). launchd keeps the Host by [the job `system-host`](../../packages/runtime/docs/confinement-on-macos.md#the-host-under-launchd).

## Install

Run [`install.sh`](install.md#with-one-command). It writes `system-host.plist` in the Host home, and `sudo` commands show a copy and load it after your `y`. Where they do not run, it prints them in one line: an administrator runs that, then you run `install.sh` again.

## What to look for in a property list

The Host's account, and what its Workers run, can change the list in the Host home at any time. So judge the copy that the commands show, not the file. Type `y` only when:

- **The name in the question** is the account the Host runs as, not a number. Go by it, not by a `UserName` line, which a key can imitate. Another person's account is not refused.
- **`ProgramArguments`** starts programs of that Host: for `system-host` a Node and `current/packages/host/bin/host.ts` in the Host home, for `system-backup` `bin/system` there with `backup`.
- **`StandardOutPath` and `StandardErrorPath`** are in `logs/` of the Host home.
- **`EnvironmentVariables`**, only in the list of `system-host`, holds `PATH` and `SYSTEM_HOME`, the Host home.
- **No other key** is there than those of the [Host's list](../../packages/host/src/unit.ts) or the [backup's](back-up.md#a-job-on-a-mac).

Answer `n` to a `^[`, or to a key or value over several lines, and scroll back to the `{` that begins the list. One Host at a time.

## Run it

| To | Do |
| --- | --- |
| Update, or go back | `system update`, as [on Linux](update.md), with the job loaded |
| See why it does not answer | `launchctl print system/system-host`, which fails without a loaded job, and `logs/` in the Host home |
| Stop | `sudo launchctl bootout system/system-host`. The next start of the Mac loads it again |
| Start | `sudo launchctl bootstrap system /Library/LaunchDaemons/system-host.plist` |
| Remove | Stop, then `sudo rm /Library/LaunchDaemons/system-host.plist` |

## Write the property list again

For another `PATH`, or a new Node, which [goes into the launcher first](run-the-host.md#write-the-unit-again). With no Work running:

1. An administrator removes the job, as in the table. The Host stays stopped until step 3.
2. The Host's user runs `install.sh` again. It changes nothing and prints the commands that write the list, show a copy and load it after a `y`.
3. That user runs them in a shell whose `PATH` finds `git`, Node 24 and the CLI of each Worker. Without `sudo`, the run stops at the long `sudo` line, and an administrator runs that line from any account. It worked when `system host status` answers.
