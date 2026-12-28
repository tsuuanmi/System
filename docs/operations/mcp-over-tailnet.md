---
summary: Give a device of your tailnet System's MCP tools - turn the address on, add the device, register its client, try it, give work
related: ["[[docs/operations/other-devices]]", "[[docs/operations/tailscale]]", "[[docs/operations/device-access]]", "[[docs/operations/device-faults]]", "[[docs/operations/device-skills]]", "[[docs/operations/setup]]"]
---
# Use System's MCP tools from a device of your tailnet

The **Host's machine** runs the System Host. A **device** is another computer of your Tailscale network (tailnet) that reads or gives work through its tools. Its client registers one HTTPS address inside the tailnet and sends a token of its own. The **operator** is you; the **Coordinator** is the agent session on the Host's machine.

Replace what stands in `<...>`. `laptop` is an example name and `8444` an example port. For a terminal, a dashboard on the device or a Host's machine without Tailscale you still need [SSH](other-devices.md#jobs-of-another-device).

## What you need first

| What | Where | Who |
| --- | --- | --- |
| [Tailscale](tailscale.md), both machines in one tailnet | Both | Operator |
| [HTTPS certificates](https://tailscale.com/docs/how-to/set-up-https-certificates) turned on for the tailnet, which [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) needs. **The names of the machines and of the tailnet are then published in a public ledger** | Tailscale's admin console | Operator |
| A [policy](tailscale.md#the-policy-of-the-network) that lets the device reach the port | Tailscale's admin console | Operator |
| Claude Code, Codex CLI or Antigravity CLI, signed in | Device | Operator |
| For a device that submits: private files [hidden from the Workers](setup.md#submit-from-another-device), step 1 there. Nothing else of that section is needed | Host's machine | Operator decides, Coordinator sets it up |

## Turn it on at the Host

**Coordinator, on the Host's machine**, once.

1. Run `system host status`. `rows` must list `mcp`; an older release ignores or refuses the entry, so [update](setup.md#update-and-go-back) first.
2. Choose a port that is not the [dashboard's](setup.md#open-the-dashboard).
3. If `tailscale` is not on the Host's `PATH`, or its `tailscaled` has a socket of its own, note the command for `serve.command`, written as [for the dashboard](setup.md#open-the-dashboard).

The row serves nothing until it has a device.

## Add a device

1. **Operator, on the device.** Make a token for this device alone and take its SHA-256:

   ```sh
   T=$(openssl rand -hex 32)
   printf %s "$T" | shasum -a 256
   ```

   Give the Coordinator only the 64 hex digits that the second command prints. The token stays on the device and goes into no chat. Keep this terminal open: the next sections use `T`.

2. **Coordinator, on the Host's machine.** Add the entry to `~/.system/cordis.patch.yml`, in place of a `[]` that stands there:

   ```yaml
   - id: mcp
     config:
       serve: { https: 8444 }
       devices:
         - { name: laptop, mode: submit, token: 'sha256:<the 64 hex digits>', until: <YYYY-MM-DD> }
   ```

   `mode` is [`read-only` or `submit`](#what-a-token-may-and-may-not-do). `until` is the last day the entry holds, in the Host's time zone: choose one month ahead. Each further device is a further line, with a name and token of its own. `works: <n>` for a device that submits is the most Works it may have unfinished at once; without it the [limit of the Host](../../packages/host/README.md#other-machines) holds, 3 by default. [All settings](../../packages/mcp/README.md#over-http).

3. A serving Host applies the change without a restart. Its log says `mcp: the server runs at …`, then `mcp: the address is served on port 8444 …`, with the address. Give the address to the operator.
4. **Operator, in Tailscale's admin console.** Allow the device to reach that port in [the policy](tailscale.md#the-policy-of-the-network).

## Register the client

**Operator, on the device**, in the terminal of step 1, for each client you use. The address ends in `/mcp`. Where a client already has a server named `system`, as from an SSH key, use another name, such as `system-https`, here and in the tool permissions below.

Claude Code ([MCP](https://code.claude.com/docs/en/mcp.md)):

```sh
claude mcp add --transport http --scope user system https://<host>.<tailnet>.ts.net:8444/mcp --header "Authorization: Bearer $T"
```

Codex CLI reads the token from a variable each time it starts, so keep it in a file that only you can read:

```sh
(umask 077; printf %s "$T" > ~/.system-token)
codex mcp add system --url https://<host>.<tailnet>.ts.net:8444/mcp --bearer-token-env-var SYSTEM_MCP_TOKEN
export SYSTEM_MCP_TOKEN="$(cat ~/.system-token)"     # in each terminal where you start Codex CLI
```

Antigravity CLI, which has only your user's own file of servers:

```sh
agy mcp add --header "Authorization: Bearer $T" system https://<host>.<tailnet>.ts.net:8444/mcp
```

**While an `add` command runs, or a `curl` command below with the token, other users of the device can read the token** in its arguments. Claude Code and Antigravity CLI then keep it in a file of your user. Have each client ask before a tool that writes, as in [Connect a Coordinator](setup.md#connect-a-coordinator).

The server tells the client how to use its tools. The skills `system` and `intent` say more: [link them](device-skills.md) if you want. A device reads each path that they put under `~/.system/current/` in `~/system-skills/` instead.

## Try it

**Operator, on the device.**

1. Without a token the address answers `401`:

   ```sh
   curl -sS -o /dev/null -w '%{http_code}\n' -X POST https://<host>.<tailnet>.ts.net:8444/mcp
   ```

2. With it, it lists the tools. The last line is the status: `200` is right, `401` says the token is refused.

   ```sh
   curl -sS -w '\n%{http_code}\n' -X POST https://<host>.<tailnet>.ts.net:8444/mcp -H "Authorization: Bearer $T" \
     -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
     -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
   ```

3. In the client, ask for `status`. Only a device that submits lists `work_submit`, `todo_add` and `todo_change`. Neither mode lists `work_publish` or `account_list`.

Anything else: [When a device does not get through](device-faults.md).

A session that nobody watches stops when the client asks whether a tool may be used. Allow the tools it needs, and only those:

```sh
claude -p 'List the Works of System' --allowedTools mcp__system__work_list
codex exec -c 'mcp_servers.system.tools.work_list.approval_mode="approve"' 'List the Works of System'
agy -p 'List the Works of System' --settings '{"permissions":{"allow":["mcp(system/work_list)"]}}'
```

For more tools: Claude Code takes a list with commas, Codex CLI one `-c` for each, Antigravity CLI one entry of `allow` for each.

## Give work from the device

The device needs the mode `submit`. Tell your client what you want done. [Private text](private-data.md) goes into no Work.

A small `research` question makes a good first Work: it changes no repository. It needs:

- a Project with a work list: in `status`, one with a `list` in `todo`. Where none has one, the Coordinator [makes it](change-the-work-list.md) on the Host's machine. The Project's Memory goes along with the question and can reach outside websites: choose a Project where that is allowed;
- two Accounts that can do [research](work-and-clients.md#ask-for-research), or one when you ask for one report. The Coordinator knows which can.

You can say this as it stands:

```text
Use System. Show me which Projects have a work list that can be read and let me choose one. Then add an item to its list
and submit one research Work for it, with the key of that item: which release line of Node.js has long-term support
today, and until when does it get security fixes, by the pages of the Node.js project? Wait for the Work to end, then
give me the answer with its sources.
```

For any Work, the client:

1. calls `status`, which shows what runs and each work list;
2. picks the item the Work is for, or adds one with `todo_add`;
3. calls `work_submit` once, with the `key` `<item>/<n>` and, without a repository, its `project` ([Submit once](work-and-clients.md#submit-once));
4. follows it with `work_wait` and reads the result with `work_show`.

A repository is a full path on the Host's machine, and the Worker sees no file of the device. [Write the Task](work-and-clients.md#write-a-task) so.

## What a token may and may not do

| With the tools | [`read-only`](../../packages/mcp/README.md#read-only-mode) | [`submit`](../../packages/mcp/README.md#submit-mode) |
| --- | --- | --- |
| Read `status`, Works with their Tasks, logs and results, research and work lists | Yes | Yes |
| Submit a Work; add and change items of a work list | No | Yes, but no Work of the Workflow `engineering` ([why](../../packages/host/README.md#other-machines)) |
| Publish a Work again, cancel one, list the Accounts, change settings, merge, release | No | No: only on the Host's machine |

What a session reads goes to the provider of its client. A Work given with `submit` can itself [open a pull request or comment on one](setup.md#submit-from-another-device), with no further question.

To see the devices, renew one or take it back, and to know who can reach the address: [Look after the devices](device-access.md).
