---
summary: How to stop, restart, change or remove the systemd unit that keeps an installed Host serving
covers: [packages/host/src/unit.ts]
related: ["[[docs/operations/install]]", "[[docs/operations/install-on-macos]]", "[[docs/operations/update]]", "[[docs/operations/when-something-fails]]"]
---
# Start, stop and change the Host

For an [installed Host](install.md) on Linux. On a Mac launchd keeps it: [its table](install-on-macos.md#run-it).

| To | Do |
| --- | --- |
| See how it is | `system host status`. `root` is the release it runs from, and `works.running` counts Works, one whose publication try is in flight included |
| Restart | `systemctl --user restart system-host`, when `works.running` is 0. An [update](update.md) waits for that by itself |
| Stop, start | `systemctl --user stop system-host`, `systemctl --user start system-host` |
| Read its log | `journalctl --user -u system-host` |
| Remove | `systemctl --user disable --now system-host`, then delete `~/.config/systemd/user/system-host.service`. The install is `source`, `releases`, `current` and `bin` in the Host home, and `node` where `install.sh` made it. The [links to the skills](connect-a-coordinator.md#the-skills) then open nothing: delete them too |

After a start the Host can take a minute or longer to answer.

## What a restart does to running Works

It cancels their Attempts. The Host keeps their changes and records them; systemd kills what is left when it has ended, or after 30 s.

After the start, each such step opens once more for another Worker: a step of a program for the same one, a review or repair inside a `development` Work for any. A Check runs again on the same candidate. The Work fails only when no Worker can take the step, when an engineering case does not let its faults run again, or at a second such stop ([recovery](recovery-and-releases.md#recover-safely)).

## After a failure

systemd starts the Host again a minute after each crash, however many there were ([pace and cost](../../packages/host/README.md#use)). Between two starts `systemctl --user is-active system-host` prints `activating`, not `failed`, and the log has the reason of each crash. Once the cause is mended, a restart does not wait for that minute. A stop ends the tries.

systemd does not start it again after a usage error (exit 2) or when a Host already serves the home (exit 3).

## Write the unit again

Nothing else writes the unit file: no update, and no second run of `install.sh`. Write it again:

- after changing `PATH` or Node;
- when an older release wrote it and it lacks `KillMode=mixed` or `StartLimitIntervalSec=0`. Without the second line systemd gives up on a Host that keeps failing. Update first, then write it.

**A new Node goes into the launcher first**, because the unit takes it from there, and the launcher names the Node that ran the last update. This runs one with the new Node, to the release that is there. It restarts no Host that is ready on that release:

```sh
node=<full path of the new node>
home=${SYSTEM_HOME:-~/.system}
PATH="${node%/*}:$PATH" SYSTEM_HOME="$home" "$node" "$home/current/packages/host/bin/host.ts" update --to "$(basename "$(readlink "$home/current")")"
```

Then write the unit and restart, with no Work running and in a shell whose `PATH` finds `claude`, `git` and Node 24. A unit that is not whole, as on a full disk, does not replace the one that works:

```sh
(
  set -e
  unit=~/.config/systemd/user/system-host.service
  "${SYSTEM_HOME:-$HOME/.system}/bin/system" unit > "$unit.new"
  tail -n 1 "$unit.new" | grep -qx WantedBy=default.target || { echo "the unit was not written whole; $unit is as it was" >&2; exit 1; }
  mv "$unit.new" "$unit"
  chmod go-w ~/.config/systemd/user "$unit"
  systemctl --user daemon-reload
  systemctl --user restart system-host
)
```

It worked when `system host status` answers `"ready": true`.

## What the unit runs

The release that `current` names when it starts. `pnpm --silent host unit`, run from a checkout, prints a unit that serves that checkout at whatever commit it is on. That is for trying a change on [a scratch home](recovery-and-releases.md#rehearse-a-release-on-a-machine).
