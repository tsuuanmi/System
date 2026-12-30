---
summary: Renew or take back a device's token, what it leaves open, faults, and System's skills on a device
related: ["[[docs/operations/mcp-over-tailnet]]"]
---
# Look after the devices

`devices` of the `mcp` row in `~/.system/cordis.patch.yml` lists [them](mcp-over-tailnet.md). `submittedFrom` of a Work names the device that gave it; reading is not recorded. The **Coordinator** acts on the Host's machine, the **operator** on the device.

## Renew one

Decide again each month. **Coordinator:** change `until`. For a new token the **operator** removes `~/.system/mcp/token` (in the `SYSTEM_HOME` it was made with, if that was set), [makes another](mcp-over-tailnet.md#add-a-device) and gives only its SHA-256, the Coordinator replaces the digits of the entry, and the operator removes each registration and [registers again](mcp-over-tailnet.md#register-the-client).

## Take one back

1. **Coordinator:** remove the entry and save; to end every device, set `disabled: true` on the row. Within seconds the token is refused, also for a connected client.
2. **Operator:** see it refused before you remove anything. In a new terminal, `read -rs T` and paste the token from where [the client keeps it](mcp-over-tailnet.md#register-the-client). `echo ${#T}` must print `64`. Then [Try it](mcp-over-tailnet.md#try-it) must print `401`, or `000` after the last device.
3. **Operator:** remove each registration, the token file and [the skills](#put-systems-skills-on-a-device).
4. **Coordinator:** `system host status` must have no `settings.reason`. **An SSH key of the device still submits** while `names` of the `machines` row lists its name: [take it back too](connect-with-an-ssh-key.md#take-back-a-key-that-submits).

## What is left open

- **The address** is open to every program on each device that the policy allows and on the Host's machine: the token alone decides.
- **The process** listens on 127.0.0.1, where other accounts of the Host's machine can connect, and in [userspace networking](tailscale.md#on-a-shared-machine) your devices. They need a secret path, which other accounts can read from the arguments of `tailscale serve` unless `/proc` hides them, and still a token. An account that holds very many connections open can keep your devices out.
- **The token** can be guessed at without limit: never make it by hand. Root on either machine and every program of the client's user can read it. So could whoever takes the port in the moment between the end of the process and of `serve`, or where [that command stays](../../packages/ui/docs/settings.md#the-address).

## When a device does not get through

| What you see | What to do |
| --- | --- |
| `000`, or no connection | Turn Tailscale on and check [the policy](tailscale.md#the-policy-of-the-network). **Coordinator:** check that the Host runs, the lines `mcp: …` of its log and `settings.reason` in `system host status` |
| `000` on the Host's machine itself | In userspace networking its programs do not reach the address: use [`system mcp`](connect-a-coordinator.md) |
| `401` | The token is wrong, or its entry is past its day or gone. Take the SHA-256 with `printf %s`: `echo` adds a newline |
| No `work_submit` | The entry is `read-only`. If the operator wants more, hide private files first ([steps 1 to 3](connect-with-an-ssh-key.md#before-a-key-that-submits)), then set `mode: submit` |
| `the settings of this Host do not list the machine` | Check the entry's name, mode and day. `disabled: true` on the `machines` row refuses every device that submits: take it off only on the operator's word |
| `the settings of this Host cannot be read`, or a changed entry has no effect | No device can submit, and the server keeps its old entries, **so one you took out still reads**. Mend what `settings.reason` says |
| `has 3 Works that have not ended` | Wait, or set a higher `works` if the operator agrees. A limit in the `machines` row holds too |
| `Not logged in`, from Claude Code on macOS over SSH | In the same session run `security unlock-keychain ~/Library/Keychains/login.keychain-db`; else sign in again |

## Put System's skills on a device

Optional, and not for a device with a Host of its own. **The commands do not keep a skill of yours named `system` or `intent`.** Skip a client that has a skill of one of these names, and rename a `~/system-skills` that is there already. `<commit>` is the end of `root` in the client's `host_status`; without one, skip the skills. `skills` is `~/.claude/skills` for Claude Code, `~/.agents/skills` for Codex CLI, `~/.gemini/config/skills` for Antigravity CLI.

```sh
git clone https://github.com/tsuuanmi/System.git ~/system-skills
git -C ~/system-skills checkout --detach <commit>
skills=~/.claude/skills
mkdir -p "$skills"
ln -sfn ~/system-skills/packages/mcp/skills/{system,intent} "$skills/"
```

Start the client again. There, read a `~/.system/current/` path of the skills in `~/system-skills/`, and leave out each step on notes but the work list. After an update of the Host, run `git -C ~/system-skills fetch origin` and the `checkout` with its new commit.

To remove them, look with `ls -l "$skills"`, `rm` the links that lead into `~/system-skills`, then that directory.
