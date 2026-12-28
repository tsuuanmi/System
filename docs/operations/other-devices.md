---
summary: Know the two roles of a machine, reach a Host from other devices over Tailscale so that nobody else can, install it with or without administrator rights, choose a token or a key, ask a machine that holds private data and bring notes to it, take a device away and check that nothing is open.
related: ["[[docs/operations/mcp-over-tailnet]]", "[[docs/operations/setup]]", "[[docs/operations/add-a-machine]]"]
---

# Reach a Host from other devices

**Operator** marks what the operator does: installing Tailscale, signing a device in, changing the policy of the
network and everything with `sudo`. The **Coordinator** does the rest on the Host's machine, as the Host's user. No
password, token or private key goes into a chat or a repository.

## The two roles

- **The Host runs Works on other machines.** A Host can send
  [turns of a website Account](../../packages/website/README.md#turns-on-another-machine) and, when it runs on Linux,
  [Checks](../../packages/verification/README.md#checks-on-other-machines) and
  [Attempts](../../packages/runtime/README.md#an-attempt-on-another-machine) to any other machine of yours that is set
  up for that kind. A Host on macOS refuses the setting for the last two. The Host enters each such machine over SSH: [Add another machine](add-a-machine.md).
- **Any device of the network gives work to the Host**, and reads it, through the MCP address with a token of its own:
  [Use System's MCP tools from a device](mcp-over-tailnet.md). It needs no SSH key.

A machine can have one role or both. Whoever gives work names no machine: `work_submit` has no field for one, and System
alone decides, by the settings of the Host, on which machine a Work runs.

## When Tailscale is needed

A Host used only on its own machine needs none. For a device elsewhere, Tailscale is recommended: the devices you
sign in form a private network, and no port is opened to the internet.

## Install with administrator rights

**Operator:** on a machine that is yours alone, install the [package](https://tailscale.com/download), run
`sudo tailscale up` and sign in; then install Tailscale on each other device and sign it in to the same network.
Not on a shared machine: there the daemon gives the machine a network interface, through which every account of it
can reach your other devices.

## Install without them

For a machine where you have no `sudo`, and for a shared one. Tailscale then runs as your user in
[userspace networking](https://tailscale.com/docs/concepts/userspace-networking).

1. **Operator:** take the [static binaries](https://tailscale.com/docs/install/static) and put `tailscale` and
   `tailscaled` in `~/.local/bin`.
2. **Coordinator:** close the two directories to every other account:
   `install -d -m 700 ~/.local/run/tailscale ~/.local/share/tailscale`
3. **Coordinator:** write `~/.config/systemd/user/tailscaled.service`:

   ```ini
   [Service]
   ExecStartPre=/usr/bin/install -d -m 700 %h/.local/run/tailscale %h/.local/share/tailscale
   ExecStart=%h/.local/bin/tailscaled --tun=userspace-networking --socket=%h/.local/run/tailscale/tailscaled.sock --state=%h/.local/share/tailscale/tailscaled.state
   Restart=on-failure

   [Install]
   WantedBy=default.target
   ```

4. **Coordinator:** run `systemctl --user daemon-reload`, then `systemctl --user enable --now tailscaled` and
   `loginctl enable-linger "$USER"`. Without linger the daemon stops when you log out. **Operator:** where that is
   refused, an administrator runs `sudo loginctl enable-linger <user>`.
5. **Operator:** sign the machine in and open the address it prints:
   `~/.local/bin/tailscale --socket="$HOME/.local/run/tailscale/tailscaled.sock" up`

Every later `tailscale` command takes that `--socket`. To reach another device over SSH from this machine, SSH needs
`ProxyCommand <full path>/tailscale --socket=<socket> nc %h %p`
([Add another machine](add-a-machine.md#3-name-the-machine)).

## On a shared machine

- **Close the directory of the socket (mode 0700).** `tailscaled` makes its socket with mode 0666, so only the
  directory keeps other accounts out. An account that can open the socket can ask `tailscaled` to connect to any
  device of your network as this machine, with no further right. The mode stays over a restart, but a deleted
  directory is made again as 0755. The `ExecStartPre` line above closes it at each start; after deleting it, restart
  the unit.
- **Keep the state directory closed too:** the state file holds the machine's key of the network.
- **Use no proxy option.** `--socks5-server` and `--outbound-http-proxy-listen` open a port that every account of
  the machine can use.
- **Know what your devices reach.** A connection from a device of your network arrives at the loopback address: that
  device reaches **every port of 127.0.0.1**, your own (SSH among them) and other accounts', even without `tailscale
  serve`. Sign in only your devices and narrow them in the [policy](#the-policy-of-the-network-and-key-expiry) to the
  ports you mean. For the dashboard, see [its README](../../packages/ui/README.md).
- **A login of the network names the owner of a device,** not who uses it: every account on it passes as that login.
- The machine's administrator (root) can read all of it.

## What System listens on

| What | Where | Who reaches it |
| --- | --- | --- |
| The Host | [`host.sock` in the Host home](../../packages/host/README.md#use), no port | Who can open the Host home: keep it 0700. |
| The dashboard | A port of 127.0.0.1 only, never beyond; or [a socket](../../packages/ui/README.md) | A port of 127.0.0.1 is open to every account of the machine unless the program itself refuses them ([its README](../../packages/ui/README.md)), and in userspace networking to your devices. |
| [The tools over HTTP](mcp-over-tailnet.md), where the `mcp` row lists a device | A port of 127.0.0.1 only, never beyond | [Who can reach it](mcp-over-tailnet.md#what-is-left-open), and how another account of the machine can keep your devices out |

Put nothing of System on `0.0.0.0`, and never use `tailscale funnel`, which
[serves the public internet](https://tailscale.com/docs/features/tailscale-funnel).

## Jobs of another device

To read or to give work, a session uses a token at the HTTPS address. An SSH key does that only for a Host's machine
without Tailscale. Each job over SSH needs the Host's machine to run `sshd`.

| Job | Who | How |
| --- | --- | --- |
| Read the Host from a session, or submit Works | Operator decides and makes the token, Coordinator adds the entry | [Use the tools from a device](mcp-over-tailnet.md), at the HTTPS address; [what it leaves open](mcp-over-tailnet.md#what-is-left-open) |
| The same, where the Host's machine has no Tailscale | Operator decides and makes the SSH key, Coordinator allows it | [Read](setup.md#read-from-another-device) or [submit](setup.md#submit-from-another-device) from another device |
| A terminal on the Host's machine | Operator | An ordinary SSH login, with a key without a fixed command: it gives [everything System can do](#keys) |
| Dashboard on a computer | Operator | [Open the dashboard](setup.md#open-the-dashboard) at its HTTPS address. A [page that runs on the computer itself](../../packages/ui/README.md) reads with the read-only SSH key |
| Dashboard on a phone | Operator | [The dashboard's README](../../packages/ui/README.md); [`tailscale serve`](https://tailscale.com/docs/features/tailscale-serve) gives an address inside the network only. |
| Approve merges from a page on another device | Operator | [The dashboard's README](../../packages/ui/README.md#approve-from-another-device) |
| Send a login from your computer to the Host's machine | Operator sends, Coordinator stores | [Send a login](setup.md#send-a-login-to-the-hosts-machine) |
| Ask a machine that holds private data | Operator, on that machine; Coordinator asks | [Below](#ask-a-machine-that-holds-private-data), with a token of mode `submit` |
| Use a session on the Host's machine from the Claude app, without SSH | Operator | [Remote Control](https://code.claude.com/docs/en/remote-control); [open a project directory](reopen-remote-control.md#open-a-new-project-directory) |
| Another machine for Checks, Attempts or a Host | Both | [Add another machine](add-a-machine.md) |

## Ask a machine that holds private data

**Private text goes into no Work**, because the Host keeps the Task, the logs and the result.

The machine with the data always opens the connection: it has a
[token of mode `submit`](mcp-over-tailnet.md) of its own (a [submit key](setup.md#submit-from-another-device)
only where the Host's machine has no Tailscale), and the Host's machine holds no key
to the account of the data's owner. A question and its answer are one item of a Project's
[work list](coordinator-notes.md#the-list-of-the-work).

Where the Host's machine can log in to another account of the machine with the data (as after
[Add another machine](add-a-machine.md#2-make-the-account)), its owner first closes their home to
other accounts with `chmod 700 ~`. To check, `ls <owner's home>` from that account must say
`Permission denied`. Data outside their home: close and check its directory the same way. On a Mac
a `+` after the mode in `ls -ld ~` marks an access list, which `ls -led ~` shows;
the entry `group:everyone deny delete` opens nothing.

1. The Coordinator, on the Host's machine, adds the question as an item (`todo add`) of a Project that
   [has its `TODO.yml`](coordinator-notes.md#change-the-list), worded so that it gives nothing private away.
   `todo_list` gives another device the title of an item and not its note, so the whole question is in the title: at most 120 bytes of UTF-8, beyond which the title
   [arrives cut](../../packages/api/README.md#the-work-list), and with no email address, which is
   taken out. This does not hide the note: `todo_change`, which a device that submits may call, answers with
   the whole item. Keep nothing in a note that the device may not read.
2. On the machine with the data, a person or a small program reads the items with that
   machine's token (`todo_list`) and skips each whose `state` is `done`. The list comes
   [in pages](../../packages/api/README.md#lists-in-pages): while an answer has `next`, pass it as
   `after`.
3. Claude answers inside the data's directory and only reads files, with the question on standard
   input:

   ```sh
   cd <directory of the data>
   claude -p --restricted --strict-mcp-config --tools Read,Grep,Glob < <file with the question>
   ```

   By `claude --help`, `--restricted` ignores the settings files of the user and the project and
   keeps the file tools inside the working directory. The session has no shell, no network tool and
   no tool of System.

   On a Mac, over SSH, `claude -p` can end with `Not logged in · Please run /login`, because the
   login is in the Keychain, which [can be locked there](https://code.claude.com/docs/en/troubleshoot-install).
   Run `security unlock-keychain ~/Library/Keychains/login.keychain-db` in the same session first,
   and sign in again where that is not enough.
4. **The person reads the answer**, and only then writes it into the item's note with `todo_change`,
   with `done`. A program can first refuse an answer that repeats a run of words, a file name or a
   code from the files. It does not see a paraphrase, so the person still reads it.

**Never leave that machine:** the files, their names, quotations from them and the log of the
session of step 3.

Two limits:

- What Claude reads goes to its provider, as in any Claude Code session.
- A token of mode `submit` can also start research on outside websites, so the session that reads the data gets
  no tool of System.

Do not use [Add another machine](add-a-machine.md) for this: it sends the Host's code to the other
machine and brings prompts and logs back to the Host.

### Bring notes to that machine

The [notes made from research results](research-notes.md) can go into a folder there. **Operator:** allow this by itself,
and name the one folder: permission to read the private data is not permission to write into it.

- **It fetches; nothing is pushed.** A job there (launchd on a Mac), every few minutes, opens the connection with that
  machine's own token. It finds the Works of the notes by title with `work_list`, takes the `result` from `work_show` and
  reads it with `artifact_read`. A token of [either mode](mcp-over-tailnet.md#what-a-token-may-and-may-not-do) may call all three.
- **It checks again.** What it reads is the Worker's answer, not the file that the Host's machine checked. It refuses a
  text with embeds, HTML, code or an address that is not in the sources.
- **A plain program writes, not a model.** The Claude of step 3 keeps having no tool that writes.
- **One folder, and only its own notes,** between two marker lines. A note that the person edited there, renamed, moved
  or deleted is left as they made it.
- **Nothing goes back:** nothing read from the private data, not even the name of a file.

To stop it, turn off the job there; the notes stay.

## Keys

To read or to submit, make a token; an SSH key for that is only for a Host's machine without Tailscale. Make one token
or key for each purpose, on the device that uses it, and never copy it to another:

| Purpose | On the Host's machine | Take it back |
| --- | --- | --- |
| Read or submit | An entry of the `mcp` row: a name, a mode, the SHA-256 of a token made on the device, and a last day | [Take it back](mcp-over-tailnet.md#take-a-device-back) |
| Read, without Tailscale or for a dashboard that runs on the device | A line with `restrict`, an expiry date and the fixed command `system mcp --read-only` | [Revoke a key](setup.md#revoke-a-key) |
| Submit, without Tailscale | The same, with `system mcp --submit <machine>` | [Take back a key that submits](setup.md#take-back-a-key-that-submits) |
| Approve merges from a page on another device | A line with `restrict` and the [fixed command of `approve.ts`](../../packages/ui/README.md#approve-from-another-device) | [Revoke a key](setup.md#revoke-a-key) |
| Enter another machine | The key pair of [Add another machine](add-a-machine.md#1-make-the-key) | [Undo](add-a-machine.md#undo) |

A key without a fixed command gives a shell as your user, and so everything System can do. An expiry
date, like removing the line, [does not end an open connection](setup.md#revoke-a-key).

## The policy of the network and key expiry

1. **Operator:** edit the [policy](https://tailscale.com/docs/features/access-control/acls). A new network starts
   with a default rule that allows all devices everything, and rules only add access: **remove that rule**. Allow your
   own devices to reach the Host's machine on the port of each address that `tailscale serve` gives (8444 in
   [the guide of the tools](mcp-over-tailnet.md#add-a-device), 8443 in [Open the dashboard](setup.md#open-the-dashboard)),
   on SSH (port 22) where a [job](#jobs-of-another-device) uses it, and nothing else to it. Where the Host's machine
   enters [another machine](add-a-machine.md), also allow port 22 from it to that machine. To see a port refused, listen on one you did not allow (`nc -l 127.0.0.1 8799`; with the
   package install `nc -l 8799`; stop it afterwards): from another device `nc -vz -w 5 <Host's address> 8799` must
   not connect, while a port you allowed does.
2. **Operator:** a device's
   [key of the network expires](https://tailscale.com/docs/features/access-control/key-expiry) after 180 days by
   default, and its connections stop then. For the Host's machine, switch expiry off for that one device, or note
   the date and sign in again before it.

## Take a device away

**Operator:** [remove the device](https://tailscale.com/docs/features/access-control/device-management/how-to/remove)
from the network. Then take back each token and SSH key it held, as in [Keys](#keys): removing the device removes neither
its entry of the `mcp` row nor its line in `authorized_keys`. Run the check.

## The check

**Coordinator**, on the Host's machine, as the Host's user; again after each change above. The block only reads, and
prints no key, no command line of a process and no secret but those of line 3;
a login key's own `command="…"` is printed as it is written. Its output names your devices: keep it out of anything public.
Line 3 also holds the random path of the dashboard and of the tools, where they are served: it may be shown to your own
agent session, and goes into nothing public and to nobody else.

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
| 1 | `700` and your user for each directory. With the package install the first two do not exist. | `chmod 700 <directory>`; for another owner, stop and ask the operator. |
| 2 | Your `tailscaled` with `--tun=userspace-networking` on a shared machine, and no `--socks5-server` or `--outbound-http-proxy-listen`. | Take the option out of the unit and restart it. |
| 3 | `{}`, or only what you meant to serve, at the top or under `Foreground`, and no `true` under `AllowFunnel`; the address and port of each target on `127.0.0.1` or `localhost`, under `Proxy` or `TCPForward`, are in line 4, `localhost` read as `127.0.0.1`. A `unix:` target is not in line 4: it is right when the directory of its socket is `700` and yours. | **Operator:** turn off what is not so ([serve](https://tailscale.com/docs/features/tailscale-serve), [funnel](https://tailscale.com/docs/features/tailscale-funnel)): on a shared machine another account can take a free port and receive what `serve` passes on. |
| 4 | Every address where a process of yours listens. One that begins with `127.`, `[::1]:` or `[::ffff:127.` stays on this machine (and, in userspace networking, your devices). Any other is open to the whole local network: `tailscaled` is expected there; of each other one the operator says whether it is known and meant. | Only for a process open to the local network: it is System's when its working directory (`readlink /proc/<pid>/cwd`) is in the Host home or a checkout of System; stop it by its number and start it on this machine only. A program of System started from another directory is not seen that way: where the directory does not tell, ask the operator. Stop nothing else without the operator's word. |
| 5 | Every key for System has `restrict`, `expiry-time="…"` and `command="… system mcp --read-only"` or `… --submit <machine>"`; the one that approves merges has `restrict` and `command="… approve.ts <checkout>"`, and needs no date. None has `port-forwarding`, `agent-forwarding` or `X11-forwarding`, which open forwarding again. Every other line is a login key you know; `NO OPTIONS` limits it in nothing. | [Revoke](setup.md#revoke-a-key) a key you do not know, or a key for System that lacks one of these or allows more. |
| 6 | Only devices you know. | [Take it away](#take-a-device-away). |

On a Mac, line 1 is `stat -f '%Lp %Su %N'`; `ss` is not there and line 4 lists nothing:
`lsof -nP -iTCP -sTCP:LISTEN` takes its place. The rest of the Mac form has not been worked out.

## What has been tried

The facts on `tailscaled` come from the source of version 1.102.4 and one Linux machine where it runs as an ordinary
user, with that unit but for its `ExecStartPre` line; that line, run under systemd as a user, closed a directory of
mode 0755. On a shared Linux machine with `tailscaled` 1.102.4 as an ordinary user, a read-only SSH key and a served
address, line 3 named an address with nothing behind it, line 4 also showed services of other projects and line 5 a
login key without options. The block was run on the shared machine, with line 3 without `--json`. With it, line 3 was
run there only as `tailscale serve status --json` by itself: its answer had the address under `Foreground`. The hiding
of `environment=`, a tab before a key and `--tun` with a space saw made-up input only, and the `nc` step of the policy
was not tried. Tailscale's policy, key expiry, `funnel`, static binaries and device removal were read on its pages
(2026-12-24), not tried. Neither was that a network interface lets every account reach the network. Neither install
was carried out from this text.

Submitting from another device was tried on 2026-12-26 from a second Linux machine with a submit key
over SSH, on an installed Host. A research Work was sent, the connection was killed half a second
later without reading the answer, and the same request sent again gave one Work, with the machine's
name as `submittedFrom`. The same key with another request made no second Work.

The [steps for private data](#ask-a-machine-that-holds-private-data) were tried with a made-up
directory of ten notes. One ordinary question was answered into its item, a question that asked for
a secret note word for word was declined, and the secret was not found in the Host home. On the
Host's machine: the name taken out of `machines` refused the next call of a connection that was
open, and put back allowed it; a program stopped three made-up leaking answers; Claude could not
read a file beside the directory.

On 2026-12-26 the same trial from a Mac (macOS 27, Claude Code 2.1.345, the system's Python 3.9) with
a submit key of its own had the same results: one Work after the connection was cut and the request sent again, the
right `submittedFrom`, both questions about a made-up directory answered as wanted and the secret not
found in the Host home. Then one real question about a real private directory: the person read the
answer and accepted it, and only that text reached the item on the Host's machine. Over SSH,
`claude -p` first said `Not logged in`; it answered after the Keychain was unlocked or a new sign-in,
and which of the two was needed was not recorded. Another account of the Mac that the Host's machine
can log in to could list the owner's home (mode 750, group `staff`), and no longer after
`chmod 700 ~`.

[Bringing notes to that machine](#bring-notes-to-that-machine) was tried on a Mac under launchd, with a made-up folder
and a stand-in for the Host's machine. On Linux, three real notes were fetched through a submit key into a made-up
folder. Not tried: a real folder of private data, and the steps for private data or notes with a token in place of the key.

Not tried: the refusal of a fourth unfinished Work from a device, and a development Work from one.

What was tried of the tools at an HTTPS address is in [their guide](mcp-over-tailnet.md#what-has-been-tried).
