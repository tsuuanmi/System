---
summary: What was tried of adding a machine and of a Host on macOS, on which systems, and what was not
related: ["[[docs/operations/add-a-machine]]", "[[docs/operations/setup]]", "[[docs/operations/recovery-and-releases]]"]
---
# What was tried on another machine and on a Mac

**A Host on macOS is a trial, not supported.** How to install one: [The Host on macOS](setup.md#the-host-on-macos).

## Adding a machine

On 2026-12-23, over Tailscale from a Linux Host's machine, against one Ubuntu workstation and one Mac (macOS 27): reading and comparing the offered host key, and the whole [test of the connection](add-a-machine.md#5-test-the-connection).

Of [Undo](add-a-machine.md#undo), `deluser` ran on Linux and left the home behind, and `sysadminctl` made and deleted the account on macOS 15. Its other steps, and turning Remote Login off, were not tried.

## A Host on a Mac

"GitHub's Macs" are macOS 15.8.3 and 26.7.3 (Apple silicon, System Integrity Protection off), with the real launchd, zsh and `sudo`.

| Tried | Result |
| --- | --- |
| A Host as a [launchd job](../../packages/host/README.md#under-launchd-on-macos), on macOS 27 with FileVault on | It started again after a restart once the owner had typed their password over SSH. The Tailscale app does [not run before a login](https://tailscale.com/kb/1065/macos-variants) |
| `install.sh`, on GitHub's Macs | Without a terminal it stopped with its `sudo` commands in one line, which loaded the job, and nothing after an `n` or no answer. At a terminal, a `y` to both questions ended with a serving Host. A second run downloaded nothing. An install in a second home was refused |
| The look at the property list, there | Refused: no `UserName`, root, or a list cut short. A list changed during the look was loaded as it had been shown, without an `allow write` entry of the one in the home |
| [Writing the list again](setup.md#write-the-property-list-again) and the [daily backup](setup.md#on-macos), there | Both blocks of each; an `n` stopped or placed nothing. A failed backup gave `last exit code = 1` and its reason in the log |
| `system update` and back, a kill with SIGKILL, a restore of the store, there | A release that exits at start went back by itself after 5 minutes 15 seconds |
| The tests of `install.sh` | They passed there and on macOS 27.0.1 with System Integrity Protection on. The refusal of an older macOS ran on Linux only, with stand-ins |

Two limits of the look at a property list:

- A `UserName` that is the number of an account passes the check. launchd did not run such a job on GitHub's Macs.
- Of two `UserName` or `ProgramArguments` keys in one list, `plutil` and launchd both took the last.

**Not tried on macOS:** a real Account, a Host that serves through a night, a start of the Mac with a job that `install.sh` made, an x86_64 Mac, a time of the backup that the Mac slept through, and a `--to` on another disk.
