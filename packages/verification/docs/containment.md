---
summary: What a contained Check can and cannot reach, and how to open what it needs
covers: [packages/verification/src/contain.ts]
---
# Containment

`sandbox: true` on the row `checks` turns it on. This page is about Linux, where bubblewrap contains the Check; [macOS](#on-macos) differs.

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

## The time limit

With `sandbox` on or off, `/usr/bin/perl` with its module `Time::HiRes` holds a Check to its limit. The package `perl` brings both; a system with `perl-base` or `perl-interpreter` alone can lack the module. Without them a Check gives no Verdict, and the reason says "no perl with Time::HiRes runs at /usr/bin/perl".

At the limit the Check gets an interrupt, and what is left after 10 seconds is killed. The status is 124, or on Linux 137 when the command itself had to be killed.

## What it does not close

- **The network of the machine**, unless `network: false`. Every local port of any user is open, among them databases, notebooks and debuggers (`ss -tuln` lists them), and every abstract Unix socket (`ss -xl | grep @`). A service that acts for whoever connects lets the Check act outside.
- **`/usr` and `/etc`**, and files directly in `/`, are readable. Add secret directories to `hide`.
- In a directory in view: a named pipe, and a socket that was bound to a relative path, moved, made in another network namespace or made after the Check began.
- A `PATH` entry in a hidden directory that is no `bin`, or is a `bin` directly in a home or another hidden root (`~/bin`): it comes back with every file in it.
- The history of the repository. Memory, processor and disk have no limit, and there is no seccomp filter.

A repository with `objects/info/alternates` is not handled.

## On macOS

A `sandbox-exec` profile contains the Check, in [a launchd job](../../runtime/docs/confinement-on-macos.md). **Leave it off for a Check that uses `sandbox-exec`, `launchctl` or a pseudo-terminal**, as the tests of this repository do. A Check killed at [its limit](#the-time-limit) has status 124. A path in `readable` or `writable` that is not there, or a hidden one in a `writable` one, stops the Check without a Verdict.

- **Refused**, to read, write, run or link: `/Users`, `/Volumes` and every other directory in `/` that is not of the system, the shared temporary directories, the operator's home, the Host home, the login directory of each Account that signs in from a file, and `hide`.
- **Open again:** the tools on `PATH`, the git directory of the repository and `readable`. A hidden path inside a `readable` one stays hidden, unlike on Linux; one named in both is open.
- **Written:** the scratch directory and `writable`.
- **`network: false` refuses every address**, the loopback one included. A Unix socket is open only in the scratch directory and `writable`, or when `readable` names it.
- **Other programs:** it may not ask one to open something, send it an Apple event or attach a debugger to a process that is not its own, and may not run `top`.

There is no private `/tmp`: `TMPDIR` is `<scratch>/tmp`, unless `env` sets another. `mktemp` needs a template: `mktemp "$TMPDIR/x.XXXXXX"`. Name a Unix socket there by a relative path, as the whole one is too long.

It does not close:

- **the environment of the user's other processes**: keep tokens out of it, and turn on the sandbox of `claude-code` too;
- `/System`, `/Library`, `/Applications`, `/usr`, `/opt`, most of `/private` and files directly in `/`: add secret places to `hide`;
- the `configDir` of an Account with a `tokenRef` outside the refused directories: name it in `hide` when it holds a login;
- with `network: true`, every port of the machine;
- system services, such as the Keychain, shared memory of the user's programs, and the use of memory, processor and disk.

The scratch directory is removed by name: a link that takes its place after the last look is followed.
