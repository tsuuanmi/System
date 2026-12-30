---
summary: What a device's token or key may be, how to take a device away, and how to check that nothing on the Host's machine is open to others
related: ["[[docs/operations/tailscale]]", "[[docs/operations/mcp-over-tailnet]]"]
---
# Take a device away, and check what is open

The **operator** runs the network and does everything with `sudo`. No password, token or private key goes into a chat or a repository. Make one token or key for each purpose, on the device that uses it, and never copy it to another. **A key without a fixed command gives a shell as your user**, and so everything System can do. **Put nothing of System on `0.0.0.0`, and never use `tailscale funnel`**, which serves the public internet.

## Take a device away

1. **Operator:** [remove the device](https://tailscale.com/docs/features/access-control/device-management/how-to/remove) from the network.
2. Take back each token and SSH key it held ([a token](mcp-over-tailnet.md#take-one-back), [a key that submits](connect-with-an-ssh-key.md#take-back-a-key-that-submits), [another key](connect-with-an-ssh-key.md#revoke-a-key)): step 1 does not.
3. Run the check.

## The check

**Coordinator**, on the Host's machine, as the Host's user, after each change of a device, a key, the policy or Tailscale. The block only reads.

**Show its output to nobody but your own agent session:** it names your devices, line 3 holds the secret path of the dashboard and of the tools, and line 5 prints each key's `command="…"`.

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
| 1 | `700` and your user. With the package install the first two do not exist | `chmod 700 <directory>`; for another owner, ask the operator |
| 2 | On a shared machine your `tailscaled` with `--tun=userspace-networking`. Nowhere `--socks5-server` or `--outbound-http-proxy-listen` | Correct the unit and restart it |
| 3 | `{}`, or only what you meant to serve, also under `Foreground`, and no `true` under `AllowFunnel`. The address and port of each target are in line 4, `localhost` read as `127.0.0.1`, or a `unix:` socket in a `700` directory of yours | **Operator:** turn it off. Another account can take a free port and receive what [`serve`](https://tailscale.com/docs/features/tailscale-serve) passes on |
| 4 | Addresses that begin with `127.`, `[::1]:` or `[::ffff:127.`. Any other is open to the local network, which is expected only of `tailscaled`: name each other one to the operator | [Below](#a-process-open-to-the-local-network) |
| 5 | A key for System has `restrict`, `expiry-time="…"` and `command="… system mcp --read-only"` or `… --submit <machine>"`; one with `command="… approve.ts <checkout>"` [can merge](../../packages/ui/docs/merge-command.md), and no page uses it: keep it only if you do, with `restrict`. None has `port-forwarding`, `agent-forwarding` or `X11-forwarding`. Every other line is a login key you know | [Revoke it](connect-with-an-ssh-key.md#revoke-a-key) |
| 6 | Only devices you know | [Take it away](#take-a-device-away) |

On macOS, line 1 is `stat -f '%Lp %Su %N'` and line 4 is `lsof -nP -iTCP -sTCP:LISTEN`. The rest of the macOS form is not worked out.

### A process open to the local network

It is System's when its working directory (`readlink /proc/<pid>/cwd`) is in the Host home or a checkout of System: stop it by its number and start it on 127.0.0.1 only. A program of System started from another directory is not seen that way: where the directory does not tell, ask the operator. Ask the operator whether each other one is known and meant, and stop none without their word.

## What the address of the tools leaves open

- **The address** is open to every program on each device that the policy allows and on the Host's machine: the token alone decides.
- **The process** listens on 127.0.0.1, where other accounts of the Host's machine can connect, and in [userspace networking](tailscale.md#on-a-shared-machine) your devices. They need a secret path, which other accounts can read from the arguments of `tailscale serve` unless `/proc` hides them, and still a token. An account that holds very many connections open can keep your devices out.
- **The token** can be guessed at without limit: never make it by hand. Root on either machine and every program of the client's user can read it. So could whoever takes the port in the moment between the end of the process and of `serve`, or where [that command stays](../../packages/ui/docs/settings.md#the-address).
