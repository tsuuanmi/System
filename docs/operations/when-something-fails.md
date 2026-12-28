---
summary: What a message or symptom of a Host, an update or a checkout means, and what to do
related: ["[[docs/operations/run-the-host]]", "[[docs/operations/update]]", "[[docs/operations/develop]]", "[[docs/operations/recovery-and-releases]]"]
---
# When something fails

First ask `system host status`, and read the Host's log: `journalctl --user -u system-host`, [on macOS](install-on-macos.md#run-it) the files in `logs/` of the Host home.

## The Host

| Symptom | Cause and fix |
| --- | --- |
| `not connected` from the command line or an MCP tool | None serves this home, or one is still starting, for a minute or longer. When `systemctl --user is-active system-host` prints `active` or `activating`, start nothing and ask again: a Host that crashes is [started again each minute](run-the-host.md#after-a-failure), and the log says why. Otherwise start the service, or `pnpm host serve` where no unit runs the Host. **Do not submit a new Work to recover an old one** |
| The Host does not start, a Check is not run or a step of a case fails, with "no process namespace can be made"; with `sandbox: true`, a Check is rejected with "containment" | `bwrap` is missing or unprivileged user namespaces are off. On Ubuntu 24.04, [allow them to `bwrap` alone](#allow-bubblewrap-its-namespaces-on-ubuntu-2404) |
| The boot stops on `cordis.patch.yml` | Your settings cannot be applied. The message names the file; mend or remove it |
| Exit 3 | A Host already serves this home, or `host check` runs beside another check. Ask with `system host status`. On a shared machine it can be [another account](install.md#on-a-machine-that-others-use) |
| `host serve` exits 1 with "a Host check is already running" | A `host check` holds the home until its boot has ended. Start the Host again then; the unit does so by itself |
| `system` ends with "Cannot find module" and a path under `current`, or the shell finds no `bin/system` | `current` or the launcher was removed, or there is no install yet. Run the first update from a checkout: `pnpm --silent host update` |
| A Work failed | Follow [After a failure](after-a-failure.md). With one Account for a step, a Host stop can end the Work (`stopped with the Host`): submit it again with a new `--key` |
| After a run with `sandbox: true`, a new login shell has lost its `PATH` (an older `tmux`, no `claude`) | The CLI's sandbox leaves an empty file in the home for each path it protects that did not exist, and bash skips `~/.profile` when there is a `~/.bash_profile`. Delete the empty `~/.bash_profile`; the others (`~/.zshrc`, `~/.npmrc`, `~/.netrc` and the like) do no harm and can go too. Seen with bubblewrap 0.4.0 |

## An update

Most failures come before the switch: that leaves `current` and the Host as they were, and its message says why. After "does not boot", mend `cordis.patch.yml` or update to another commit; else mend what the message names and run the update again. Exit 3 means that another update of this home runs. More on some messages:

| `system update` | Cause and fix |
| --- | --- |
| Exits 1 after a restart | The Host did not come up on the new release and was put back on the one before. With none to go back to, `current` stays on the new one. The log has the reason. **Before you call the release bad, look there for a start that was only slow**: one that needs longer than [the wait](../../packages/host/docs/update.md) counts as failed, and shows no error between its start and its stop. Then find what slowed it and update again |
| Exits 1 with "could not be asked" | `systemctl --user` cannot reach systemd from this shell, such as one started by `cron` or `sudo -u`, so the update cannot tell whether the unit runs the Host. Run it from a login session, or set `XDG_RUNTIME_DIR=/run/user/$(id -u)` |
| Exits 1 with "listens and does not answer" | A Host serves the home and left three asks unanswered. Nothing was switched. Run the update again once the Host answers or is stopped |
| Exits 1 with "no Host has answered" | The Host went away while the update waited for its Works. Nothing was switched. Start it and run the update again; when it is to stay stopped, run it as it is: it then only switches |
| Exits 1 with "the launcher bin/system could not be written" | The update did switch: `current` names the new release. Mend what the message names under `bin/` in the Host home and run the update again |
| Says that the Host is not the unit, or runs from a checkout | It switched `current` and restarted nothing. A Host that runs from the install is restarted by whoever started it. For one from a checkout, stop it, [write the unit](install.md#by-hand) and restart the unit |
| Exits 1 with "is not what the commit holds" | Often a git older than 2.31 refuses a good release: [which git](develop.md#which-git) |

## From a checkout

| Symptom | Cause and fix |
| --- | --- |
| `ERR_PNPM_UNSUPPORTED_ENGINE` on install | The shell's Node is older than the floor. Select Node 24 and install again |
| `ERR_PNPM_IGNORED_BUILDS` after adding a dependency | It has an install script. Decide it in `allowBuilds` in `pnpm-workspace.yaml`; the default answer is `false` |
| `ERR_PNPM_NO_MATURE_MATCHING_VERSION` when adding or updating a dependency, or `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION` on install | A version was published less than a day ago (`minimumReleaseAge` in `pnpm-workspace.yaml`). Take an older one or wait. If it cannot wait, such as a security repair, name the exact version (`name@1.2.3`), one for each the error lists, in `minimumReleaseAgeExclude` in the same file, and remove it when that version is a day old |
| `pnpm host check` exits 1 | A row is `not mounted`. The boot names it and its reason on stderr, the report on stdout |
| A Host test fails with status `null` | The Host did not exit within the test's bound. `SYSTEM_HOME=$(mktemp -d) pnpm host check` shows why |

## Allow bubblewrap its namespaces on Ubuntu 24.04

`cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns` prints 1 where AppArmor restricts them. These two commands of [`install.sh`](../../install.sh) allow them to `/usr/bin/bwrap`, which must be the first `bwrap` on `PATH`. The restriction stays on for every other program, but **any program can then make user namespaces through `/usr/bin/bwrap`**:

```sh
printf '%s\n' 'abi <abi/4.0>,' 'include <tunables/global>' 'profile system-bwrap /usr/bin/bwrap flags=(unconfined) {' '  userns,' '}' | sudo tee /etc/apparmor.d/system-bwrap >/dev/null
sudo apparmor_parser -r /etc/apparmor.d/system-bwrap
```

It worked when `bwrap --dev-bind / / --unshare-pid --proc /proc true` exits 0. To undo it: `sudo apparmor_parser -R /etc/apparmor.d/system-bwrap && sudo rm /etc/apparmor.d/system-bwrap`.
