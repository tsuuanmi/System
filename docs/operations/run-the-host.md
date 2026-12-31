---
summary: How to stop, restart, change or remove the systemd unit of a Host
covers: [packages/host/src/unit.ts]
---
# Start, stop and change the Host

For an [installed Host](install.md) under systemd; [launchd](install-on-macos.md#run-it) differs.

| To | Do |
| --- | --- |
| See how it is | `system host status`: `root` is the release it runs from. After a start it can take a minute or longer |
| Restart | `systemctl --user restart system-host`, when `works.running` is 0 |
| Stop, start, read its log | `systemctl --user stop system-host`, `systemctl --user start system-host`, `journalctl --user -u system-host` |
| Remove | `systemctl --user disable --now system-host`, then delete `~/.config/systemd/user/system-host.service` and the links to the [skills](connect-a-coordinator.md#the-skills) and the [common instructions](connect-a-coordinator.md#the-common-instructions). In the Host home, `source`, `releases`, `current`, `bin` and `node` are the install; the rest is your data |

## What a restart does to running Works

It cancels their Attempts and keeps their changes. Afterwards each such step opens once more. A second stop, or no Worker that may take the step, fails the Work.

## After a failure

systemd starts a crashed Host again a minute later, every time, but not after a usage error (exit 2) or when a Host already serves the home (exit 3).

## Write the unit again

No update writes the unit file. Write it after changing `PATH` or Node, or, after an update, when it lacks `KillMode=mixed` or `StartLimitIntervalSec=0`.

**A new Node goes into the launcher first**, because the unit takes it from there:

```sh
node=<full path of the new node>
home=${SYSTEM_HOME:-~/.system}
PATH="${node%/*}:$PATH" SYSTEM_HOME="$home" "$node" "$home/current/packages/host/bin/host.ts" update --to "$(basename "$(readlink "$home/current")")"
```

Then, with no Work running and in a shell whose `PATH` finds `git`, Node 24 and the CLI of each Worker, since the unit keeps that `PATH`:

```sh
(
  set -e
  unit=~/.config/systemd/user/system-host.service
  mkdir -p ~/.config/systemd/user
  "${SYSTEM_HOME:-$HOME/.system}/bin/system" unit > "$unit.new"
  tail -n 1 "$unit.new" | grep -qx WantedBy=default.target || { echo "not written whole; $unit is as it was" >&2; exit 1; }
  mv "$unit.new" "$unit"
  chmod go-w ~/.config/systemd/user "$unit"
  systemctl --user daemon-reload
  systemctl --user enable system-host
  systemctl --user restart system-host
)
```

It worked when `system host status` answers `"ready": true`.
