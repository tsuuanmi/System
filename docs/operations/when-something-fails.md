---
summary: What a message or symptom of a Host means, and what to do
---
# When something fails

First ask `system host status`, and read the Host's log: `journalctl --user -u system-host`, [under launchd](install-on-macos.md#run-it) the files in `logs/` of the Host home.

## The Host

| Symptom | Cause and fix |
| --- | --- |
| `not connected` | No Host serves this home, or one is still starting, for a minute or longer. When `systemctl --user is-active system-host` prints `active` or `activating`, ask again; otherwise start it. **Do not submit a new Work to recover an old one** |
| "no process namespace can be made", or a Check rejected with "containment" | `bwrap` is missing or may not make user namespaces: [allow them](#allow-bubblewrap-its-namespaces-on-ubuntu) |
| Exit 3 | A Host already serves this home, or another check runs. On a shared machine it can be [another user](install.md#on-a-machine-that-others-use) |
| "Cannot find module" with a path under `current`, or no `bin/system` | The install is damaged or missing. In a checkout: `pnpm --silent host update` |
| A Work failed | [After a failure](after-a-failure.md) |
| A new login shell has lost its `PATH` | Delete `~/.bash_profile` if it is empty: a CLI's sandbox left it, and it hides `~/.profile` |

## An update

Most failures leave `current` and the Host as they were. Mend [what the message names](../../packages/host/docs/update.md#when-it-fails) and run the update again.

| `system update` | Cause and fix |
| --- | --- |
| Exits 1 after a restart | The Host did not come up and was put back on the release before, if there was one. **Before you call the release bad, look in the log for a start that was only slow**: it shows no error between its start and its stop |
| Says that the Host is not the unit, or runs from a checkout | It switched and restarted nothing. Restart the Host yourself; for one from a checkout, stop it and [write the unit](run-the-host.md#write-the-unit-again) |
| "is not what the commit holds" | Often a git older than 2.31 |

## From a checkout

`ERR_PNPM_IGNORED_BUILDS`, or a version that is too new: the comments of [`pnpm-workspace.yaml`](../../pnpm-workspace.yaml) say what to answer. When `pnpm host check` exits 1, stderr names the row and its reason.

## Allow bubblewrap its namespaces on Ubuntu

Where `/proc/sys/kernel/apparmor_restrict_unprivileged_userns` holds 1, AppArmor lets no program make namespaces inside one another, which a sandboxed command does. [`install.sh`](../../install.sh) shows the commands and runs them after a `y`:

- a copy of `/usr/bin/bwrap` at `/usr/local/libexec/system/bwrap-<group ID>`, which only the group of the Host's user, or of the account of a worker, can run;
- the profile `/etc/apparmor.d/system-bwrap`, which allows user namespaces to these copies. **Any program of that group can then make them through its copy**; for all others the restriction stays.

Where `/usr/bin/bwrap` can make one namespace, the Host works without this, and another answer than `y` goes on. A sandboxed Worker or Check that itself makes a namespace then fails.

An installed Host puts `~/.system/tools/bin`, where the script links the copy, before the system's programs on its `PATH`; one that ran without that directory does so after its next update. For a command in a checkout, put it first on `PATH` yourself. After commands run by hand the script has to run again: `install.sh --check` says so. **No package updates the copy.** After an update of bubblewrap `--check` says that too, and the script makes it again.

It worked when this, run by a user of the group, exits 0: `B=/usr/local/libexec/system/bwrap-$(id -g); $B --dev-bind / / --unshare-pid --proc /proc $B --dev-bind / / --unshare-pid --proc /proc true`. To undo it for every group: `sudo apparmor_parser -R /etc/apparmor.d/system-bwrap; sudo rm -r /etc/apparmor.d/system-bwrap /usr/local/libexec/system`.

An earlier install can have a profile of this name for `/usr/bin/bwrap` itself, which allows namespaces to every program. While it works the script leaves it.
