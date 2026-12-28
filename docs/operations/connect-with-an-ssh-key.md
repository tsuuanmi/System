---
summary: How a session on another device reads a Host or submits to it over SSH, and how to take its key back
related: ["[[docs/operations/mcp-over-tailnet]]", "[[docs/operations/connect-a-coordinator]]", "[[docs/operations/other-devices]]", "[[packages/mcp/README]]"]
---
# Connect a device with an SSH key

**Choose [the token](mcp-over-tailnet.md) where you can.** This key is for a Host's machine without Tailscale, and for a [dashboard that runs on the device itself](../../packages/ui/docs/run-by-hand.md). sshd ties it to one command, and no port is opened for System. The Host's machine must accept SSH from the device.

| | A key that reads | A key that submits |
| --- | --- | --- |
| Command | [`system mcp --read-only`](../../packages/mcp/docs/connect-a-client.md#modes) | [`system mcp --submit <machine>`](../../packages/mcp/docs/connect-a-client.md#modes) |
| May | Read Works and their results. It can neither start nor publish anything | Also submit Works and keep the work list, under the machine's name |
| Key, server name | `~/.ssh/system_read`, `system` | `~/.ssh/system_submit`, `system-submit` |

- What a session reads, such as Tasks, Worker logs and Check output, goes to the provider of its client.
- **A key with the bare command `system mcp` can submit Works, which run commands as you while no sandbox is on.** Never leave out the mode.
- The submitting device cannot publish again, cancel, merge, release or change settings. **Without a question, though, its Work publishes as any other does**: a pull request with its Task in it, or a comment on one, in a repository that may be public.
- The name is in the command of the key, so the device cannot choose it, and the Host answers it only while [its settings](../../packages/host/docs/other-machines.md) list it. Every client of the Host sees it; no pull request holds it.

## Before a key that submits

Its holder writes the Tasks and reads the results and logs: **what a Worker or a Check can read, the device can read.** So before the key is live:

1. [Turn the sandbox on](turn-on-the-sandbox.md), for the Checks too. With it off, a command reads and writes whatever you can.
2. Name each private file and directory in `denyRead` of the [`claude-code` row](../../packages/runtime/docs/settings.md). Most of the disk stays readable without that.
3. Name the same paths in [`denyRead`](../../packages/runtime/docs/hide-paths.md) of the `codex` row. It hides them only with `sandbox: true`, and then refuses some entries: read there which. If you cannot set the row so, disable it (`disabled: true`, at the next restart) for as long as the key is live.
4. Name the machine in `cordis.patch.yml` of the Host home: lower-case letters, digits and single hyphens, at most 40 characters. The next call finds it; nothing restarts.

   ```yaml
   - id: machines
     config:
       names: [laptop]
       works: 3        # the most unfinished Works of one machine; the default
   ```

## Steps

For a key that submits, put its names from the table in each command below: the file `~/.ssh/system_submit`, the comment and the server name `system-submit`.

1. **Make a key on the device**, for this use alone:

   ```sh
   ssh-keygen -t ed25519 -f ~/.ssh/system_read -C system-read
   ```

2. **Check the installed release** on the Host's machine, before any key is live:

   ```sh
   ~/.system/bin/system mcp --help </dev/null; echo "exit $?"
   ```

   It must print a line `usage: system mcp` that names `--read-only` (or `--submit <machine>`), and `exit 2`. A release that prints only `exit 0` would serve every tool to the key: [update](update.md) first. For a key that submits, `rows` of `system host status` must also have `machines` as `mounted`: an earlier release would hold the machine to nothing.

3. **Allow it on the Host's machine**: one line in `~/.ssh/authorized_keys`, with the public key, the absolute path of the launcher and a date after which sshd refuses the key:

   ```text
   restrict,expiry-time="20270401",command="/home/me/.system/bin/system mcp --read-only" ssh-ed25519 AAAA... system-read
   ```

   For a key that submits, the line has the name of your machine:

   ```text
   restrict,expiry-time="<date>",command="/home/me/.system/bin/system mcp --submit laptop" ssh-ed25519 AAAA... system-submit
   ```

   Its date is one month ahead: `date -d '+1 month' +%Y%m%d`, on macOS `date -v+1m +%Y%m%d`. Decide again each month: a new date, or take the key back.

   This limits this key only: a device with another way into your account is not limited by it. The command runs through your login shell, which must print nothing on such a start, or the protocol breaks.

4. **Connect once by hand** from the device, to accept the Host's key, since a client cannot answer a question of `ssh`. A key with a passphrase has to be in the device's `ssh-agent`.

   ```sh
   ssh -T -o IdentitiesOnly=yes -i ~/.ssh/system_read me@host </dev/null
   ```

5. **Register the server on the device**:

   ```sh
   # Claude Code
   claude mcp add --scope user system -- ssh -T -o BatchMode=yes -o IdentitiesOnly=yes -i ~/.ssh/system_read me@host
   # Codex CLI
   codex mcp add system -- ssh -T -o BatchMode=yes -o IdentitiesOnly=yes -i ~/.ssh/system_read me@host
   # Antigravity CLI
   agy mcp add system ssh -T -o BatchMode=yes -o IdentitiesOnly=yes -i ~/.ssh/system_read me@host
   ```

   Have the client ask before a tool that writes, as in [Connect a Coordinator](connect-a-coordinator.md).

6. **Look.** With a key that reads, the client lists no `work_submit`, `work_cancel`, `work_publish` or `account_list`. With one that submits it lists `work_submit`, `todo_add` and `todo_change`, and neither `work_publish` nor `account_list`. If it lists more, [revoke the key](#revoke-a-key), then look at its command and repeat step 2. Try a key that submits: ask for `status`, then submit a small Work for an item of the list. `system work show --work <id>` on the Host has the name as `submittedFrom`.

## Take back a key that submits

When the device goes on with its token, keep the `submit` entry of the `mcp` row and remove the name from `names` only. The entry still lets the key in, so leave out step 2, and in step 3 also end the open connections.

1. **Remove the name** from `names`, and a `submit` entry of that name from the [`mcp` row](device-access.md#take-one-back). With the name in neither, the Host refuses the next call of that machine, over open connections too. Its Works go on. Settings that cannot be read refuse every machine; `settings.reason` of `system host status` says why.
2. **See it refused:** a call from the device answers that the settings do not list the machine.
3. **[Revoke the key](#revoke-a-key)** too, so that the name can be used again without letting the old key in.

## Revoke a key

Do this too before you [go back](update.md) to a release without the key's mode: such a release serves every tool to it.

1. **Remove its line** from `authorized_keys`. That refuses new connections, as the expiry date does. One that is open goes on, and its client can start new sessions over it.
2. **End the open connections.** List every SSH connection into your account, with or without a session:

   ```sh
   pgrep -u "$USER" -ax 'sshd(-session)?'
   ```

   It does not say which key opened one. Searching for the server (`pgrep -af 'mcp\.ts --(read-only|submit)'`) finds only sessions: an empty answer does not prove that no connection is open. To be sure, end them all. **This also ends your own SSH connections to this machine**, from every device, the one you type in included, what runs in them outside `tmux` or alike, and an `sshd` you run yourself:

   ```sh
   pkill -u "$USER" -x 'sshd(-session)?'
   ```

   To keep one you know to be yours, use `kill <PID>` on each of the others; `pstree -sp $$` shows the PID of the one you type in.
3. **Look again** with the `pgrep`, from the machine itself or a new connection: it lists only what you kept or opened since.

[What has been tried](private-data.md#tried) of a key that submits. Not tried: the registrations over SSH from another machine, an `sshd` that the system runs as root, and the `pkill` line.
