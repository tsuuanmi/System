---
summary: Which way another device or machine works with System - its role, the way for each job, the key or token it needs, and what System listens on
related: ["[[docs/operations/mcp-over-tailnet]]", "[[docs/operations/tailscale]]", "[[docs/operations/check-what-is-open]]", "[[docs/operations/private-data]]", "[[docs/operations/add-a-machine]]", "[[docs/operations/setup]]"]
---
# Reach a Host from other devices

The **operator** installs Tailscale, signs devices in, changes the policy of the network and does everything with `sudo`. The **Coordinator** does the rest on the Host's machine, as the Host's user. No password, token or private key goes into a chat or a repository.

## The two roles

- **A machine that works for the Host.** The Host can send [turns of a website Account](../../packages/website/docs/other-machine.md) and, when it runs on Linux, [Checks](../../packages/verification/docs/other-machines.md) and [Attempts](../../packages/runtime/docs/other-machines.md) to a machine that is set up for that kind. A Host on macOS refuses the setting for the last two. The Host enters it over SSH: [Add another machine](add-a-machine.md).
- **A device that gives the Host work**, and reads it, through the MCP address with a token of its own: [Use System's MCP tools from a device](mcp-over-tailnet.md). It needs no SSH key.

A machine can have both roles. Whoever gives work names no machine: `work_submit` has no field for one, and the settings of the Host alone decide where a Work runs.

A Host used only on its own machine needs no network. For a device elsewhere, [Tailscale](tailscale.md) is recommended: the devices you sign in form a private network, and no port is opened to the internet.

## Jobs of another device

Each job over SSH needs `sshd` on the Host's machine.

| Job | Who | How |
| --- | --- | --- |
| Read the Host from a session, or submit Works | Operator decides and makes the token, Coordinator adds the entry | [Use the tools from a device](mcp-over-tailnet.md); [what it leaves open](device-access.md#what-is-left-open) |
| The same, where the Host's machine has no Tailscale | Operator decides and makes the SSH key, Coordinator allows it | [Read](connect-with-an-ssh-key.md) or [submit](connect-with-an-ssh-key.md#before-a-key-that-submits) with a key |
| A terminal on the Host's machine | Operator | An ordinary SSH login. Its key [can do everything](#keys) |
| Dashboard on a computer | Operator | [Open it](open-the-dashboard.md) at its HTTPS address. A [page that runs on the computer itself](../../packages/ui/docs/run-by-hand.md) reads with the read-only SSH key |
| Dashboard on a phone | Operator | [On a phone](../../packages/ui/docs/what-it-shows.md#layouts-and-the-phone). [`tailscale serve`](https://tailscale.com/docs/features/tailscale-serve) gives an address inside the network only |
| Approve merges from a page on another device | Operator | [Approve from another device](../../packages/ui/docs/run-by-hand.md#approve-from-another-device) |
| Send a login from your computer to the Host's machine | Operator sends, Coordinator stores | [Send a login](send-a-login.md) |
| Ask a machine that holds private data | Operator there, Coordinator asks | [Ask it without moving the data](private-data.md) |
| Use a session on the Host's machine from the Claude app, without SSH | Operator | [Remote Control](https://code.claude.com/docs/en/remote-control); [open a project directory](open-a-project-directory.md) |
| Another machine for Checks, Attempts or a Host | Both | [Add another machine](add-a-machine.md) |
| Take a device away | Operator | [Take it away, and check](check-what-is-open.md) |

## Keys

Make one token or key for each purpose, on the device that uses it, and never copy it to another. To read or submit, make a token; an SSH key for that is only for a Host's machine without Tailscale.

| Purpose | On the Host's machine | Take it back |
| --- | --- | --- |
| Read or submit | An entry of the `mcp` row: a name, a mode, the SHA-256 of a token and a last day | [Take one back](device-access.md#take-one-back) |
| Read, without Tailscale or for a dashboard that runs on the device | A line in `authorized_keys` with `restrict`, an expiry date and the fixed command `system mcp --read-only` | [Revoke a key](connect-with-an-ssh-key.md#revoke-a-key) |
| Submit, without Tailscale | The same, with `system mcp --submit <machine>` | [Take back a key that submits](connect-with-an-ssh-key.md#take-back-a-key-that-submits) |
| Approve merges from a page on another device | A line with `restrict` and the [fixed command of `approve.ts`](../../packages/ui/docs/run-by-hand.md#approve-from-another-device) | [Revoke a key](connect-with-an-ssh-key.md#revoke-a-key) |
| Enter another machine | The key pair of [Add another machine](add-a-machine.md#1-make-the-key) | [Undo](add-a-machine.md#undo) |

**A key without a fixed command gives a shell as your user**, and so everything System can do. An expiry date, like removing the line, [does not end an open connection](connect-with-an-ssh-key.md#revoke-a-key).

## What System listens on

| What | Where | Who reaches it |
| --- | --- | --- |
| The Host | [`host.sock` in the Host home](../../packages/host/docs/run-the-host.md), no port | Who can open the Host home: keep it 0700 |
| The dashboard | A port of 127.0.0.1 only, or [a socket](../../packages/ui/docs/run-by-hand.md#over-a-socket) | Such a port is open to every account of the machine, unless the program refuses them ([its guard](../../packages/ui/docs/who-can-reach-it.md)), and in userspace networking to your devices |
| The tools over HTTP, where the `mcp` row lists a device | A port of 127.0.0.1 only | [Who can reach it](device-access.md#what-is-left-open), also how another account can keep your devices out |

**Put nothing of System on `0.0.0.0`, and never use `tailscale funnel`**, which [serves the public internet](https://tailscale.com/docs/features/tailscale-funnel). To see that it is so: [the check](check-what-is-open.md#the-check).
