---
summary: Join the Host's machine and your devices with Tailscale so that nobody else gets in
related: ["[[docs/operations/other-devices]]"]
---
# Join your devices with Tailscale

Without `sudo`, **and on every shared machine**, install it without administrator rights. Then set the policy and run [the check](check-what-is-open.md#the-check).

## Install with administrator rights

**Operator:** install the [package](https://tailscale.com/download), run `sudo tailscale up` and sign in. Sign each other device in to the same network.

On a shared machine every account could then reach your other devices.

## Install without them

Tailscale then runs as your user, in [userspace networking](https://tailscale.com/docs/concepts/userspace-networking). On Linux with systemd:

1. **Operator:** put `tailscale` and `tailscaled` of the [static binaries](https://tailscale.com/docs/install/static) in `~/.local/bin`.
2. **Coordinator:** write `~/.config/systemd/user/tailscaled.service`:

   ```ini
   [Service]
   ExecStartPre=/usr/bin/install -d -m 700 %h/.local/run/tailscale %h/.local/share/tailscale
   ExecStart=%h/.local/bin/tailscaled --tun=userspace-networking --socket=%h/.local/run/tailscale/tailscaled.sock --state=%h/.local/share/tailscale/tailscaled.state
   Restart=on-failure

   [Install]
   WantedBy=default.target
   ```

3. **Coordinator:** run `systemctl --user daemon-reload`, `systemctl --user enable --now tailscaled` and `loginctl enable-linger "$USER"`. Without linger the daemon stops when you log out; where it is refused, an administrator runs `sudo loginctl enable-linger <user>`.
4. **Operator:** sign the machine in and open the address it prints:
   `~/.local/bin/tailscale --socket="$HOME/.local/run/tailscale/tailscaled.sock" up`

Every later `tailscale` command takes that `--socket`. SSH from this machine to another device needs a [`ProxyCommand`](add-a-machine.md#3-name-the-machine).

## On a shared machine

- **The machine's administrator (root) can read all of it**, the key and what passes through.
- **Keep the directories of the socket and the state closed (0700).** Only its directory protects the socket, and who opens it reaches every device of your network as this machine. The state holds the machine's key. After deleting a directory, restart the unit, which closes it again.
- **Use no `--socks5-server` or `--outbound-http-proxy-listen`:** each opens a port that every account can use.
- **A device of your network reaches every port of 127.0.0.1 here**, other accounts' too, even without `tailscale serve`. Sign in only your devices, and narrow them in the policy. **Every account on a device you sign in passes as your login.**

## The policy of the network

**Operator**, in Tailscale's admin console:

1. Edit the [policy](https://tailscale.com/docs/features/access-control/acls). A new network starts with a rule that allows all devices everything, and rules only add access: **remove that rule**.
2. Allow your own devices to reach the Host's machine on the port of each address that `tailscale serve` gives ([the tools](mcp-over-tailnet.md#add-a-device), [the dashboard](open-the-dashboard.md)), on port 22 where a [job](other-devices.md#jobs-of-another-device) uses SSH, and nothing else to it.
3. Where the Host's machine enters [another machine](add-a-machine.md), allow port 22 from it to that machine.
4. See a port refused: while `nc -l 8799` runs on the Host's machine, `nc -vz -w 5 <Host's address> 8799` from another device must not connect, and an allowed port must. Without the package install use `nc -l 127.0.0.1 8799`. Stop `nc` afterwards.

A device's [key of the network expires](https://tailscale.com/docs/features/access-control/key-expiry) after 180 days by default, and its connections stop. Switch expiry off for the Host's machine alone, or sign in again before the date.
