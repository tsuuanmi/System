---
summary: How to confine the commands of Workers and the Checks, what each can then reach, and how to turn it off
related: ["[[docs/operations/add-a-project]]", "[[packages/verification/docs/containment]]", "[[packages/runtime/README]]"]
---
# Turn the sandbox on or off

The sandbox confines the commands of the Claude Code Workers, those of the Codex Workers, and the Checks. It is off by default. One line of `cordis.patch.yml` turns it on or off for all three: the `checks` row names its value with the YAML anchor `&sandbox`, and the rows below repeat it. An alias is read only below its anchor, so keep the `checks` row first. [On macOS](#on-macos) the rows are others.

## Turn it on

1. **Make the directories.** `commandHome`, with a package store in it, as the [runtime package](../../packages/runtime/README.md#work-on-this-repository-in-the-sandbox) says. Without it every Attempt fails and names `commandHome`; a boot does not look for it. And the `root` of both rows, a directory of your own:

   ```sh
   mkdir -m 700 ~/.sw
   printf %s "$(realpath ~/.sw)" | wc -c    # its length in bytes
   ```

   Claude Code [needs a short one](../../packages/runtime/README.md#temporary-directories): at most 26 bytes less one for each digit of your user ID (`id -u`), so 22 for an ID of four digits. When your home is too long for that, make one elsewhere: `sudo install -d -m 700 -o "$USER" /srv/sw`.

2. **Write the rows.** A patch's `config` replaces the whole row config, so keep the `accounts` and the other fields your rows have:

   ```yaml
   - id: checks
     config:
       sandbox: &sandbox true
       readable: [/home/me/.local/share/git-core]
   - id: claude-code
     config:
       sandbox: *sandbox
       root: /home/me/.sw
       allowLocalSockets: true
       allowNestedNamespaces: true
       allowWrite: [/var/tmp]
       allowedDomains: [registry.npmjs.org]
       commandHome: /home/me/system-worker
   - id: codex
     config:
       sandbox: *sandbox
       root: /home/me/.sw
       allowLocalSockets: true
       allowWrite: [/var/tmp, /tmp/pnpm-store-operation-locks-<uid>]
       commandHome: /home/me/system-worker
   ```

   - `<uid>` is your user ID (`id -u`). pnpm makes that directory for its lock, with mode 700. When it is gone, as after `/tmp` was emptied, run `env -u XDG_RUNTIME_DIR corepack pnpm install --frozen-lockfile` in a checkout, outside the sandbox.
   - `readable` is for a `git` installed in the home; leave it out for one in `/usr`.
   - Keep the `root` of `codex` out of `/tmp`, which is hidden from its commands: a store under a root there cannot sync its parent directory.
   - Keep both roots out of the paths of `allowWrite`, which a command of any Attempt can write.

   The fields: [`claude-code`](../../packages/runtime/README.md#the-row), [`codex`](../../packages/runtime/README.md#the-codex-row), [`checks`](../../packages/verification/README.md#checks-config).

3. **Apply it.** [Try the settings](add-a-project.md#3-try-the-settings). `claude-code` and `codex` take the line within a few seconds, for the Attempts that start after it. `checks` waits for the [restart](add-a-project.md#4-restart), and `settings.pendingRestart` names it. A value that is not `true` or `false` is refused: `settings.reason` says so for the Worker rows, and for `checks` only the trial or the next start, which fails.

4. **Look.** `host.sandbox` of `system status` says `on` or `off` for each of the three rows as it runs now, not as the file has it.

**To turn it off**, write `sandbox: &sandbox false` and restart. The other fields can stay: of those shown only `root` has an effect then.

These rows carry this repository's own Works and Check, although [the whole suite does not pass in the Codex sandbox](../../packages/runtime/README.md#work-on-this-repository-in-the-sandbox). Not run with the real CLIs: the rows with this `root`.

## What each can reach

| | A Worker's command | The Check |
| --- | --- | --- |
| Writes | The worktree, its temporary directory, `allowWrite`, `commandHome` and, for Claude Code, the objects and the files of Git LFS in the repository's git directory, wherever it is; else not your home or `/etc` | Its checkout, its own empty home and temporary directories, and `writable` |
| Reads | Not the Host home, [the logins](../../packages/runtime/README.md#the-logins-that-are-hidden) or [`denyRead`](../../packages/runtime/README.md#paths-of-your-own-denyread), nor, with `allowLocalSockets`, `/tmp`. **Most of the disk stays readable**, the directories of other Attempts under a root in your home too | Not your home, the Host home or any directory in `/` but the system's, except what [is opened again](../../packages/verification/README.md#what-the-containment-enforces) |
| Network | Claude Code: only `allowedDomains`. Codex: none, so a package that is not in the store cannot be installed | Open, unless `network` is `false` |
| Sockets of the machine, such as Docker's | Hidden | Hidden, unless `readable` or `writable` opens one |

What stays reachable is in the known limits of the [Workers](../../packages/runtime/README.md#known-limits) and of the [Check](../../packages/verification/README.md#what-the-containment-enforces).

## After `pnpm-lock.yaml` changed

A Worker's `pnpm install --offline` can fail with `ERR_PNPM_NO_OFFLINE_META` until pnpm has [checked the new lockfile once online](../../packages/runtime/README.md#work-on-this-repository-in-the-sandbox). **Make `commandHome` anew for that**: every sandboxed Worker can write it, and an install with it as `HOME` runs what it holds with your rights.

1. Submit nothing, wait until `works.running` of `system host status` is 0, and stop the Host: `systemctl --user stop system-host`.
2. Move `commandHome` aside and make it anew with its store named: the first two commands of the [runtime package](../../packages/runtime/README.md#work-on-this-repository-in-the-sandbox). Fill again whatever else you had put in it.
3. Outside the sandbox, in a checkout of the new commit that has no `node_modules`, run this with your `commandHome` for `HOME`: `env -u XDG_CACHE_HOME -u XDG_CONFIG_HOME HOME=/home/me/system-worker corepack pnpm install --frozen-lockfile`.
4. Start the Host: `systemctl --user start system-host`.

## On macOS

```yaml
- id: claude-code
  config:
    sandbox: true
    root: /Users/me/.sw
    allowedDomains: [registry.npmjs.org]
    commandHome: /Users/me/system-worker
    accounts:
      - ref: claude-code/2
        models: { standard: sonnet }
- id: codex
  config:
    sandbox: true
    commandHome: /Users/me/system-worker
```

- `allowLocalSockets`, `allowNestedNamespaces` and `tokenRef` are refused there.
- Every Claude Code Account first needs [a login of its own kind](add-an-account.md#claude-code-for-the-sandbox-on-macos); a Codex Account stays as it is. A Claude Code row without Accounts is `signed-out`, unless your own login is in `~/.claude/.credentials.json`.
- The `checks` row takes `sandbox: true` too, for a Check that itself makes no sandbox and no launchd job. This repository's own does, so leave the row without it here. What is refused and was tried: [the containment on macOS](../../packages/verification/README.md#the-containment-on-macos).
- **Hidden from a Worker's command**: the Host home, [the logins](../../packages/runtime/README.md#the-logins-that-are-hidden) and `denyRead`, and from Codex `/tmp` too.
- **Not hidden**: every process of the machine and its environment, most of the disk, and perhaps the Keychain. A Check or a row with the sandbox off runs without this confinement, and a token in the environment of such a CLI can be read. So turn it on in both rows, and keep tokens out of the environment of your other programs.
- **Not yet run on a Mac with a real login**: [what was tried](../../packages/runtime/README.md#the-sandbox-on-macos).
