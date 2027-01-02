---
summary: Give a device of your tailnet System's MCP tools, renew or take back its token, and what to do when it does not get through
---
# Use System's MCP tools from a device of your tailnet

The **Coordinator** acts on the Host's machine, the **operator** on the device. `laptop` and `8444` are examples.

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

   Give the Coordinator only the printed line `sha256:…`, never the token. Keep this terminal open for `T`.

2. **Coordinator.** Add the entry to `~/.system/cordis.patch.yml`, in place of a `[]` that stands there:

   ```yaml
   - id: mcp
     config:
       serve: { https: 8444 }
       devices:
         - { name: laptop, mode: submit, token: '<the line sha256:…>', until: <YYYY-MM-DD> }
   ```

   `mode` is [`read-only` or `submit`](#what-a-token-may-and-may-not-do). `until` is the last day it holds, in the Host's time zone: choose one month ahead. What the device still has open after it, a wait or a subscription, ends within seconds and tells nothing more. `works: <n>` limits the unfinished Works of a device that submits; the default is [the Host's](../../packages/host/docs/other-machines.md), 3.

   **Only when the operator says so**, `notes` names the Projects whose notes a device with `submit` reads and adds to, and of whose work lists it is told the [questions to the operator and the answers](coordinator-notes.md#from-another-device), and whose goals it is told and sets on items:

   ```yaml
         - { name: laptop, mode: submit, notes: [garden], token: '<the line sha256:…>', until: <YYYY-MM-DD> }
   ```

   Without it, or with `[]`, the device gets none. With the line above, `laptop` reads all of [the three notes](coordinator-notes.md#the-notes) of `garden` and adds lines to `coordinator.md` and `handoff.md`; with `replaces` such a line [can take out an older one](coordinator-notes.md#read-and-add-through-system), the operator's too. **All of a note that it reads goes to the provider of its client**. **A Host of a release that does not know `notes` does not boot with it:** put it in after the [update](update.md#what-closes-the-way-back), and take it out before you go back.

3. A running Host applies it and logs `mcp: the address is served …`. Give the address to the operator.
4. **Operator.** Allow the device that port in [the policy](tailscale.md#the-policy-of-the-network).

## Register the client

**Operator**, in the terminal of step 1. Use another name where a client has a server named `system` already.

- **Claude Code** asks a script for the header, so its settings hold no token. The script of step 1 with `--url <address>` prints the command filled in. Remove it with `claude mcp remove --scope user system`:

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

## Try it

The last line must be `200`, and without the `Authorization` header `401`.

```sh
curl -sS -w '\n%{http_code}\n' -X POST https://<host>.<tailnet>.ts.net:8444/mcp -H "Authorization: Bearer $T" \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

Then ask for `status` in the client, and for a device with `notes` for the notes of its Project. Anything else: [When a device does not get through](when-something-fails.md#a-device-does-not-get-through).

## Give work from the device

[Private text](private-data.md) goes into no Work. With mode `submit` the client:

1. calls `status` and picks a Project, or adds one for research with `project_add`;
2. picks an item of its work list, a new id for one, or a topic ([which](submit-and-follow.md#what-it-is-for));
3. calls `work_submit` once, with that `item` or `topic`, or neither for a review or a repair, a `key` of its own and, without a repository, its `project`, and [follows it](submit-and-follow.md).

A repository is a full path on the Host's machine. **The Task of a [`research`](ask-for-research.md) or `brainstorm` Work can reach outside websites.**

## Renew one

Decide again each month. **Coordinator:** change `until`. For a new token the **operator** removes `~/.system/mcp/token`, in the `SYSTEM_HOME` it was made with if that was set, [makes another](#add-a-device) there and gives only its SHA-256. The Coordinator replaces the digits of the entry. Then the operator removes each registration and [registers again](#register-the-client).

## Take one back

1. **Coordinator:** remove the entry and save; to end every device, set `disabled: true` on the row. Within seconds the token is refused, also for a connected client.
2. **Operator:** in a new terminal, `read -rs T` and paste the token; `echo ${#T}` must print `64`. [Try it](#try-it) must now print `401`, or `000` after the last device. Only then remove each registration, the token file and the line for [the common instructions](connect-a-coordinator.md#the-common-instructions).
3. **Coordinator:** `system host status` must have no `settings.reason`. **An SSH key of the device still submits** while `names` of the `machines` row lists its name: [take it back too](connect-with-an-ssh-key.md#take-back-a-key-that-submits).

## What a token may and may not do

- **Both modes** read [the skills and pages](../../packages/mcp/docs/connect-a-client.md#the-skills) of System, `status`, Works with their Tasks, logs and results, research, Projects with their topics, and work lists. What is read goes to the provider of the client.
- **`submit`** also submits Works, but none of the Workflow `operations` ([why](../../packages/host/docs/other-machines.md)), adds and changes items of a work list, adds Projects for research and topics, and [marks research results](ask-for-research.md#afterwards). With [`notes`](#add-a-device) in its entry it reads and [adds to the notes](coordinator-notes.md#read-and-add-through-system) of the Projects named there, and is refused those of any other. The [questions to the operator and the answers](coordinator-notes.md#from-another-device) and the goals of items it is told of these Projects alone, and a `read-only` device of none. **Its Work can [publish without a question](connect-with-an-ssh-key.md#before-a-key-that-submits).**
- **Neither** asks the operator with `todo_ask` or records an answer, which a session on the Host's machine does, publishes a Work again, cancels one, deletes raw text with `research_clean`, which stays on the Host's machine, lists the Accounts, reads the [directions of research](ask-for-research.md#directions-that-the-operator-approves) or hands in words on them, changes settings, merges or releases.
