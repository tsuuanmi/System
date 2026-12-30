---
summary: Read a Host or submit to it from another device over SSH, and take the key back
related: ["[[docs/operations/mcp-over-tailnet]]", "[[packages/mcp/README]]"]
---
# Connect a device with an SSH key

**Choose [the token](mcp-over-tailnet.md) where you can.** This key is for a Host's machine without Tailscale, and for a [dashboard that runs on the device](../../packages/ui/docs/run-by-hand.md). sshd ties it to `system mcp` with one [mode](../../packages/mcp/docs/connect-a-client.md#modes): `--read-only`, or `--submit <machine>`, which also submits Works and keeps the work list under that name. **Never leave out the mode:** without it the key can do all that System can, and its Works run commands as you while no sandbox is on.

## Before a key that submits

**Its Work publishes without a question**: a pull request with its Task in it, or a comment on one, in a repository that may be public. And **what a Worker or a Check can read, the device can read** in the results and logs, and what a session reads goes to the provider of its client. Before the key is live:

1. [Turn the sandbox on](turn-on-the-sandbox.md), for the Checks too. Without it a command reads and writes whatever you can.
2. Name each private file and directory in `denyRead` of the [`claude-code` row](../../packages/runtime/docs/settings.md). The rest of the disk stays readable.
3. Name the same paths in [`denyRead`](../../packages/runtime/docs/hide-paths.md) of the `codex` row. It hides them only with `sandbox: true`. If you cannot set that, disable the row (`disabled: true`, at the next restart) for as long as the key is live.
4. Name the machine in `cordis.patch.yml` of the Host home: lower-case letters, digits and single hyphens, at most 40 characters.

   ```yaml
   - id: machines
     config:
       names: [laptop]
       works: 3        # the most unfinished Works of one machine; the default
   ```

## Steps

Not tried: registering the server in the three clients over SSH from another machine.

For a key that submits, write `system_submit` for `system_read`, `system-submit` for `system-read` and for the server's name, and `--submit laptop` for `--read-only`.

1. **Make a key on the device**, for this use alone:

   ```sh
   ssh-keygen -t ed25519 -f ~/.ssh/system_read -C system-read
   ```

2. **Check the installed release** on the Host's machine, before any key is live:

   ```sh
   ~/.system/bin/system mcp --help </dev/null; echo "exit $?"
   ```

   It must print a `usage` line that names your mode, and `exit 2`; otherwise [update](update.md) first, since the key would get every tool. For a key that submits, `rows` of `system host status` must also have `machines` as `mounted`, or nothing limits the machine.

3. **Allow it on the Host's machine**: one line in `~/.ssh/authorized_keys`, with your mode and a date one month ahead, after which sshd refuses the key.

   ```text
   restrict,expiry-time="<YYYYMMDD>",command="/home/me/.system/bin/system mcp --read-only" ssh-ed25519 AAAA... system-read
   ```

   It limits this key only, not another login of the device. Your login shell must print nothing on such a start.

4. **Connect once by hand**, to accept the Host's key. A key with a passphrase goes into the `ssh-agent`.

   ```sh
   ssh -T -o IdentitiesOnly=yes -i ~/.ssh/system_read me@host </dev/null
   ```

5. **Register the server on the device:**

   ```sh
   way=(ssh -T -o BatchMode=yes -o IdentitiesOnly=yes -i ~/.ssh/system_read me@host)
   claude mcp add --scope user system -- "${way[@]}"   # Claude Code
   codex mcp add system -- "${way[@]}"                 # Codex CLI
   agy mcp add system "${way[@]}"                      # Antigravity CLI
   ```

   Have the client [ask before a tool that writes](connect-a-coordinator.md).

6. **Look at the tools the client lists.** `work_publish`, `work_cancel` and `account_list` must be missing; without `--submit` also `work_submit`, `todo_add`, `todo_change`, `project_add` and `topic_add`. If it lists more, [revoke the key](#revoke-a-key) first, then look at its command.

## Take back a key that submits

1. **Remove the name** from `names`, and a `submit` entry of that name from the [`mcp` row](mcp-over-tailnet.md#take-one-back), which lets the key in too. The Host refuses the machine's next call, over open connections too. Its Works go on.
2. **[Revoke the key](#revoke-a-key)**, or it is let in again when the name is.

When the device goes on with its token, keep the `mcp` entry: then only the second step stops the key, also its open connections.

## Revoke a key

Do this too before you [go back](update.md) to a release without the key's mode, which would serve it every tool.

1. **Remove its line** from `authorized_keys`. An open connection goes on, also after the expiry date, and can start new sessions.
2. **End the open connections.** List every SSH connection into your account:

   ```sh
   pgrep -u "$USER" -ax 'sshd(-session)?'
   ```

   It does not say which key opened one, so end them all. **This also ends your own connections**, the one you type in included, what runs in them outside `tmux`, and an `sshd` you run yourself:

   ```sh
   pkill -u "$USER" -x 'sshd(-session)?'
   ```

   To keep your own, `kill <PID>` each of the others; `pstree -sp $$` shows the PID of the one you type in.
3. **Look again** with the `pgrep`.
