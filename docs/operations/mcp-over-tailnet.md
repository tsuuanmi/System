---
<<<<<<< HEAD
summary: Give a device of your tailnet System's MCP tools, renew or take back its token, and what to do when it does not get through
related: ["[[docs/operations/check-what-is-open]]"]
=======
summary: Give a device of your tailnet System's MCP tools
>>>>>>> 04d38eabad5eb2fe03519eed81dac32c589c28cc
---
# Use System's MCP tools from a device of your tailnet

A client on another computer of your Tailscale network reaches the Host at one HTTPS address, with a token of its own. The **Coordinator** acts on the Host's machine, the **operator** on the device. `laptop` and `8444` are examples.

## What you need first

- [Tailscale](tailscale.md) on both machines.
- [HTTPS certificates](https://tailscale.com/docs/how-to/set-up-https-certificates) turned on in its admin console. **This publishes the names of the machines and of the tailnet in a public ledger.**
- For a device that submits: private files [hidden from the Workers](connect-with-an-ssh-key.md#before-a-key-that-submits), steps 1 to 3 there.

## Turn it on at the Host

**Coordinator:**

1. `rows` of `system host status` must list `mcp`; otherwise [update](update.md) first.
2. Choose a port that is not the dashboard's.
3. If `tailscale` is not on the Host's `PATH`, or its daemon has a socket of its own, set `serve.command` as [for the dashboard](open-the-dashboard.md).

## Add a device

1. **Operator.** Make a token for this device alone:

   ```sh
   curl -fsSL https://raw.githubusercontent.com/tsuuanmi/System/main/install.sh | bash -s -- --role client
   T=$(cat "${SYSTEM_HOME:-$HOME/.system}/mcp/token")
   ```

   Give the Coordinator only the line `sha256:…` that is printed: the token goes into no chat. Keep this terminal open for `T`.

2. **Coordinator.** Add the entry to `~/.system/cordis.patch.yml`, in place of a `[]` that stands there:

   ```yaml
   - id: mcp
     config:
       serve: { https: 8444 }
       devices:
         - { name: laptop, mode: submit, token: '<the line sha256:…>', until: <YYYY-MM-DD> }
   ```

   `mode` is [`read-only` or `submit`](#what-a-token-may-and-may-not-do). `until` is the last day it holds, in the Host's time zone: choose one month ahead. `works: <n>` limits the unfinished Works of a device that submits; the default is [the Host's](../../packages/host/docs/other-machines.md), 3.

3. A running Host applies it and logs `mcp: the address is served …`. Give the address to the operator.
4. **Operator.** Allow the device that port in [the policy](tailscale.md#the-policy-of-the-network).

## Register the client

**Operator**, in the terminal of step 1. Use another name where a client has a server named `system` already.

- **Claude Code** asks a script for the header, so its settings hold no token. The script of step 1, run again with `--url https://<host>.<tailnet>.ts.net:8444/mcp`, prints the command filled in. Remove it with `claude mcp remove --scope user system`:

  ```sh
  claude mcp add-json --scope user system '{"type":"http","url":"https://<host>.<tailnet>.ts.net:8444/mcp","headersHelper":"<home>/.system/mcp/headers.sh"}'
  ```

- **Codex CLI** reads it from a variable: repeat the `export` in each terminal where you start it. Remove it with `codex mcp remove system`:

  ```sh
  export SYSTEM_MCP_TOKEN="$(cat "${SYSTEM_HOME:-$HOME/.system}/mcp/token")"
  codex mcp add system --url https://<host>.<tailnet>.ts.net:8444/mcp --bearer-token-env-var SYSTEM_MCP_TOKEN
  ```

- **Antigravity CLI** keeps it in `~/.gemini/config/mcp_config.json`. Remove it with `agy mcp remove system`:

  ```sh
  agy mcp add --header "Authorization: Bearer $T" system https://<host>.<tailnet>.ts.net:8444/mcp
  ```

**While a command with the token in it runs, other users of the device can read it.** Have each client [ask before a tool that writes](connect-a-coordinator.md). An unattended session stops there: [allow only the tools it needs](connect-a-coordinator.md#an-unattended-session).

The device can also have [System's skills](connect-a-coordinator.md#on-a-device-without-a-host).

## Try it

The last line must be `200`, and without the `Authorization` header `401`.

```sh
curl -sS -w '\n%{http_code}\n' -X POST https://<host>.<tailnet>.ts.net:8444/mcp -H "Authorization: Bearer $T" \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

Then ask for `status` in the client. Anything else: [When a device does not get through](when-something-fails.md#a-device-does-not-get-through).

## Give work from the device

[Private text](private-data.md) goes into no Work. With mode `submit` the client:

1. calls `status` and picks a Project with a work list ([make one](list-of-the-work.md#change-the-list) on the Host's machine, or add a Project for research with `project_add`);
2. picks an item of it, or adds one with `todo_add`;
3. calls `work_submit` once, with the `key` `<item>/<n>` and, without a repository, its `project` ([Submit once](submit-and-follow.md));
4. follows it with `work_wait` and reads it with `work_show`.

A repository is a full path on the Host's machine, and the Worker sees no file of the device. **With a [`research`](ask-for-research.md) Work the Project's Memory can reach outside websites**: choose a Project where that is allowed.

## Renew one

Decide again each month. **Coordinator:** change `until`. For a new token the **operator** removes `~/.system/mcp/token`, [makes another](#add-a-device) and [registers again](#register-the-client), and the Coordinator replaces the digits of the entry.

## Take one back

1. **Coordinator:** remove the entry and save; to end every device, set `disabled: true` on the row. Within seconds the token is refused, also for a connected client.
2. **Operator:** in a new terminal, `read -rs T` and paste the token; `echo ${#T}` must print `64`. [Try it](#try-it) must now print `401`, or `000` after the last device. Only then remove each registration, the token file and the skills.
3. **Coordinator:** `system host status` must have no `settings.reason`. **An SSH key of the device still submits** while `names` of the `machines` row lists its name: [take it back too](connect-with-an-ssh-key.md#take-back-a-key-that-submits).

## What a token may and may not do

- **Both modes** read `status`, Works with their Tasks, logs and results, research, Projects with their topics, and work lists. What is read goes to the provider of the client.
- **`submit`** also submits Works, but none of the Workflow `operations` ([why](../../packages/host/docs/other-machines.md)), adds and changes items of a work list, and adds Projects for research and topics. **Its Work can [publish without a question](connect-with-an-ssh-key.md#before-a-key-that-submits).**
- **Neither** publishes a Work again, cancels one, lists the Accounts, changes settings, merges or releases.
