---
type: operations
status: active
summary: Use System's MCP tools from any device of your Tailscale network, at an HTTPS address with a token for each device; turn it on, get a token, register the clients, give a first Work, see what a token may do, renew it, take a device back and find what is wrong.
related: [operations/setup, operations/other-devices]
---

# Use System's MCP tools from a device of your tailnet

The **Host's machine** runs the System Host. A **device** is another computer of your Tailscale network (tailnet)
that reads or gives work through its tools ([the two roles](other-devices.md#the-two-roles)).
The **operator** is you. The **Coordinator** is the agent session on the Host's machine.

In the commands, replace what stands in `<...>`. `laptop` is an example name of a device and `8444` an example port.

## What you get, and when you still need SSH

A client on the device registers one HTTPS address and sends a token of its own. The address is inside your tailnet.
Each device has one of two modes, `read-only` or `submit`: [what each may do](#what-a-token-may-and-may-not-do).

You still need SSH for:

- a terminal on the Host's machine;
- a [dashboard that runs on the device itself](../../packages/ui/README.md), and
  [approving merges from it](../../packages/ui/README.md#approve-from-another-device);
- the Host's machine reaching [another machine that works for it](add-a-machine.md);
- a Host's machine without Tailscale: there a [read-only key](setup.md#read-from-another-device) or a
  [submit key](setup.md#submit-from-another-device) gives what the token of the same mode gives.

## What you need first

| What | Where | Who |
| --- | --- | --- |
| Tailscale, both machines in one tailnet ([with or without `sudo`](other-devices.md#install-with-administrator-rights); on a shared machine also [these notes](other-devices.md#on-a-shared-machine)) | Both | Operator |
| [HTTPS certificates](https://tailscale.com/docs/how-to/set-up-https-certificates) turned on for the tailnet, which [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) needs; the names of the machines and of the tailnet are then published in a public ledger | Tailscale's admin console | Operator |
| A [policy of the network](other-devices.md#the-policy-of-the-network-and-key-expiry) that lets the device reach the port | Tailscale's admin console | Operator |
| Claude Code, Codex CLI or Antigravity CLI, signed in | Device | Operator |

For a device that submits, first do step 1 of [Submit from another device](setup.md#submit-from-another-device): hide
private files from the Workers. The operator decides; the Coordinator sets it up. The entry below is then all that the
device needs: its name is written nowhere else.

## Turn it on at the Host

**On the Host's machine, Coordinator.** Once, before the first device.

1. Run `system host status`. `rows` must list `mcp`. A Host serves the tools only from a release that holds that row.
   An older one ignores or refuses the entry: [update](setup.md#update-and-go-back) first.
2. Choose a port for the address. It must differ from the [dashboard's](setup.md#open-the-dashboard).
3. If `tailscale` is not on the Host's `PATH`, or its `tailscaled` has a socket of its own, note the command for
   `serve.command`, written as [for the dashboard](setup.md#open-the-dashboard).

The row serves nothing until it has a device. The next section adds one.

## Add a device

This gets the device its token.

1. **On the device, operator.** Make a token for this device alone and take its SHA-256:

   ```sh
   T=$(openssl rand -hex 32)
   printf %s "$T" | shasum -a 256
   ```

   Give the Coordinator only the 64 hex digits that the second command prints. The token stays on the device and goes
   into no chat. Keep this terminal open: the next sections use `T`.

2. **On the Host's machine, Coordinator.** Add the entry to `~/.system/cordis.patch.yml`, in place of a `[]` that
   stands there. Change the port, the name, the mode, the digits and the date:

   ```yaml
   - id: mcp
     config:
       serve: { https: 8444 }
       devices:
         - { name: laptop, mode: submit, token: 'sha256:<the 64 hex digits>', until: <YYYY-MM-DD> }
   ```

   `mode` is `read-only` or `submit`. `until` is the last day the entry holds, in the Host's time zone: choose one
   month ahead. Each further device is a further line under `devices`, with a name and a token of its own. `works: <n>`
   in the entry of a device that submits is the most Works it may have unfinished at once; without it
   [the limit of the Host](../../packages/host/README.md#other-machines) holds, 3 unless the settings say otherwise.
   [The settings](../../packages/mcp/README.md#over-http) say what each may hold.

3. **On the Host's machine, Coordinator.** A serving Host applies the change without a restart. The Host's log says
   `mcp: the server runs at …`, then `mcp: the address is served on port 8444 …`. That line holds what
   `tailscale serve` printed, with the address. Give the address to the operator.
4. **In Tailscale's admin console, operator.** Allow the device to reach that port in
   [the policy of the network](other-devices.md#the-policy-of-the-network-and-key-expiry).

## Register the client

**On the device, operator.** Do this in the terminal of step 1, for each client you use. The address ends in `/mcp`.

Where a client already has a server named `system`, as from an SSH key, use another name, such as `system-https`. Write
it in place of the word `system` in the `add` and `remove` commands, and in `mcp__system__`, `mcp_servers.system` and
`mcp(system/` of the tool permissions under [Try it](#try-it).

Claude Code ([MCP](https://code.claude.com/docs/en/mcp.md)):

```sh
claude mcp add --transport http --scope user system https://<host>.<tailnet>.ts.net:8444/mcp --header "Authorization: Bearer $T"
```

Codex CLI reads the token from a variable each time it starts. Keep the token in a file that only you can read:

```sh
(umask 077; printf %s "$T" > ~/.system-token)
codex mcp add system --url https://<host>.<tailnet>.ts.net:8444/mcp --bearer-token-env-var SYSTEM_MCP_TOKEN
```

Then, in each terminal where you start Codex CLI:

```sh
export SYSTEM_MCP_TOKEN="$(cat ~/.system-token)"
```

Antigravity CLI. It has only your user's own file of servers:

```sh
agy mcp add --header "Authorization: Bearer $T" system https://<host>.<tailnet>.ts.net:8444/mcp
```

Claude Code and Antigravity CLI keep the token in a file of your user. While an `add` command runs, or a `curl`
command of [Try it](#try-it) with the token, other users of the device can read its arguments, the token among them.
Have each client ask before a tool that writes, as in [Connect a Coordinator](setup.md#connect-a-coordinator).

**Optional: the skills `system` and `intent`.** The server already tells the client how to use its tools. The skills say
more, such as how to write a Task. Skip this on a device that has them from a Host of its own, and for a client that has a
skill with one of these names already: the commands do not keep it. A link into `~/system-skills`, left from an earlier
time, is no such skill. It needs `git`. Ask the client for `host_status`: for an installed Host, `root` ends in the commit
that it runs. Where `root` ends in no commit, the Host runs from a checkout: skip the skills. Where `~/system-skills` is
there already, first rename it, as with `mv ~/system-skills ~/system-skills-before`. Check the commit out:

```sh
git clone https://github.com/tsuuanmi/System.git ~/system-skills
git -C ~/system-skills checkout --detach <commit>
```

Then link the skills for each client you use, and start it again. Claude Code:

```sh
mkdir -p ~/.claude/skills
ln -sfn ~/system-skills/packages/mcp/skills/system ~/.claude/skills/system
ln -sfn ~/system-skills/packages/mcp/skills/intent ~/.claude/skills/intent
```

Codex CLI:

```sh
mkdir -p ~/.agents/skills
ln -sfn ~/system-skills/packages/mcp/skills/system ~/.agents/skills/system
ln -sfn ~/system-skills/packages/mcp/skills/intent ~/.agents/skills/intent
```

Antigravity CLI:

```sh
mkdir -p ~/.gemini/config/skills
ln -sfn ~/system-skills/packages/mcp/skills/system ~/.gemini/config/skills/system
ln -sfn ~/system-skills/packages/mcp/skills/intent ~/.gemini/config/skills/intent
```

Check that each link reaches its skill, here for Claude Code: `ls ~/.claude/skills/{system,intent}/SKILL.md` names both
files.

On the device, read each path that either skill puts under `~/.system/current/` in `~/system-skills/` instead. The notes
that they name are on the Host's machine only: read the work list with `todo_list`, and leave out each step that reads or
writes another note.

The checkout does not follow the Host. After each update of the Host, ask for `host_status` again and run:

```sh
git -C ~/system-skills fetch origin
git -C ~/system-skills checkout --detach <commit>
```

## Try it

**On the device, operator.**

1. Without a token the address answers `401`:

   ```sh
   curl -sS -o /dev/null -w '%{http_code}\n' -X POST https://<host>.<tailnet>.ts.net:8444/mcp
   ```

2. With the token it lists the tools. The last line is the status: `200` is right, `401` says the token is refused.

   ```sh
   curl -sS -w '\n%{http_code}\n' -X POST https://<host>.<tailnet>.ts.net:8444/mcp -H "Authorization: Bearer $T" \
     -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
     -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
   ```

3. In the client, ask for `status`. A read-only device lists no `work_submit`. A device that submits lists
   `work_submit`, `todo_add`, `todo_change`, `project_add` and `topic_add`. Neither lists `work_publish` or `account_list`.

A session that nobody watches stops when the client asks whether a tool may be used. Allow the tools it needs, and
only those. These allow `work_list`:

```sh
claude -p 'List the Works of System' --allowedTools mcp__system__work_list
codex exec -c 'mcp_servers.system.tools.work_list.approval_mode="approve"' 'List the Works of System'
agy -p 'List the Works of System' --settings '{"permissions":{"allow":["mcp(system/work_list)"]}}'
```

For more tools: Claude Code takes a list with commas, Codex CLI one `-c` for each, Antigravity CLI one entry of
`allow` for each.

## Give work from the device

**On the device, operator.** The device needs the mode `submit`. Tell your client what you want done.
[Private text](other-devices.md#ask-a-machine-that-holds-private-data) goes into no Work.

A small `research` question makes a good first Work: it changes no repository. It needs:

- a Project of the Host that has a work list: in `status`, one that has a `list` in `todo`, not `none` or `unknown`.
  Where no Project has one, the Coordinator [makes or mends it](coordinator-notes.md#the-list-of-the-work) on the Host's
  machine. The Project's Memory goes to the Workers with the question, and so can reach outside websites: choose a
  Project where that is allowed;
- a `key`, `<item>/<n>`, of an item of that list, which the client can add;
- two Accounts of the Host that can do [research](work-and-clients.md#ask-for-research), or one when you ask for one
  report. The Coordinator knows which Accounts can.

You can say this to the client as it stands:

```text
Use System. Show me which Projects have a work list that can be read and let me choose one. Then add an item to its list
and submit one research Work for it, with the key of that item: which release line of Node.js has long-term support
today, and until when does it get security fixes, by the pages of the Node.js project? Wait for the Work to end, then
give me the answer with its sources.
```

For any Work, the client:

1. calls `status`, which shows what runs and the work list of each Project;
2. picks the item of the list the Work is for, or adds one with `todo_add`;
3. calls `work_submit` once, with a `key` made of that item and, for a Work without a repository, its
   `project`, as in [Submit once](work-and-clients.md#submit-once);
4. follows the Work with `work_wait` and reads the result with `work_show`.

A repository is a full path on the Host's machine, and the Worker sees no file of the device. Write the Task as in
[Write a Task](work-and-clients.md#write-a-task). The Host limits what a device may
[ask for](../../packages/host/README.md#other-machines) and how many of its Works may be unfinished at once.

## What a token may and may not do

| With the tools | [`read-only`](../../packages/mcp/README.md#read-only-mode) | [`submit`](../../packages/mcp/README.md#submit-mode) |
| --- | --- | --- |
| Read `status`, the Works with their Tasks, logs and results, the research, the Projects with their topics and the work lists | Yes | Yes |
| Submit a Work; add and change items of a work list; add a Project for research or a topic | No | Yes, but no Work of the Workflow `engineering` ([why](../../packages/host/README.md#other-machines)) |
| Publish a Work again, cancel one, list the Accounts, change settings, merge, release | No | No |

What a session reads goes to the provider of its client. A Work given with `submit` can itself
[open a pull request or comment on one](setup.md#submit-from-another-device), with no further question. What the last
row names is done on the Host's machine.

## See which devices there are

**On the Host's machine, Coordinator.**

- The devices are the entries under `devices` of the `mcp` row in `~/.system/cordis.patch.yml`.
- The Works a device gave: `system work show --work <id>` has its name as `submittedFrom`.
- The Host records no reading.

## Renew a device

Each month decide again.

- **On the Host's machine, Coordinator:** change `until` and save.

For a new token:

1. **On the device, operator.** Do step 1 of [Add a device](#add-a-device) again and keep that terminal open.
2. **On the Host's machine, Coordinator.** Replace the digits of the entry with the new ones and save.
3. **On the device, operator.** In the terminal of step 1, remove the registration of each client you use:

   ```sh
   claude mcp remove --scope user system
   codex mcp remove system
   agy mcp remove system
   ```

4. **On the device, operator.** In the same terminal, [register again](#register-the-client).

## Take a device back

1. **On the Host's machine, Coordinator.** Remove the device's entry from `devices` and save. To end every device,
   set `disabled: true` on the row. Within a few seconds, and without a restart, the token is refused, also for a
   client that is connected. The other entries go on. After the last entry is gone, the address no longer answers.
   `disabled` rows stay listed in `settings.pendingRestart`.
2. **On the device, operator.** See it, before you remove anything. In a new terminal `T` is not set, and without a
   token the answer is `401` whether the entry is there or not. So set `T` again. Where Codex CLI was used:

   ```sh
   T=$(cat ~/.system-token)
   ```

   Otherwise run this, paste the token and press Enter. The client's file holds it after `Bearer`: `~/.claude.json`
   for Claude Code, `~/.gemini/config/mcp_config.json` for Antigravity CLI.

   ```sh
   read -rs T
   ```

   `echo ${#T}` must print `64`. Then step 2 of [Try it](#try-it) prints `401`, or `000` when it does not connect.
   Then remove the registration of each client, with the commands of step 3 for a new token in
   [Renew a device](#renew-a-device).

   Where Codex CLI was used, also delete the file of the token:

   ```sh
   rm ~/.system-token
   ```

   Where you linked the skills from `~/system-skills`, remove the checkout and the links into it. A skill of your
   own with one of these names stays:

   ```sh
   for skill in ~/.claude/skills/system ~/.claude/skills/intent ~/.agents/skills/system ~/.agents/skills/intent \
     ~/.gemini/config/skills/system ~/.gemini/config/skills/intent; do
     case "$(readlink "$skill")" in "$HOME"/system-skills/*) rm "$skill" ;; esac
   done
   rm -rf ~/system-skills
   ```

3. **On the Host's machine, Coordinator.** `system host status` must have no `settings.reason`. Taking the entry out
   does not take back an SSH key of the device: while `names` of the `machines` row lists the key's name, the key still
   submits. Where the device has such a key, [take it back too](setup.md#take-back-a-key-that-submits).

## When something fails

| What you see | Cause | What to do |
| --- | --- | --- |
| `curl` prints `000`, or the client does not connect | Tailscale is off on the device, the policy does not allow the port, the Host does not run, or the row serves nothing | **Device:** turn Tailscale on. **Operator:** check the policy. **Coordinator:** check that the Host runs, read the lines `mcp: …` of its log and `settings.reason` of `system host status`. |
| `tailscale serve status` on the Host's machine says `No serve config` | It says so also while the row serves, since the row's command runs in the foreground | `tailscale serve status --json` shows the address, under `Foreground`. [The check](other-devices.md#the-check) says who may see its output. |
| `curl` prints `000` on the Host's machine itself | With `tailscaled` in userspace networking, programs of that machine do not reach the tailnet address | Clients there use the ordinary [`system mcp`](setup.md#connect-a-coordinator). |
| `401` | No token, a wrong one, or an entry past its last day or taken out. A frequent cause: the SHA-256 was taken of the token with a newline, by `echo` instead of `printf %s` | **Device:** check `T`, or take the SHA-256 again. **Coordinator:** check the entry and `until`. |
| The client has no `work_submit` | The entry is `read-only` | **Coordinator:** if the operator wants it, set `mode: submit`, after step 1 of [Submit from another device](setup.md#submit-from-another-device). |
| `the settings of this Host do not list the machine <name>` | The entry was changed a moment ago: taken out, made `read-only` or given another name. Or the `machines` row has `disabled: true`, which refuses every device that submits | **Coordinator:** check the entry, and take a `disabled: true` off the `machines` row, if the operator allows the device to submit. |
| `the settings of this Host cannot be read` | The file, the `mcp` row or the `machines` row does not fit, and until it does no device can submit | **Coordinator:** read `settings.reason` of `system host status` and mend it. |
| `a Work from another machine needs the key <item>/<n>` | The Work has no `key` | Give the key of an item of the work list. `todo_add` adds an item. |
| `the Project <name> has no TODO.yml` | The Project has no work list | **Coordinator:** make it on the Host's machine ([the list](coordinator-notes.md#the-list-of-the-work)). |
| `the machine <name> has 3 Works that have not ended, and may have 3` | The limit of unfinished Works | Wait for one, or **Coordinator:** set a higher `works` in the device's entry if the operator agrees. A name that the `machines` row lists too has the smaller limit of the two. |
| An entry was changed and nothing follows | The settings do not fit, so the server goes on with the entries it had, and the Host refuses each device that submits | **Coordinator:** read `settings.reason` of `system host status` and mend the entry. |
| Claude Code on a Mac, reached over SSH, says `Not logged in` | The Keychain is locked | Unlock it with `security unlock-keychain`, as in [step 3 here](other-devices.md#ask-a-machine-that-holds-private-data), then try again. |
| A session of `claude -p`, `codex exec` or `agy -p` stops at a question whether a tool may be used | Nobody can answer it | Allow the tools it needs, as in [Try it](#try-it). |

## What is left open

**Who can reach the address.** Every program on every device that the policy of the network allows to that port, the
Host's machine included. Tailscale's login is not checked, since every such program would pass it: the token alone
decides. The process itself listens on 127.0.0.1, on a free port at each start, which other accounts of the Host's
machine can connect to, and in [userspace networking](other-devices.md#on-a-shared-machine) your devices. Without the
random path, which only the row and its command of `tailscale serve` are given, it answers them 403, so they cannot even
try a token. One of them can still keep the devices out while it holds very many connections open. On Linux they can
read that path from the arguments of the command unless `/proc` hides other users'
processes ([as for the dashboard](../../packages/ui/README.md#the-path-of-the-row)); a token is still needed. There is
no limit on how often one is tried: make each with `openssl rand -hex 32`, not by hand. Root on either machine can read
what passes there.

**Also:**

- A token is sent with each request. So whoever answers on the port in the moment between the end of the process and
  the end of the command of `serve` could read one, and so could whoever does in the cases in which
  [that command stays](../../packages/ui/README.md#the-address-of-the-row).
- A client keeps the token in a file of its user, or in that user's environment, and every program of that user can
  read it.
- The way back from each: [take the entry out](#take-a-device-back), and make a new token.

## What has been tried

On 2026-12-26, with a scratch Host on a Linux machine with `tailscaled` in userspace networking, behind a real
`tailscale serve` on a port of its own; the dashboard's address on its port went on answering.

- From a Mac and from a Linux machine of the tailnet, each with a token made there: no token and a wrong one gave 401;
  the entry in `submit` mode listed `work_submit`, the read-only one did not, and neither listed `work_publish`. The
  same submission sent twice from the Mac gave one Work, with the name of the Mac's entry as `submittedFrom`.
- The Mac's entry, taken out, was refused from the first request after, within about 8 seconds of the edit, and the
  other device went on. A last day in the past gave 401. After the Host was killed the address no longer answered.
- Another user ID on the Host's machine, from a container on the host's network, got 403 without the path. It could
  read the path from the arguments of the command, and got 401 with it. It could not read the environment of the
  server.
- Claude Code 2.1.358 on that Linux machine of the tailnet registered the HTTPS address and connected.
- A session each of Claude Code 2.1.358 or newer, Codex CLI 0.171.0 and Antigravity CLI 1.6.4 registered the HTTPS
  address with the commands above, listed the Works, submitted one and removed the registration. These ran on the
  Host's machine, whose way to the address went through another device of the tailnet, with TLS verified.
- On a Mac, the steps that make a token, send its SHA-256 and reach the tools with `curl` ran from a script.
- A session of Claude Code on a Mac, in its owner's account and run from a script, registered the HTTPS address,
  listed the Works, submitted one that ended well and removed the registration.
- The limit of unfinished Works was tried over HTTP on the Host's machine only: the fourth was refused.

On 2026-12-27, on an installed Host, from a Linux machine and a Mac of the tailnet, each with a session of Claude Code at
the HTTPS address: an `investigate` and a `research` Work given by each ended well, and their results were read there.

In all these trials the `machines` row listed each device that submitted, too. A device that only its entry names was tried
with a stand-in for `tailscale`, by the tests of the Host.

Not tried: a session of Codex CLI or Antigravity CLI on a Mac, a `development` Work from a device, use over days,
a session with the skills linked on a device, and the example of a first Work in its words.
