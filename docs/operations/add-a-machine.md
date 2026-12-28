---
summary: Give the Host's machine a tested SSH connection to another Linux machine or Mac, choose what it does next, and take it back
related: ["[[docs/operations/other-devices]]", "[[docs/operations/macos-trials]]", "[[docs/operations/setup]]", "[[docs/operations/recovery-and-releases]]"]
---
# Add another machine

The result is an account `system` on the other machine, without administrator rights, that the Host's user enters over SSH with one key and a pinned host key: to install, update and recover what runs there, and to run Checks, Attempts and website turns. A machine that only reads this Host or submits to it uses [a token](mcp-over-tailnet.md) instead.

**Operator** steps run at the other machine: they need `sudo`. The Coordinator does the rest on the Host's machine, as the Host's user; where its session may not write `~/.ssh`, the operator does that too. No password goes into a chat or a file.

`<public key>` is the one line of `~/.ssh/system-machine.pub`, `<address>` the machine's Tailscale address and `system-builder` a name you choose.

The Coordinator first asks which machine, [what for](#what-comes-next) and what is under [Before you start](#before-you-start). It gives the operator each command filled in, with the public key only. It stops when a step says so, needs `sudo`, or would bring a provider's login to the machine.

## Before you start

- Both machines are in one [Tailscale network](tailscale.md), and a Linux machine runs `sshd`.
- `id system` on the other machine says `no such user`. Otherwise stop: the commands below would replace that account's keys.
- **A Mac with FileVault on** (`fdesetup status`) is away after each restart and power cut, until a person who may unlock its disk types their password: no key login, no Tailscale, no launchd job. They type it at the machine or, from macOS 26 on with Remote Login on, in `ssh <their account>@<its address on the local network>`, which then closes the connection (`man apple_ssh_and_filevault`); the list of step 2 did not refuse it. The account `system` cannot unlock the disk: `sysadminctl -secureTokenStatus system` says `DISABLED`. The operator decides whether to accept that; do not advise turning FileVault off.
- **A Mac whose Remote Login is already on** serves somebody. Ask who, so that step 2 takes nobody's way in.
- **A Mac that sleeps** is away too. The operator sets it not to sleep; a serving Host [holds off idle sleep only](../../packages/host/README.md#a-mac-stays-awake).

## 1. Make the key

Once for all, on the Host's machine. If `~/.ssh/system-machine` is there, use it: a new one would shut out every machine that trusts it.

```sh
ssh-keygen -t ed25519 -N '' -C system-machine -f ~/.ssh/system-machine
```

Use it for nothing else. It has no passphrase, because nobody is there to type one; a key with one must be held by an agent whose `SSH_AUTH_SOCK` the Host has.

## 2. Make the account

**Operator, Linux** (`adduser` as on Debian and Ubuntu). The account has no password and no sudo:

```sh
sudo adduser --disabled-password --gecos "System" system
sudo install -d -m 700 -o system -g system /home/system/.ssh
echo '<public key>' | sudo tee /home/system/.ssh/authorized_keys
sudo chown system:system /home/system/.ssh/authorized_keys
sudo chmod 600 /home/system/.ssh/authorized_keys
```

**Operator, Mac.** The first command asks for the operator's password, then for a new one for the account:

```sh
sudo sysadminctl -addUser system -fullName "System" -password -
sudo mkdir -p /Users/system/.ssh
echo '<public key>' | sudo tee /Users/system/.ssh/authorized_keys
sudo chown -R system:staff /Users/system/.ssh
sudo chmod 700 /Users/system/.ssh
sudo chmod 600 /Users/system/.ssh/authorized_keys
```

Then open System Settings > General > Sharing and the (i) of Remote Login. It holds for every remote user, so the operator decides about any other change:

- **It was off:** turn it on, choose "Only these users" with this account alone, and leave "Allow full disk access for remote users" off.
- **It was on:** with "Only these users", add this account and remove nobody. With "All users" change nothing.

## 3. Name the machine

**Operator:** `tailscale ip -4` on the machine gives the address, which stays the same on another network; a Mac without the command shows it in the Tailscale menu.

In `~/.ssh/config` of the Host's user, above any `Host *`:

```text
Host system-builder
  HostName <address>
  User system
  IdentityFile ~/.ssh/system-machine
  IdentitiesOnly yes
  UserKnownHostsFile ~/.ssh/system-builder.known_hosts
```

With the last line no key in `~/.ssh/known_hosts` counts for it. System's settings use the name `system-builder`. Only where the Host's machine runs Tailscale [without administrator rights](tailscale.md#install-without-them), add this line, with `--socket=<path>` after `tailscale` for a daemon with a socket of its own:

```text
  ProxyCommand <full path>/tailscale nc %h %p
```

## 4. Compare and pin the host key

1. **Operator:** read the fingerprint on the machine itself, never over the connection it is to prove, and give it to the Coordinator. It is no secret.

   ```sh
   ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub             # Linux
   ssh-keyscan -t ed25519 localhost | ssh-keygen -lf -          # Mac: its file can be missing until the first connection
   ```

2. Read what the Host's machine is offered. No login is tried, so `Permission denied` is expected:

   ```sh
   offered=$(mktemp)
   ssh -o BatchMode=yes -o PreferredAuthentications=none -o HostKeyAlgorithms=ssh-ed25519 \
     -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="$offered" system-builder true
   ssh-keygen -lf "$offered"
   ```

3. **Only when both `SHA256:` values are equal**, pin the key. Otherwise stop: something else answers there. Stop too when `~/.ssh/system-builder.known_hosts` is there and `ssh-keygen -lf` shows another value in it: ask the operator why before you replace it.

   ```sh
   mv "$offered" ~/.ssh/system-builder.known_hosts
   ```

## 5. Test the connection

Run all of it; a login without a question is not enough.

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
| `Host key verification failed` | Not pinned, or another key answers. Go back to step 4; never turn the check off |
| `Permission denied` | `authorized_keys`, its owner or modes; on a Mac, who Remote Login allows |
| No answer | The address, Tailscale or `sshd`; or a Mac that sleeps or waits for its disk to be unlocked |
| `id -un` says `system` | Otherwise correct `User` |
| `sudo -n true` fails, with an exit status other than 255 | As it must. 255 is `ssh` itself failing. With exit 0, stop: the account has administrator rights |
| `id -nG` names no `sudo`, `admin` or `wheel`; `dseditgroup` says `no` | As it must. Otherwise stop |
| `direct connection not established` | It goes by a relay: slower, but it works |

It worked when every line answers as it must. Write the machine, its purpose and the operator's answers into the [project's notes](coordinator-notes.md), never into the repository.

## What comes next

Only the purpose the operator named. **A provider's login** (token or cookie) needs the operator's own word, for each Account.

| Purpose | Next |
| --- | --- |
| Checks, on Linux | [Set up a machine](../../packages/verification/docs/other-machines.md#set-up-a-machine). Git and Node can stand in the account's home; build git from source where the distribution's does not fit, and link it beside the real `node`, where a Check looks first. The operator installs a missing `bwrap` |
| Attempts of a Claude Code Account, on Linux | [Set up a machine for Attempts](../../packages/runtime/README.md#set-up-a-machine-for-attempts), also for a machine that never comes back. The Account's token goes there with each Attempt and is kept in no file |
| Checks or Attempts on a Mac | The programs refuse macOS. Turns of a website Account other than Muse [can run there](../../packages/website/README.md#turns-on-another-machine) |
| A Host, on Linux | [Install with one command](setup.md#install-with-one-command); the operator runs its `sudo` commands. To bring the store along, [move the Host](recovery-and-releases.md#move-the-host-to-another-machine) |
| A Host, on a Mac | [A trial, not supported](macos-trials.md). [The same command](setup.md#install-with-one-command), run in the account, stops at a line of `sudo` commands. The operator runs it from their own account and [looks at the list](setup.md#what-to-look-for-in-a-property-list) before the answer; then run the command again ([the Host on macOS](setup.md#the-host-on-macos)) |

## Undo

1. Take only this machine out of System's settings: [Checks](../../packages/verification/docs/other-machines.md#take-it-back), [Attempts](../../packages/runtime/README.md#set-up-a-machine-for-attempts). **First let the Attempts there end**: no other machine can end them for System. Stop a Host that runs there; on a Mac the operator also [removes its property list](setup.md#the-host-on-macos), which names the account.
2. **Operator:** remove the account with its home. On a Mac first turn Remote Login off, unless somebody else uses it. On Linux end what the account still runs, or `deluser` can refuse:

   ```sh
   sudo loginctl disable-linger system          # Linux
   sudo loginctl terminate-user system          # Linux; an error when nothing runs is fine
   sudo deluser --remove-home system            # Linux
   sudo sysadminctl -deleteUser system          # Mac
   ```

   On Linux the home can stay behind, and a later account with the same user number could read it. Only when `id system` says `no such user`, run `sudo rm -r /home/system`.
3. On the Host's machine, remove the entry in `~/.ssh/config` and `~/.ssh/system-builder.known_hosts`. With the last machine, delete the key pair too.

[What was tried](macos-trials.md#adding-a-machine) of these steps.
