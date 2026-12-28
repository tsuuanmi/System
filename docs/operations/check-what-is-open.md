---
summary: Take a device away from the network, and check that nothing of System or Tailscale on the Host's machine is open to others
related: ["[[docs/operations/other-devices]]", "[[docs/operations/tailscale]]", "[[docs/operations/device-access]]"]
---
# Take a device away, and check what is open

## Take a device away

1. **Operator:** [remove the device](https://tailscale.com/docs/features/access-control/device-management/how-to/remove) from the network.
2. Take back each token and SSH key it held, as in [Keys](other-devices.md#keys): removing the device removes neither its entry of the `mcp` row nor its line in `authorized_keys`.
3. Run the check.

## The check

**Coordinator**, on the Host's machine, as the Host's user; again after each change of a device, a key, the policy or Tailscale. The block only reads. It prints no key, no command line of a process and no secret but those of line 3; a login key's own `command="…"` is printed as it is written.

**Its output names your devices: keep it out of anything public.** Line 3 also holds the random path of the dashboard and of the tools, where they are served. It may be shown to your own agent session, and to nobody else.

```sh
sock="$HOME/.local/run/tailscale/tailscaled.sock"
ts() { if [ -S "$sock" ]; then "$HOME/.local/bin/tailscale" --socket="$sock" "$@"; else tailscale "$@"; fi; }
echo '== 1 directories'; stat -c '%a %U %n' "$HOME/.local/run/tailscale" "$HOME/.local/share/tailscale" "${SYSTEM_HOME:-$HOME/.system}"
echo '== 2 tailscaled'; ps -ww -C tailscaled -o user=,args= | awk '{ out = $1; gsub(/-tun +/, "-tun=")
  for (i = 2; i <= NF; i++) if (match($i, /^--?(tun=userspace-networking|socks5-server|outbound-http-proxy-listen)/))
    out = out " " substr($i, 1, RLENGTH); print out }'
echo '== 3 serve'; ts serve status --json
echo '== 4 your processes that listen'
ss -ltnpH | awk 'match($0, /pid=[0-9]+/) { print substr($0, RSTART + 4, RLENGTH - 4), $4 }' | sort -u |
  while read -r pid address; do echo "$address $pid $(ps -o comm= -p "$pid")"; done
echo '== 5 SSH keys'
awk '!/^[ \t]*(#|$)/ {
  options = $0; sub(/(ssh-|ecdsa-|sk-)[^ \t]*[ \t]+AAAA.*/, "", options)
  gsub(/[Ee][Nn][Vv][Ii][Rr][Oo][Nn][Mm][Ee][Nn][Tt]="([^"\\]|\\.)*"/, "environment=(hidden)", options)
  note = $0; sub(/.*(ssh-|ecdsa-|sk-)[^ \t]*[ \t]+AAAA[^ \t]*/, "", note)
  print "line " NR ": " (options ~ /[^ \t]/ ? options : "NO OPTIONS") " |" note }' "$HOME/.ssh/authorized_keys"
echo '== 6 devices'; ts status
```

| Line | It must say | When it does not |
| --- | --- | --- |
| 1 | `700` and your user for each directory. With the package install the first two do not exist | `chmod 700 <directory>`; for another owner, stop and ask the operator |
| 2 | Your `tailscaled` with `--tun=userspace-networking` on a shared machine, and no `--socks5-server` or `--outbound-http-proxy-listen` | Take the option out of the unit and restart it |
| 3 | `{}`, or only what you meant to serve, at the top or under `Foreground`, and no `true` under `AllowFunnel`. The address and port of each target under `Proxy` or `TCPForward` are on `127.0.0.1` or `localhost` and in line 4, `localhost` read as `127.0.0.1`. A `unix:` target is not in line 4: it is right when the directory of its socket is `700` and yours | **Operator:** turn off what is not so ([serve](https://tailscale.com/docs/features/tailscale-serve), [funnel](https://tailscale.com/docs/features/tailscale-funnel)). On a shared machine another account can take a free port and receive what `serve` passes on |
| 4 | Every address where a process of yours listens. One that begins with `127.`, `[::1]:` or `[::ffff:127.` stays on this machine (and, in userspace networking, your devices). Any other is open to the whole local network: `tailscaled` is expected there; of each other one the operator says whether it is known and meant | [Below](#a-process-open-to-the-local-network) |
| 5 | Every key for System has `restrict`, `expiry-time="…"` and `command="… system mcp --read-only"` or `… --submit <machine>"`. The one that approves merges has `restrict` and `command="… approve.ts <checkout>"`, and needs no date. None has `port-forwarding`, `agent-forwarding` or `X11-forwarding`, which open forwarding again. Every other line is a login key you know; `NO OPTIONS` limits it in nothing | [Revoke](connect-with-an-ssh-key.md#revoke-a-key) a key you do not know, or one for System that lacks one of these or allows more |
| 6 | Only devices you know | [Take it away](#take-a-device-away) |

On a Mac, line 1 is `stat -f '%Lp %Su %N'`, and `lsof -nP -iTCP -sTCP:LISTEN` takes the place of line 4, since `ss` is not there. The rest of the Mac form has not been worked out.

### A process open to the local network

It is System's when its working directory (`readlink /proc/<pid>/cwd`) is in the Host home or a checkout of System: stop it by its number and start it on this machine only. A program of System started from another directory is not seen that way: where the directory does not tell, ask the operator. Stop nothing else without the operator's word.

## Tried

On one shared Linux machine with `tailscaled` 1.102.4 as an ordinary user, line 3 with `--json` only by itself. The hiding of `environment=`, a tab before a key and `--tun` with a space saw made-up input only. `funnel` and the removal of a device were read on Tailscale's pages, not tried.
