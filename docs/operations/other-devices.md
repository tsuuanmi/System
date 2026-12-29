---
summary: Which way another device works with System, how its key is taken back, and what System listens on
related: ["[[docs/operations/tailscale]]", "[[docs/operations/check-what-is-open]]"]
---
# Reach a Host from other devices

The **operator** runs the network and does everything with `sudo`. The **Coordinator** does the rest on the Host's machine, as the Host's user. No password, token or private key goes into a chat or a repository.

- **A machine that works for the Host.** The Host enters it over SSH and sends it [turns of a website Account](../../packages/website/docs/other-machine.md) or, from a Host on Linux only, [Checks](../../packages/verification/docs/other-machines.md) and [Attempts](../../packages/runtime/docs/other-machines.md): [Add another machine](add-a-machine.md). The settings of the Host alone decide where a Work runs.
- **A device that gives the Host work**, or reads it, with a token of its own.

Join them in a private network, [Tailscale](tailscale.md): it opens no port to the internet.

## Jobs of another device

Make one token or key for each purpose, on the device that uses it, and never copy it to another. A job over SSH needs `sshd` on the Host's machine.

| Job | Way | Take it back |
| --- | --- | --- |
| Read the Host, or submit Works | [A token](mcp-over-tailnet.md) | [Its entry](device-access.md#take-one-back) |
| The same without Tailscale | [An SSH key](connect-with-an-ssh-key.md) | [The key](connect-with-an-ssh-key.md#take-back-a-key-that-submits) |
| See the dashboard | [Its HTTPS address](open-the-dashboard.md), or [a page on the device](../../packages/ui/docs/run-by-hand.md) with a reading SSH key | [The key](connect-with-an-ssh-key.md#revoke-a-key) |
| Approve merges | [An SSH key for this alone](../../packages/ui/docs/run-by-hand.md#approve-from-another-device) | [The key](connect-with-an-ssh-key.md#revoke-a-key) |
| A terminal | An ordinary SSH login | [The key](connect-with-an-ssh-key.md#revoke-a-key) |

**A key without a fixed command gives a shell as your user**, and so everything System can do.

## What System listens on

- **The Host:** [`host.sock` in the Host home](../../packages/host/docs/run-the-host.md), no port. Keep the Host home 0700.
- **The dashboard:** a port of 127.0.0.1 or a socket ([who can reach it](../../packages/ui/docs/who-can-reach-it.md)).
- **The tools over HTTP**, once a device has an entry: a port of 127.0.0.1 ([who can reach it](device-access.md#what-is-left-open)).

**Put nothing of System on `0.0.0.0`, and never use `tailscale funnel`**, which serves the public internet. [The check](check-what-is-open.md#the-check) shows whether it is so.
