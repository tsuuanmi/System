---
summary: Join the Host's machine and your devices with Tailscale so that nobody else gets in - with or without administrator rights, on a shared machine, and the policy
related: ["[[docs/operations/other-devices]]", "[[docs/operations/check-what-is-open]]", "[[docs/operations/mcp-over-tailnet]]"]
---
# Join your devices with Tailscale

First choose the way: [with administrator rights](#install-with-administrator-rights) on a machine that is yours alone, [without them](#install-without-them) where you have no `sudo` **and on every shared machine**. Then set [the policy](#the-policy-of-the-network). It worked when [the check](check-what-is-open.md#the-check) says what it must.

## Install with administrator rights

**Operator:** install the [package](https://tailscale.com/download), run `sudo tailscale up` and sign in. Then install Tailscale on each other device and sign it in to the same network.

Not on a shared machine: there the daemon gives the machine a network interface, through which every account of it can reach your other devices.

## Install without them

Tailscale runs as your user, in [userspace networking](https://tailscale.com/docs/concepts/userspace-networking).

1. **Operator:** take the [static binaries](https://tailscale.com/docs/install/static) and put `tailscale` and `tailscaled` in `~/.local/bin`.
2. **Coordinator:** close the two directories to every other account:
   `install -d -m 700 ~/.local/run/tailscale ~/.local/share/tailscale`
3. **Coordinator:** write `~/.config/systemd/user/tailscaled.service`:

   ```ini
   [Service]
   ExecStartPre=/usr/bin/install -d -m 700 %h/.local/run/tailscale %h/.local/share/tailscale
   ExecStart=%h/.local/bin/tailscaled --tun=userspace-networking --socket=%h/.local/run/tailscale/tailscaled.sock --state=%h/.local/share/tailscale/tailscaled.state
   Restart=on-failure

   [Install]
   WantedBy=default.target
   ```

4. **Coordinator:** run `systemctl --user daemon-reload`, `systemctl --user enable --now tailscaled` and `loginctl enable-linger "$USER"`. Without linger the daemon stops when you log out. **Operator:** where that is refused, an administrator runs `sudo loginctl enable-linger <user>`.
5. **Operator:** sign the machine in and open the address it prints:
   `~/.local/bin/tailscale --socket="$HOME/.local/run/tailscale/tailscaled.sock" up`

Every later `tailscale` command takes that `--socket`. SSH from this machine to another device needs a [`ProxyCommand`](add-a-machine.md#3-name-the-machine).

## On a shared machine

- **Keep the directory of the socket closed (0700).** `tailscaled` makes its socket with mode 0666, so only the directory keeps other accounts out. One that can open the socket can connect to any device of your network as this machine, with no further right. A deleted directory is made again as 0755: the `ExecStartPre` line closes it at each start, so restart the unit after deleting it.
- **Keep the state directory closed too:** the state file holds the machine's key of the network.
- **Use no proxy option.** `--socks5-server` and `--outbound-http-proxy-listen` open a port that every account of the machine can use.
- **Know what your devices reach.** A connection from a device of your network arrives at the loopback address, so that device reaches **every port of 127.0.0.1**, your own (SSH among them) and other accounts', even without `tailscale serve`. Sign in only your devices, and narrow them in the policy to the ports you mean. For the dashboard, see [who can reach it](../../packages/ui/docs/who-can-reach-it.md).
- **A login of the network names the owner of a device**, not who uses it: every account on it passes as that login.
- The machine's administrator (root) can read all of it.

## The policy of the network

**Operator**, in Tailscale's admin console:

1. Edit the [policy](https://tailscale.com/docs/features/access-control/acls). A new network starts with a default rule that allows all devices everything, and rules only add access: **remove that rule**.
2. Allow your own devices to reach the Host's machine on the port of each address that `tailscale serve` gives (8444 in [the guide of the tools](mcp-over-tailnet.md#add-a-device), 8443 in [Open the dashboard](open-the-dashboard.md)), on port 22 where a [job](other-devices.md#jobs-of-another-device) uses SSH, and nothing else to it.
3. Where the Host's machine enters [another machine](add-a-machine.md), also allow port 22 from it to that machine.
4. See a port refused. On the Host's machine listen on one you did not allow, `nc -l 127.0.0.1 8799` (with the package install `nc -l 8799`), and stop it afterwards. From another device `nc -vz -w 5 <Host's address> 8799` must not connect, while a port you allowed does.

A device's [key of the network expires](https://tailscale.com/docs/features/access-control/key-expiry) after 180 days by default, and its connections stop then. For the Host's machine, switch expiry off for that one device, or note the date and sign in again before it.

## Tried

The facts on `tailscaled` come from the source of version 1.102.4 and one shared Linux machine where it runs with that unit. The `ExecStartPre` line was tried by itself. Not tried, only read on Tailscale's pages (2026-12-24): the policy, key expiry, the static binaries and the reach of a network interface. Neither install was carried out from this text, nor the `nc` step.
