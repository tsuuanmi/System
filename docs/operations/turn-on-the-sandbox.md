---
summary: How to confine the commands of Workers and the Checks, and what each can then reach
---
# Turn the sandbox on or off

The sandbox confines the commands of the Workers of the rows `claude-code` and `codex`, and the Checks. It is off by default. One line of `cordis.patch.yml` turns it on or off for all three: the `checks` row, which stands first, names its value `&sandbox`, and the others repeat it.

## Turn it on

1. **Make the directories.** `commandHome`, [with a package store in it](../../packages/runtime/docs/confinement.md#this-repository-in-the-sandbox): without it every Attempt fails. And the `root` of both rows, `mkdir -m 700 ~/.sw`. For `claude-code` its real path may have [at most 26 bytes](../../packages/runtime/docs/confinement.md#sockets-and-temporary-directories), less one for each digit of your user ID. These rows with this `root` have not been run with the real command lines. When your home is too long: `sudo install -d -m 700 -o "$USER" /srv/sw`.

2. **Write the rows.** A patch's `config` replaces the whole row config, so keep the `accounts` and other [fields](../../packages/runtime/docs/settings.md) your rows have:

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

   - `readable` is for a `git` in your home. Keep both roots out of the paths of `allowWrite`, which a command of any Attempt can write, and that of `codex` out of `/tmp`, which is hidden from its commands.
   - The last path of `codex` is the lock of pnpm, with your user ID. An install outside the sandbox, `XDG_RUNTIME_DIR` unset, makes it again.

3. **Apply it.** [Try the settings](add-a-project.md#3-try-the-settings). The Worker rows take the line within seconds, for new Attempts. **`checks` waits for the [restart](add-a-project.md#4-restart).** `host.sandbox` of `system status` says `on` or `off` for each running row.

**To turn it off**, write `sandbox: &sandbox false` and restart.

## What each can reach

| | A Worker's command | The Check |
| --- | --- | --- |
| Writes | The worktree, its temporary directory, `allowWrite`, `commandHome` and, for Claude Code, objects and LFS files of the repository's git directory | Its checkout, its own empty home and temporary directories, and `writable` |
| Reads | **Most of the disk.** Not the Host home, [the logins](../../packages/runtime/docs/confinement.md#the-logins-that-are-hidden), [`denyRead`](../../packages/runtime/docs/confinement.md#hide-paths-with-denyread) or, with `allowLocalSockets`, `/tmp`. Codex on Linux still reads [its repository's git directory](../../packages/runtime/docs/confinement.md#the-git-directory) there | The system's directories and [what is opened again](../../packages/verification/docs/containment.md#what-it-closes), not your home or the Host home |
| Network | Claude Code: only `allowedDomains`. Codex: none | Open, unless `network` is `false` |
| Sockets of the machine | Hidden | Hidden, unless `readable` or `writable` opens one |

## After `pnpm-lock.yaml` changed

A Worker's offline install can fail until pnpm has checked the new lockfile once online. **Never install in the old `commandHome`**: every sandboxed Worker can write it, and an install there runs what it holds with your rights.

1. Submit nothing, wait until no Work runs, and [stop the Host](run-the-host.md).
2. Move `commandHome` aside and [make it anew](../../packages/runtime/docs/confinement.md#this-repository-in-the-sandbox) with the new lockfile, `XDG_CACHE_HOME` and `XDG_CONFIG_HOME` unset. Fill again what else it held.
3. Start the Host.

## On macOS

Not yet run with a real login. Write `sandbox: true` in both Worker rows, with a `commandHome`. Give `claude-code` also its `allowedDomains` and a short `root`, such as `/Users/me/.sw`: [the default is too long](../../packages/runtime/docs/confinement-on-macos.md#the-sandbox-of-a-worker). `allowLocalSockets`, `allowNestedNamespaces` and `tokenRef` are refused, so every Claude Code Account first needs [a login of its own kind](add-an-account.md#claude-code-for-the-sandbox-on-macos). `checks` takes `sandbox: true` only for a Check that itself makes [no sandbox and no launchd job](../../packages/runtime/docs/confinement-on-macos.md#the-sandbox-of-a-check).

**A Worker's command can still read the environment of every process**, most of the disk, and perhaps the Keychain. So turn it on in both rows, and keep tokens out of the environment of your programs.
