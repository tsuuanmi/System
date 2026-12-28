---
summary: What a contained Check can and cannot reach on Linux, and how to open what it needs
covers: [packages/verification/src/contain.ts]
related: ["[[packages/verification/docs/containment-on-macos]]", "[[packages/verification/docs/run-a-check]]", "[[docs/decisions/ADR-0009-development-phase]]"]
---
# Containment

Part of [verification](../README.md). Code: `src/contain.ts`. It is off by default: `sandbox: true` on the row `checks` turns it on. With `false` the Check has its own PID namespace, and none of the rest. It uses bubblewrap, not the DSH Sandbox row.

## Turn it on

A Check that uses only the system directories, its checkout and the tools on `PATH` needs nothing more. Otherwise open what it uses in `readable`:

| The Check uses | Open |
| --- | --- |
| Data or a tool outside `/usr` that `PATH` does not name | Its directory, for example `/mnt/<data>`, `/opt/<product>`, `/nix/store` |
| State of an installed package | Its directory in `/var/lib`, for example `/var/lib/texmf` for TeX |
| A tool on `PATH` that reads files beside its `bin`, `lib`, `lib64` and `libexec` | Those files: `~/.local/share/git-core`, `pkg` and `src` of a Go installation, `pyvenv.cfg` of a Python environment. Not the whole directory when it holds a login, as `~/.cargo/credentials.toml` |
| A service with a Unix socket | The path of the socket. Whoever reaches the socket of a container daemon controls the machine: opening it ends the containment |

`HOME` is empty and new on every run, so a package manager downloads everything each time. Give it a cache that stays, in a directory made for yourself alone (`mkdir -m 700 ~/.system-check-cache`):

```yaml
- id: checks
  name: '@system/verification/checks'
  config:
    sandbox: true
    readable: [/home/<operator>/.local/share/git-core]     # only when git is installed in ~/.local
    writable: [/home/<operator>/.system-check-cache]
    env:
      npm_config_store_dir: /home/<operator>/.system-check-cache/store
      COREPACK_HOME: /home/<operator>/.system-check-cache/corepack
```

Every Check that gets the cache can write in it for the next one. Give it only to repositories that trust each other, and keep downloads in it, never build output.

## What it closes

- **Files.** The whole file system is read-only. Of the directories in `/` only `/usr`, `/etc`, `/sys`, `/bin`, `/sbin` and `/lib*` stay in view. All others are empty: `/home`, `/root`, `/run`, `/var`, `/opt`, `/srv`, `/mnt` and what else is there. So are the operator's home, the Host home, `XDG_RUNTIME_DIR` and `hide`, wherever they are. `/tmp` and `/var/tmp` are private.
- **What comes back**, read-only: the tools on `PATH` (of a `.../bin` entry also `lib`, `lib64` and `libexec` beside it), the git directory of the repository, the file behind `/etc/resolv.conf`, and `readable`.
- **What it can write:** its scratch directory with the checkout and `HOME`, and `writable`.
- **Unix sockets with a file**, such as `/run/docker.sock`. Only one that `readable` names, or one in `writable`, is open. A directory in view that cannot be shown without its sockets is refused: the Check does not run, and the error names the directory and what to change. That is one the Host's user cannot list, one with a name that is not UTF-8, and one that takes the entries beside sockets over 200 in all.
- **Processes.** It has a process namespace of its own and ends with its parent.

## What it does not close

- **The network of the machine**, unless `network: false`. Then every local port of any user is open, among them databases, notebooks and debuggers (`ss -tuln` lists them), and every abstract Unix socket (`ss -xl | grep @`). A service that acts for whoever connects lets the Check act outside. `network: false` also ends name resolution and every address outside.
- **`/usr` and `/etc`** are readable, and so are files directly in `/`. Add secret places in them to `hide`.
- A socket in a directory in view that was bound to a relative path, moved, made in another network namespace or made after the Check began. Nothing under a hidden directory is open by this.
- A named pipe in a directory in view: a service that reads it gets what the Check writes.
- A `PATH` entry in a hidden directory that is no `bin`, or is a `bin` directly in a home or another hidden root (`~/bin`): it comes back with every file in it.
- The history of the repository, which the git directory holds.
- Memory, processor and disk have no limit, and there is no seccomp filter.

A repository whose objects live elsewhere (`objects/info/alternates`) is not handled.

## Tried

The tests and the Check of this repository passed contained on bubblewrap 0.4.0, Linux 5.4. Not tried: other versions and kernels, a setuid bubblewrap, a Check that needs a display or Docker.
