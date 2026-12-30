---
<<<<<<< HEAD
summary: What confines a Worker on a Mac, where the login must be, and what a command can still read there
related: ["[[packages/work/README]]", "[[packages/runtime/docs/confinement]]", "[[packages/runtime/docs/process-namespace]]", "[[docs/operations/install-on-macos]]"]
=======
summary: What confines Workers and Checks on a Mac, what they can still reach there, and how launchd keeps the Host
covers: [packages/work/src/macos.ts, packages/work/bin/macos-namespace.ts, packages/verification/src/contain.ts, packages/host/src/awake.ts]
>>>>>>> 04d38eabad5eb2fe03519eed81dac32c589c28cc
---
# On macOS

**Not yet run on a Mac with a real login.** Work there only on repositories you trust.

## What a Worker or a Check can still reach

Each command runs in a launchd job in place of the process namespace, and can signal only its own children.

- **Every process of the machine, with the environment of the Host user's** (`ps -E`) and any token in it. So no login may be in an environment: with the sandbox on `tokenRef` is refused, and Claude Code signs in from [a file](../../../docs/operations/add-an-account.md#claude-code-for-the-sandbox-on-macos). A login in the Keychain does not count.
- Most of the disk for a Worker, and perhaps the Keychain.
- **The git directory, more than on Linux:** only `refs`, `HEAD`, `packed-refs`, `config`, `config.worktree`, `hooks` and `info` are denied, where they were there when the Attempt began.
- What the Host starts outside a job, such as a git filter: one of Apple's own programs is not found when it is left behind.

**A record in `namespaces/` of the Host home that cannot be read keeps the Slot of its Attempt**: the Host names the file on its stderr, once.

## The sandbox of a Worker

- Keep the `commandHome` of `claude-code` outside the Host home and `denyRead`, and the `root` of `codex` out of `/tmp`.
- Give `claude-code` a short `root`, such as `/Users/me/.sw`: the path of its temporary directory has at most 40 bytes, `/private` counted.
- Write `mktemp "$TMPDIR/x.XXXXXX"`; without a template it is refused. A contained Check needs it too.

## The sandbox of a Check

**Leave it off for a Check that uses `sandbox-exec`, `launchctl` or a pseudo-terminal**, as the tests of this repository do. A hidden path inside a `readable` one stays hidden, unlike on Linux; one named in both is open. It does not close:

- `/System`, `/Library`, `/Applications`, `/usr`, `/opt`, most of `/private` and files directly in `/`: add secret places to `hide`;
- the `configDir` of an Account with a `tokenRef` outside the refused directories: name it in `hide` when it holds a login;
- with `network: true`, every port of the machine;
- system services, and shared memory of the user's programs.

## The Host under launchd

[Load, stop and change the job](../../../docs/operations/install-on-macos.md). Its keys are those that `system unit` prints; run that without `sudo`.

- launchd starts the Host again every 5 seconds, also after exit 2 (usage) and 3 (another Host): read `logs/host.err.log`.
- "Could not be confirmed on the new release" means that launchd's last answer is unknown, not that the Host failed.
- `caffeinate` holds off idle sleep, but not a sleep that a person asks for or a closed lid.
- **Do not delete a `*.lock` of the home while it is held**: the next process would lock a new one.
