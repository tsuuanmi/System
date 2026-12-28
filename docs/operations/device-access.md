---
summary: See which devices have a token, renew one, take one back, and know who can reach the address and what a token leaves open
related: ["[[docs/operations/mcp-over-tailnet]]", "[[docs/operations/other-devices]]", "[[docs/operations/check-what-is-open]]"]
---
# Look after the devices

For devices added as in [Use System's MCP tools from a device](mcp-over-tailnet.md). **Coordinator** steps are on the Host's machine, **operator** steps on the device.

## See which there are

- The entries under `devices` of the `mcp` row in `~/.system/cordis.patch.yml`.
- The Works a device gave: `system work show --work <id>` has its name as `submittedFrom`.
- The Host records no reading.

## Renew one

Decide again each month. **Coordinator:** change `until` and save.

For a new token:

1. **Operator:** make it as in step 1 of [Add a device](mcp-over-tailnet.md#add-a-device) and keep that terminal open.
2. **Coordinator:** replace the digits of the entry and save.
3. **Operator:** in that terminal, remove the registration of each client, under the name you gave it, then [register again](mcp-over-tailnet.md#register-the-client):

   ```sh
   claude mcp remove --scope user system
   codex mcp remove system
   agy mcp remove system
   ```

## Take one back

1. **Coordinator:** remove the entry from `devices` and save. To end every device, set `disabled: true` on the row. Within a few seconds, without a restart, the token is refused, also for a client that is connected. The other entries go on; after the last one is gone the address no longer answers. A `disabled` row stays listed in `settings.pendingRestart`.
2. **Operator:** see it, before you remove anything. Without a token the answer is `401` whether the entry is there or not, so a new terminal needs `T` again. Where Codex CLI was used: `T=$(cat ~/.system-token)`. Otherwise run `read -rs T`, paste the token and press Enter; the client's file holds it after `Bearer` (`~/.claude.json` for Claude Code, `~/.gemini/config/mcp_config.json` for Antigravity CLI). `echo ${#T}` must print `64`. Then step 2 of [Try it](mcp-over-tailnet.md#try-it) must print `401`, or `000` when it does not connect.
3. **Operator:** remove each registration with the commands above, the token file of Codex CLI with `rm ~/.system-token`, and [the skills](device-skills.md#remove-them) where you linked them.
4. **Coordinator:** `system host status` must have no `settings.reason`. **An SSH key of the device still submits** while `names` of the `machines` row lists its name: [take it back too](connect-with-an-ssh-key.md#take-back-a-key-that-submits).

## What is left open

**Who can reach the address:** every program on every device that the policy of the network allows to that port, the Host's machine included. Tailscale's login is not checked, since every such program would pass it: the token alone decides.

**The process itself** listens on 127.0.0.1, on a free port at each start. Other accounts of the Host's machine can connect to it, and in [userspace networking](tailscale.md#on-a-shared-machine) your devices. Without a random path, which only the row and its command of `tailscale serve` are given, it answers them 403, so they cannot even try a token. Two limits:

- On Linux they can read that path from the arguments of the command, unless `/proc` hides other users' processes ([as for the dashboard](../../packages/ui/docs/settings.md#the-path)). A token is still needed.
- An account that holds very many connections open can keep your devices out.

**The token:**

- There is no limit on how often one is tried: make each with `openssl rand -hex 32`, not by hand.
- Root on either machine can read what passes there.
- It is sent with each request. Whoever answers on the port in the moment between the end of the process and the end of the command of `serve` could read one, and so could whoever does where [that command stays](../../packages/ui/docs/settings.md#the-address).
- The client keeps it in a file or in the environment of its user, and every program of that user can read it.

The way back from each: [take the entry out](#take-one-back), and make a new token.

## Tried

On 2026-12-26 with a scratch Host on Linux behind a real `tailscale serve`, and on 2026-12-27 on an installed Host, from a Mac and a Linux machine:

- No token, a wrong one and one past its last day gave 401. An entry taken out was refused within about 8 seconds. The same submission sent twice gave one Work.
- Another user ID on the Host's machine could read the path but not the server's environment, and got 403 without the path and 401 with it.
- Claude Code gave `investigate` and `research` Works from both, which ended well. Codex CLI 0.171.0 and Antigravity CLI 1.6.4 registered, submitted and removed the registration on the Host's machine only. The limit of unfinished Works was tried over HTTP on that machine only: the fourth was refused.

There the `machines` row listed each device that submitted too; one that only its entry names was tried with a stand-in for `tailscale`.

Not tried: Codex CLI or Antigravity CLI on a Mac, a `development` Work from a device, use over days, and the example of a first Work in its words.
