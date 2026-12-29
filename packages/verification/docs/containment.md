---
summary: What a contained Check can and cannot reach, and how to open what it needs
covers: [packages/verification/src/contain.ts]
related: ["[[packages/verification/docs/containment-on-macos]]", "[[packages/verification/docs/run-a-check]]", "[[docs/architecture/development-phase]]"]
---
# Containment

Part of [verification](../README.md). `sandbox: true` on the row `checks` turns it on. This page is about Linux, where bubblewrap contains the Check; [macOS](containment-on-macos.md) differs.

## Turn it on

The system directories, the checkout and the tools on `PATH` are open. Name in `readable` what else the Check uses:

- the directory of data or a tool outside `/usr` that `PATH` does not name, and of a package's state in `/var/lib`;
- files that a tool on `PATH` reads beside its `bin`, `lib`, `lib64` and `libexec`: not the whole directory when it holds a login;
- the Unix socket of a service, by its path. **Who reaches the socket of a container daemon controls the machine: opening it ends the containment.**

`HOME` is empty and new on every run. Give a package manager a cache that stays, in a directory made for yourself alone (`mkdir -m 700 ~/.system-check-cache`):

```yaml
- id: checks
  name: '@system/verification/checks'
  config:
    sandbox: true
    writable: [/home/<operator>/.system-check-cache]
    env:
      COREPACK_HOME: /home/<operator>/.system-check-cache/corepack
      npm_config_store_dir: /home/<operator>/.system-check-cache/store
```

Every Check that gets the cache can write in it for the next one. Give it only to repositories that trust each other, for downloads, never for build output.

## What it closes

- **Files.** Everything is read-only. Of the directories in `/`, only `/usr`, `/etc`, `/sys`, `/bin`, `/sbin` and `/lib*` stay in view; the others are empty. So are the operator's home, the Host home, `XDG_RUNTIME_DIR` and `hide`, wherever they are. `/tmp` and `/var/tmp` are private.
- **What comes back**, read-only: the tools on `PATH` (of a `.../bin` entry also `lib`, `lib64` and `libexec` beside it), the git directory of the repository, the file behind `/etc/resolv.conf`, and `readable`.
- **What it can write:** its scratch directory with the checkout and `HOME`, and `writable`.
- **Unix sockets with a file.** Only one that `readable` names, or one in `writable`, is open. Where a directory in view cannot be shown without its sockets, the Check does not run, and the error says what to change.

## What it does not close

- **The network of the machine**, unless `network: false`. Every local port of any user is open, among them databases, notebooks and debuggers (`ss -tuln` lists them), and every abstract Unix socket (`ss -xl | grep @`). A service that acts for whoever connects lets the Check act outside.
- **`/usr` and `/etc`**, and files directly in `/`, are readable. Add secret directories to `hide`.
- In a directory in view: a named pipe, and a socket that was bound to a relative path, moved, made in another network namespace or made after the Check began.
- A `PATH` entry in a hidden directory that is no `bin`, or is a `bin` directly in a home or another hidden root (`~/bin`): it comes back with every file in it.
- The history of the repository. Memory, processor and disk have no limit, and there is no seccomp filter.

A repository with `objects/info/alternates` is not handled.
