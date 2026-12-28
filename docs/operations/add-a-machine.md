---
summary: Give the Host's machine a tested SSH connection to another Linux machine or Mac of the operator, choose what comes next, and take it back.
related: ["[[docs/operations/setup]]", "[[docs/operations/recovery-and-releases]]"]
---

# Add another machine

The result is an account `system` on the other machine, without administrator
rights, that the Host's user enters over SSH with one key and a pinned host key.
What the machine then does is a [separate step](#what-comes-next).

The account and its key are for the Host's machine: to install, update and recover what
runs there and, as built today, to run Checks, Attempts and website turns there over SSH.
A session on that machine that reads this Host or submits to it uses a
[token at the MCP address](mcp-over-tailnet.md) and no SSH key; a machine that does only
that needs nothing of this guide ([the two roles](other-devices.md#the-two-roles)).

The operator runs what is marked **Operator**, at the other machine or in their own
login there: it needs `sudo`. The Coordinator does the rest on the Host's machine, as
the Host's user; where its session may not write `~/.ssh`, the operator does that too.
No password goes into a chat or a file.

In the commands, `<public key>` is the one line of `~/.ssh/system-machine.pub`,
`<address>` the machine's Tailscale address and `system-builder` a name you choose.

## The order of work

The Coordinator gives the operator each **Operator** command with its placeholders
filled in. It stops and tells the operator when a step below says so, when a step needs
`sudo` (it is theirs to run) and when a login of a provider would go to the machine (it
needs their word for that Account). It asks in this order:

1. Which machine, and [what for](#what-comes-next)?
2. The questions of [Before you start](#before-you-start).
3. Make the [key](#1-make-the-key) if there is none, then ask for the [account](#2-make-the-account); send the
   public key only.
4. The [address](#3-name-the-machine) and the [fingerprint](#4-compare-and-pin-the-host-key).

Then the Coordinator, on the Host's machine, [names the machine](#3-name-the-machine),
[compares and pins its key](#4-compare-and-pin-the-host-key) and runs the whole
[connection test](#5-test-the-connection): "it connects" is not enough.

## Before you start

- Both machines are in one Tailscale network ([how, safely](other-devices.md)), and a Linux
  machine runs `sshd`.
- `id system` on the other machine says `no such user`. Otherwise stop: the name is
  taken, and the commands below would replace that account's keys.
- **A Mac with FileVault on** (`fdesetup status`) is away after a restart, also after a
  power cut, until a person who may unlock its disk types their password: until then no key
  login, no Tailscale and no launchd job. They type it at the machine or, from macOS 26 on
  with Remote Login on, in `ssh <their account>@<its address on the local network>`, which
  then closes the connection (`man apple_ssh_and_filevault`); the list of step 2 did not
  refuse it. The account made here cannot unlock the disk: once it exists,
  `sysadminctl -secureTokenStatus system` says `DISABLED`. The operator decides whether this is
  acceptable; do not advise turning FileVault off.
- **A Mac whose Remote Login is already on** serves somebody. The operator says who, so
  that step 2 takes nobody's way in.
- **A Mac that sleeps** is away too. The operator sets it not to sleep; a serving Host
  [holds off idle sleep only](../../packages/host/README.md#a-mac-stays-awake).

## 1. Make the key

Once, for all machines, on the Host's machine. If `~/.ssh/system-machine` is there, use
it: a new one would shut out every machine that trusts it. The key is for this use alone
and opens only the accounts it is added to:

```sh
ssh-keygen -t ed25519 -N '' -C system-machine -f ~/.ssh/system-machine
```

It has no passphrase, because nobody is there to type one. A key with a passphrase must
be held by an agent whose `SSH_AUTH_SOCK` the Host has.

## 2. Make the account

**Operator, Linux** (`adduser` as on Debian and Ubuntu). The account has no password
and no sudo; only the key opens it:

```sh
sudo adduser --disabled-password --gecos "System" system
sudo install -d -m 700 -o system -g system /home/system/.ssh
echo '<public key>' | sudo tee /home/system/.ssh/authorized_keys
sudo chown system:system /home/system/.ssh/authorized_keys
sudo chmod 600 /home/system/.ssh/authorized_keys
```

**Operator, Mac.** The first command asks for the operator's password, then for a new
one for the account:

```sh
sudo sysadminctl -addUser system -fullName "System" -password -
sudo mkdir -p /Users/system/.ssh
echo '<public key>' | sudo tee /Users/system/.ssh/authorized_keys
sudo chown -R system:staff /Users/system/.ssh
sudo chmod 700 /Users/system/.ssh
sudo chmod 600 /Users/system/.ssh/authorized_keys
```

Then open System Settings > General > Sharing and the (i) of Remote Login:

- **It was off:** turn it on, choose "Only these users" with only this account, and leave
  "Allow full disk access for remote users" off.
- **It was on:** with "Only these users", add this account and remove nobody. With "All
  users" change nothing. Both settings are for every remote user, so the operator decides
  about any other change.

## 3. Name the machine

**Operator:** `tailscale ip -4` on the machine gives the address; on a Mac without the
command, the Tailscale menu shows it. It stays the same when the machine changes
network.

In `~/.ssh/config` of the Host's user, above any `Host *`:

```text
Host system-builder
  HostName <address>
  User system
  IdentityFile ~/.ssh/system-machine
  IdentitiesOnly yes
  UserKnownHostsFile ~/.ssh/system-builder.known_hosts
```

The last line gives this machine a file of its own for its host key, so no key in your
`~/.ssh/known_hosts` counts for it. System's settings then use the name `system-builder`. Only where the Host's machine runs
Tailscale in userspace mode (without root), add a line that goes through it, with
`--socket=<path>` after `tailscale` for a daemon with a socket of its own:

```text
  ProxyCommand <full path>/tailscale nc %h %p
```

## 4. Compare and pin the host key

1. **Operator:** read the fingerprint on the machine itself, never over the connection
   it is to prove, and give it to the Coordinator. It is no secret.

   ```sh
   ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub             # Linux
   ssh-keyscan -t ed25519 localhost | ssh-keygen -lf -          # Mac
   ```

   On a Mac whose Remote Login was only just turned on, the file of the first command is
   not there until the first connection.

2. Read what the Host's machine is offered. The key goes to a scratch file and no login
   is tried, so `Permission denied` is expected:

   ```sh
   offered=$(mktemp)
   ssh -o BatchMode=yes -o PreferredAuthentications=none -o HostKeyAlgorithms=ssh-ed25519 \
     -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="$offered" system-builder true
   ssh-keygen -lf "$offered"
   ```

3. Only when both `SHA256:` values are equal, pin the key. Otherwise stop: something
   else answers at that address. Stop too when `~/.ssh/system-builder.known_hosts` is there
   and `ssh-keygen -lf` shows another value in it: ask the operator why the machine's key
   changed before you replace it.

   ```sh
   mv "$offered" ~/.ssh/system-builder.known_hosts
   ```

## 5. Test the connection

From the Host's machine, as the Host's user:

```sh
machine() { ssh -o BatchMode=yes -o StrictHostKeyChecking=yes system-builder "$@"; }
for i in 1 2 3; do time machine true; done
machine id -un
machine sudo -n true; echo "exit $?"
machine id -nG                                          # Linux
machine dseditgroup -o checkmember -m system admin      # Mac
tailscale ping <address>                                # with the `--socket` of step 3, if any
```

| Answer | Meaning |
| --- | --- |
| Three logins without a question | The key, the account and the pinned host key work. |
| `Host key verification failed` | The key is not pinned, or another one answers. Go back to step 4; never turn the check off. |
| `Permission denied` | The key is not accepted: look at `authorized_keys`, its owner and modes, and on a Mac at who Remote Login allows. |
| No answer | The address, Tailscale or `sshd`; or a Mac that sleeps or waits for its disk to be unlocked. |
| `id -un` says `system` | The right account. With another name, correct `User`. |
| `sudo -n true` fails, with an exit status other than 255 | As it must: no sudo without a password. 255 is `ssh` itself failing. With exit 0, stop: the account has administrator rights. |
| `id -nG` names no `sudo`, `admin` or `wheel`; `dseditgroup` says `no` | As it must: the account is no administrator. Otherwise stop. |
| `tailscale ping` says `direct connection not established` | The traffic goes by way of a relay. It works, only slower. |

Done when every line has the answer it must have, and the machine, its purpose and the
operator's answers go into the [project's notes](coordinator-notes.md), never into the
repository. Then go on with the purpose the operator named, and nothing else.

## What comes next

| Purpose | Next |
| --- | --- |
| Checks, on Linux | [Set up a machine](../../packages/verification/docs/other-machines.md#set-up-a-machine). Git and Node need no sudo: both can stand in the account's home, git built from source where the distribution's does not fit. Link such a git into the directory of the real `node`, where a Check looks for it first. A missing `bwrap` is the operator's to install. |
| Attempts of a Claude Code Account, on Linux | [Set up a machine for Attempts](../../packages/runtime/README.md#set-up-a-machine-for-attempts), which also says how to go back and what to do when the machine never comes back. The Account's token goes there with each Attempt, and is kept in no file. |
| Checks, or Attempts of a Claude Code Account, on a Mac | Not possible: the programs there refuse macOS. The turns of a website Account other than Muse [can run there](../../packages/website/README.md#turns-on-another-machine). |
| A Host, on Linux | [Install with one command](setup.md#install-with-one-command) for a new one; its `sudo` commands are the operator's, since the account has none. To bring the store along, [move the Host](recovery-and-releases.md#move-the-host-to-another-machine). |
| A Host, on a Mac | A trial, not supported: see [what has been tried](#what-has-been-tried). [Install with one command](setup.md#install-with-one-command), run in the account, stops at a line of `sudo` commands, which the operator runs from their own account, where they [look at the list](setup.md#what-to-look-for-in-a-property-list) and answer its question; run it again then ([how it is kept, stopped and removed](setup.md#the-host-on-macos)). |

The login of a provider (its token or cookie) is not part of adding a machine. Each
needs the operator's own word, for that one Account.

## Undo

1. On the Host's machine, take this machine out of System's settings, and only
   this one, as the words "to go back" below the steps say ([Checks](../../packages/verification/docs/other-machines.md#set-up-a-machine);
   [Attempts](../../packages/runtime/README.md#set-up-a-machine-for-attempts): first let those that run there end, because no other machine can end them for System). Stop a Host that runs there; on a Mac the operator also
   [removes its property list](setup.md#the-host-on-macos), which names the account.
2. **Operator:** remove the account, with its home and the key in it. On a Mac first turn
   Remote Login off, unless somebody else uses it. On Linux end what the account still
   runs, or `deluser` can refuse:

   ```sh
   sudo loginctl disable-linger system          # Linux
   sudo loginctl terminate-user system          # Linux; an error when nothing runs is fine
   sudo deluser --remove-home system            # Linux
   sudo sysadminctl -deleteUser system          # Mac
   ```

   On Linux the home can stay behind. Only when `id system` says `no such user`, remove it
   with `sudo rm -r /home/system`: a later account could get the same user number and read it.

3. On the Host's machine, remove the entry in `~/.ssh/config` and
   `~/.ssh/system-builder.known_hosts`. With the last machine, delete the key pair too.

## What has been tried

On 2026-12-23, over Tailscale from a Linux Host's machine, against one Ubuntu workstation and one Mac (macOS 27): reading
the offered host key, comparing it and the whole of step 5. A Host with a scratch home ran on that Mac as a
[launchd job](../../packages/host/README.md#under-launchd-on-macos), and started again after a restart with FileVault on once the
Mac's owner had typed their password over SSH. The app of Tailscale does
[not run before a login](https://tailscale.com/kb/1065/macos-variants).

On 2026-12-27 [`install.sh`](setup.md#the-host-on-macos) ran on GitHub's macOS 15.8.3 and 26.7.3 (Apple silicon, System
Integrity Protection off) with the real launchd, zsh and `sudo`, from the blocks of the guide. An install without a terminal
stopped with the two `sudo` commands in one line, which
loaded the job when run from another directory with another `HOME`; the next run found the Host serving, downloaded nothing,
and one more kept its process. `system update` moved the Host and back. With the job unloaded, and with its property list
removed, a run started nothing. A `y` at the terminal ended with a serving Host, and an install in a second home was refused.
The tests of the script passed on both, and on a Mac with macOS 27.0.1 and System Integrity Protection on. A second run of
the printed commands replaced no list, and a property list that is not whole was named. Of the two blocks that [write the list
again](setup.md#write-the-property-list-again), the second ran from `/` with another `HOME`: a list cut short stopped nothing,
and the whole one ended with a serving Host. That the script refuses an older macOS was tried on Linux only, with stand-ins.

On the same two releases, of the [daily backup](setup.md#on-macos): both blocks; a backup started by `kickstart`, and one that
launchd started at the time of the list, set three minutes ahead; after one that failed, `last exit code = 1` and the reason in
the log; a second run of the second block, which replaced nothing; and the removal. Its first block also ran in the interactive
zsh and in bash 3.2 of macOS 27.0.1.

With a job installed by hand, on macOS 15 and 26: an update and the way back, a Host killed with SIGKILL, a release that exits
at start (the update went back by itself after 5 minutes 15 seconds), and a backup and a restore of the store.

Those runs were of commands for root without the copy in `/var/root`, the look and the question that
[they have](setup.md#what-to-look-for-in-a-property-list). With them, on 2026-12-27 on GitHub's macOS 15.8.3 and 26.7.3 with
the real launchd, zsh and `sudo`: the printed line of `install.sh`, run from `/` with another `HOME`, placed and loaded nothing
after an `n` and without an answer; a list without a `UserName` and one with root were refused; and a list changed in the Host
home during the look was loaded as it had been shown, with no copy of it left in `/var/root`. At the terminal, a `y` to both
questions ended with a serving Host. In the second blocks of [write the list again](setup.md#write-the-property-list-again) and
of the [daily backup](setup.md#on-macos), a list cut short and an `n` stopped or placed nothing, and a `y` loaded. On macOS
27.0.1 `plutil -extract UserName raw -expect string` refused a missing name and an integer. A `UserName` that is the number of
an account, written as a string, passes the check, since `id` takes a number; launchd did not run such a job on 15.8.3 or 26.7.3.

On 2026-12-28, on the same two releases with the real launchd, zsh and `sudo`, of the commands with `chmod -N` of the copy,
an `answer` emptied before the question, a stop at a failed look and the account named in the question: with an entry
`allow write` for the Host's account on the list in the home, `sudo install` alone kept it on the copy, and after the printed
line and after both guide blocks the list in its place had none. With `answer=y` set before, a read that timed out loaded
nothing, in bash 3.2 and zsh. A look that failed asked nothing, and the question named the account. Of two `UserName` or
`ProgramArguments` keys in one list, `plutil` and launchd both took the last.

Not tried on macOS: a real Account, a Host that serves through a night, a start of the Mac with a job that `install.sh` made, an
x86_64 Mac, a time of the backup that the Mac slept through, and a `--to` on another disk.

Of [Undo](#undo), `deluser` ran on Linux and left the home behind, and `sysadminctl` made and deleted the account on macOS 15. Its other
steps, and turning Remote Login off, were not tried.
