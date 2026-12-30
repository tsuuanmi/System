---
summary: What a message or symptom of a Host means, and what to do
---
# When something fails

First ask `system host status`, and read the Host's log: `journalctl --user -u system-host`, [under launchd](install-on-macos.md#run-it) the files in `logs/` of the Host home.

## The Host

| Symptom | Cause and fix |
| --- | --- |
| `not connected` | No Host serves this home, or one is still starting, for a minute or longer. When `systemctl --user is-active system-host` prints `active` or `activating`, ask again; otherwise start it. **Do not submit a new Work to recover an old one** |
| "no process namespace can be made", or a Check rejected with "containment" | `bwrap` is missing or may not make user namespaces: [allow them](#allow-bubblewrap-its-namespaces-on-ubuntu-2404) |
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

## Allow bubblewrap its namespaces on Ubuntu 24.04

Where `/proc/sys/kernel/apparmor_restrict_unprivileged_userns` holds 1, this allows them to `/usr/bin/bwrap`, which must be the first on `PATH`. **Any program can then make user namespaces through it**:

```sh
printf '%s\n' 'abi <abi/4.0>,' 'include <tunables/global>' 'profile system-bwrap /usr/bin/bwrap flags=(unconfined) {' '  userns,' '}' | sudo tee /etc/apparmor.d/system-bwrap >/dev/null
sudo apparmor_parser -r /etc/apparmor.d/system-bwrap
```

It worked when `bwrap --dev-bind / / --unshare-pid --proc /proc true` exits 0. To undo it: `sudo apparmor_parser -R /etc/apparmor.d/system-bwrap && sudo rm /etc/apparmor.d/system-bwrap`.

## The bubblewrap of a worker's account

A machine that takes Checks or Attempts needs namespaces inside one another, which Ubuntu 24.04 and later refuse. There `install.sh --role worker --key` gives the account a copy at `/usr/local/libexec/system/bwrap` that may make them. Only root and the account's group can run it, and every other program stays restricted.

No package updates the copy. After an update of bubblewrap `--check` in the account says so, and the operator's command makes it again. To undo it:

```sh
sudo apparmor_parser -R /etc/apparmor.d/system-worker-bwrap
sudo rm /etc/apparmor.d/system-worker-bwrap /usr/local/libexec/system/bwrap
sudo rm -f /etc/apparmor.d/.system-worker-bwrap.new
sudo rmdir /usr/local/libexec/system
```

`rmdir` refuses a directory that holds something else: leave it.
