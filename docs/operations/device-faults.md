---
summary: A device cannot reach System's tools or its Work is refused - what each message means and who does what
related: ["[[docs/operations/mcp-over-tailnet]]", "[[docs/operations/device-access]]"]
---
# When a device does not get through

For a device added as in [Use System's MCP tools from a device](mcp-over-tailnet.md). **Coordinator** steps are on the Host's machine. `settings.reason` is in `system host status`.

## It does not connect

| What you see | Cause | What to do |
| --- | --- | --- |
| `curl` prints `000`, or the client does not connect | Tailscale is off on the device, the policy does not allow the port, the Host does not run, or the row serves nothing | **Device:** turn Tailscale on. **Operator:** check [the policy](tailscale.md#the-policy-of-the-network). **Coordinator:** check that the Host runs, and read the lines `mcp: …` of its log and `settings.reason` |
| `tailscale serve status` on the Host's machine says `No serve config` | It says so also while the row serves, since the row's command runs in the foreground | `tailscale serve status --json` shows the address, under `Foreground`. [Who may see its output](check-what-is-open.md) |
| `curl` prints `000` on the Host's machine itself | With `tailscaled` in userspace networking, programs of that machine do not reach the tailnet address | Clients there use the ordinary [`system mcp`](connect-a-coordinator.md) |
| `401` | No token, a wrong one, or an entry past its last day or taken out. Often the SHA-256 was taken of the token with a newline, by `echo` instead of `printf %s` | **Device:** check `T`, or take the SHA-256 again. **Coordinator:** check the entry and `until` |

## A Work or a tool is refused

| What you see | Cause | What to do |
| --- | --- | --- |
| The client has no `work_submit` | The entry is `read-only` | **Coordinator:** if the operator wants it, hide private files first ([steps 1 to 3](connect-with-an-ssh-key.md#before-a-key-that-submits)), then set `mode: submit` |
| `the settings of this Host do not list the machine <name>` | The entry was taken out, made `read-only`, renamed or is past its day a moment ago. Or the `machines` row has `disabled: true`, which refuses every device that submits | **Coordinator:** check the entry, and take a `disabled: true` off the `machines` row, if the operator allows the device to submit |
| `the settings of this Host cannot be read` | The file, the `mcp` row or the `machines` row does not fit. Until it does, no device can submit | **Coordinator:** read `settings.reason` and mend it |
| An entry was changed and nothing follows | The settings do not fit: the server goes on with the entries it had, and the Host refuses each device that submits | The same |
| `a Work from another machine needs the key <item>/<n>` | The Work has no `key` | Give the key of an item of the work list. `todo_add` adds one |
| `the Project <name> has no TODO.yml` | The Project has no work list | **Coordinator:** [make it](change-the-work-list.md) on the Host's machine |
| `the machine <name> has 3 Works that have not ended, and may have 3` | The limit of unfinished Works | Wait for one, or **Coordinator:** set a higher `works` in the entry if the operator agrees. A name that the `machines` row lists too has the smaller limit of the two |

## The client stops

| What you see | Cause | What to do |
| --- | --- | --- |
| Claude Code on a Mac, over SSH, says `Not logged in` | The login is in the Keychain, which [can be locked there](https://code.claude.com/docs/en/troubleshoot-install) | In the same session run `security unlock-keychain ~/Library/Keychains/login.keychain-db`; sign in again where that is not enough |
| `claude -p`, `codex exec` or `agy -p` stops at a question whether a tool may be used | Nobody can answer it | Allow the tools it needs, as in [Try it](mcp-over-tailnet.md#try-it) |
