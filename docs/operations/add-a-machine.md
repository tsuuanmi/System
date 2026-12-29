---
summary: Give the Host's machine a tested SSH connection to another machine, and take it back
related: ["[[docs/operations/tailscale]]"]
---
# Add another machine

The result is an account `system` on the other machine without administrator rights, which the Host's user enters over SSH with one key and a pinned host key. To only read this Host or submit to it, use [a token](mcp-over-tailnet.md).

**Operator** steps run at the other machine with `sudo`. The Coordinator does the rest as the Host's user and gives the operator each command filled in, never the private key. No password goes into a chat or file.

## Before you start

- Both machines are in one [Tailscale network](tailscale.md), and a Linux machine runs `sshd`.
- `id system` on the other machine says `no such user`. Otherwise stop.
- [A Mac](#on-a-mac) has limits.

## 1. Make the key

On the Host's machine, once for all. If `~/.ssh/system-machine` is there, use it: a new one would shut out every machine that trusts it. It has no passphrase: it is a login, for nothing else.

```sh
ssh-keygen -t ed25519 -N '' -C system-machine -f ~/.ssh/system-machine
```

## 2. Make the account

**Operator**, with the one line of `~/.ssh/system-machine.pub` as `<public key>`. `<version>` is the number in the Host's `git --version`.

**On Linux**, for Checks and Attempts:

```sh
curl -fsSL https://raw.githubusercontent.com/tsuuanmi/System/main/install.sh | bash -s -- --role worker --key '<public key>' --git <version>
```

It asks before each group of `sudo` commands: packages, the account, its key and, where AppArmor needs it, [a bubblewrap for that account](when-something-fails.md#the-bubblewrap-of-a-workers-account). Give the Coordinator the lines between BEGIN and END, with the fingerprints of step 4.

**On a Mac**, make it with `sudo sysadminctl -addUser system -fullName "System" -password -`, which asks for the operator's password, then for a new one for the account. Then:

```sh
sudo mkdir -p ~system/.ssh
echo '<public key>' | sudo tee ~system/.ssh/authorized_keys
sudo chown -R system ~system/.ssh
sudo chmod 700 ~system/.ssh
sudo chmod 600 ~system/.ssh/authorized_keys
```

Open System Settings > General > Sharing and the (i) of Remote Login. **If it was off**, turn it on for "Only these users" with this account alone, and leave "Allow full disk access for remote users" off. **If it was on**, add this account to "Only these users" and remove nobody; with "All users" change nothing.

## 3. Name the machine

**Operator:** `tailscale ip -4` on the machine gives `<address>`. `system-builder` is a name you choose. In `~/.ssh/config` of the Host's user, above any `Host *`:

```text
Host system-builder
  HostName <address>
  User system
  IdentityFile ~/.ssh/system-machine
  IdentitiesOnly yes
  UserKnownHostsFile ~/.ssh/system-builder.known_hosts
```

Where the Host's machine runs Tailscale [without administrator rights](tailscale.md#install-without-them), add `ProxyCommand <full path>/tailscale --socket=<path> nc %h %p`.

## 4. Compare and pin the host key

1. **Operator:** read the fingerprint on the machine itself, never over the connection it is to prove. Linux: step 2 printed it. Mac: `ssh-keyscan -t ed25519 localhost | ssh-keygen -lf -`.
2. Read what the Host's machine is offered. `Permission denied` is expected:

   ```sh
   offered=$(mktemp)
   ssh -o BatchMode=yes -o PreferredAuthentications=none -o HostKeyAlgorithms=ssh-ed25519 \
     -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="$offered" system-builder true
   ssh-keygen -lf "$offered"
   ```

3. **Only when both `SHA256:` values are equal**, pin the key: `mv "$offered" ~/.ssh/system-builder.known_hosts`. Otherwise stop: something else answers there. Stop too when that file already holds another value.

## 5. Test the connection

```sh
machine() { ssh -o BatchMode=yes -o StrictHostKeyChecking=yes system-builder "$@"; }
machine id -un
machine sudo -n true; echo "exit $?"
machine id -nG                                          # Linux
machine dseditgroup -o checkmember -m system admin      # Mac
```

It worked when `id -un` says `system`, `sudo` fails with another status than 255 (`ssh` itself failing), `id -nG` names no `sudo`, `admin` or `wheel`, and `dseditgroup` says `no`. **Otherwise stop: the account may have administrator rights.** After `Host key verification failed` go back to step 4; never turn the check off.

Note the machine and its purpose in the [project's notes](coordinator-notes.md), never in the repository.

## What comes next

Only the purpose the operator named. **A provider's login** needs the operator's own word, for each Account.

- On Linux [install System there](../../packages/verification/docs/other-machines.md#set-up-a-machine), without `sudo`, then Checks or [Attempts](../../packages/runtime/docs/other-machines.md#set-up-a-machine), with which the Account's token goes there.
- [Website turns](../../packages/website/docs/other-machine.md).
- [A Host of its own](install.md#with-one-command), or [yours, moved](move-the-host.md).

## On a Mac

- **With FileVault on** (`fdesetup status`) it is away after each restart until a person types a password that unlocks its disk. The account `system` cannot. The operator decides whether to accept that; never advise against FileVault.
- **One that sleeps is away too**: the operator sets it not to. A serving Host [holds off idle sleep only](../../packages/host/docs/launchd.md#a-mac-stays-awake).
- **It takes no Checks or Attempts of another Host**, only website turns, and none of Muse.
- **A Host on it is [a trial, not supported](install-on-macos.md)**, unproven with a real Account, a night or x86_64.

## Undo

1. Take only this machine out of System's settings: [Checks](../../packages/verification/docs/other-machines.md#take-it-back), [Attempts](../../packages/runtime/docs/other-machines.md#take-it-back). **First let the Attempts there end**: no other machine can end them. Stop a Host that runs there, and on a Mac [remove its property list](install-on-macos.md#run-it).
2. **Operator, Linux:** `sudo loginctl disable-linger system`, `sudo loginctl terminate-user system`, `sudo deluser --remove-home system`. The home can stay behind: only when `id system` says `no such user`, run `sudo rm -r /home/system`. Then take back [its bubblewrap](when-something-fails.md#the-bubblewrap-of-a-workers-account).
   **Operator, Mac:** turn Remote Login off, unless somebody else uses it, then `sudo sysadminctl -deleteUser system`.
3. On the Host's machine, remove the entry in `~/.ssh/config` and `~/.ssh/system-builder.known_hosts`. With the last machine, delete the key pair too.
