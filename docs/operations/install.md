---
summary: How to install a Host on Linux, with one command or by hand, and what to see to on a machine that others use
covers: [install.sh]
related: ["[[docs/operations/setup]]", "[[docs/operations/run-the-host]]", "[[docs/operations/install-on-macos]]", "[[docs/operations/update]]"]
---
# Install the Host

A Host that carries Works runs from an **install** in the Host home, `~/.system`, not from a checkout. `releases/<commit>` holds one release, `current` names the one a start runs, and only [an update](update.md) moves it.

To bring the store of an existing Host here, follow [Move the Host to another machine](move-the-host.md) instead.

## With one command

```sh
curl -fsSL https://raw.githubusercontent.com/tsuuanmi/System/main/install.sh | bash
```

[`install.sh`](../../install.sh) needs no checkout. It installs the release, links `~/.local/bin/system`, starts the unit `system-host` (on macOS the [launchd job](install-on-macos.md)) and ends with `The Host is serving` and what is left for you.

| Topic | Behaviour |
| --- | --- |
| Which Linux | x86_64 or aarch64, with glibc, systemd 236 or later with `systemd-analyze`, `curl`, and `tar` with xz. Run it as an ordinary user in a login session |
| Which Mac | A trial, not supported: macOS 13.5 or later on arm64 or x86_64, with Apple's Command Line Tools (`xcode-select --install`, at its desktop), as an ordinary user, also over SSH |
| Which release | The head of `main`. For another, put `bash -s -- --to <commit>` in place of `bash`. Where an install is there, `--to` is ignored, and the script names `system update --to` |
| Node | Its own, in `node/` of the Host home, checked against a SHA-256 sum in the script. Before a command of these pages that calls `node`, run `export PATH=~/.system/node/v<version>/bin:$PATH`; the script prints that line where it is needed |
| sudo | Only to install a missing git or bubblewrap, to [allow bubblewrap its namespaces](when-something-fails.md#allow-bubblewrap-its-namespaces-on-ubuntu-2404) and to enable linger where `loginctl` refuses it; on macOS to [load the job](install-on-macos.md#install). It prints the commands and runs them after your `y`; else it stops, except for linger |
| Linger | Linux only. Without it systemd stops the Host when you log out; the script names the command that enables it |
| Run it again | It finishes a run that was cut short, or says what it found and exits 1. It never updates, replaces a unit or property list, or restarts a Host |

**Danger:** before you start a stopped Host with a command that the script prints, be sure that the Host was not moved to another machine. Two Hosts would run on copies of one store.

Tried on a clean x86_64 virtual machine with Ubuntu 24.04, a reboot included: with linger on the unit started before any login. Not tried: aarch64, other distributions, real Accounts, and most of what the script does when it finds something unexpected (its tests use stand-ins). [On macOS](add-a-machine.md#on-a-mac).

## By hand

For Linux with systemd; [on a Mac](install-on-macos.md) otherwise. You need a checkout whose `origin` is the repository to follow, with [what it needs](develop.md#prerequisites) and its packages installed: `corepack enable`, then `pnpm install --frozen-lockfile` in it. For a Host home other than `~/.system`, set `SYSTEM_HOME` first: the launcher and the unit keep it.

First stop a `pnpm host serve` that still runs, with Ctrl-C once its Works have ended: beside it the unit exits 3 and stays down.

Run this in the checkout, in a shell whose `PATH` finds `claude`, `git` and Node 24: the unit keeps that `PATH` for the Workers and the Check. It stops at the first command that fails:

```sh
(
  set -e
  system=${SYSTEM_HOME:-~/.system}/bin/system
  unit=~/.config/systemd/user/system-host.service
  pnpm --silent host update
  mkdir -p ~/.local/bin ~/.config/systemd/user
  chmod go-w ~/.config/systemd/user
  ln -sf "$system" ~/.local/bin/system
  "$system" unit > "$unit.new"
  mv "$unit.new" "$unit"
  chmod go-w "$unit"
  systemctl --user daemon-reload
  systemctl --user enable --now system-host    # `restart` when a unit of that name already runs
  loginctl enable-linger "$USER"    # when refused, the Host runs already: run this line with `sudo`, then ask for the status
  timeout 60 sh -c 'until "$0" host status; do sleep 2; done' "$system"
)
journalctl --user -u system-host
```

It installs the release of `origin/main`, links its launcher, and starts a unit that runs without a login. Where `command -v system` then finds nothing, add `~/.local/bin` to the `PATH` of your shell's profile.

**It worked** when `system host status` says `"ready": true` and `root` is the release under `~/.system/releases`. The Host can take a minute or longer to answer, and says `not connected` before: ask again when the block ends without an answer. One that crashed at its first start [comes back a minute later](run-the-host.md#after-a-failure).

Then [connect a Coordinator](connect-a-coordinator.md), [add an Account](add-an-account.md) and [add a Project](add-a-project.md). When it does not work, see [When something fails](when-something-fails.md).

## On a machine that others use

First, as the user the Host is for:

```sh
chmod go-w ~
umask 077    # in your shell profile too
mkdir -p -m 700 "${SYSTEM_HOME:-$HOME/.system}"
```

- **Roots and caches.** Give each [`root`](turn-on-the-sandbox.md), the `commandHome` and a [cache of the Check](../../packages/verification/docs/containment.md#turn-it-on) a directory of your own with mode 700.
- **Command lines.** Every account can read them, so put no secret in the command of a Check.
- **The dashboard.** Serve it [over its socket](../../packages/ui/docs/run-by-hand.md#over-a-socket), or read [what a shared machine needs first](open-the-dashboard.md#before-you-turn-it-on).
- **Exit 3 without a Host of your own.** Another account may hold the [lock](../../packages/host/docs/run-the-host.md#locks). `ss -xlp | grep @system-host:` shows it, and names the process only when it is yours.
