---
summary: What a command of a Worker sees of other processes, what the namespace does not separate, and what runs outside it
related: ["[[packages/work/README]]", "[[packages/runtime/docs/confinement]]", "[[packages/runtime/docs/confinement-on-macos]]"]
---
# The process namespace

Part of [runtime](../README.md). Code: `inNamespace` in `packages/work/src/processes.ts`. The CLI of an Attempt, and so every command of its Worker, runs in a process namespace of its own, whatever `sandbox` says. bubblewrap makes it. A [Check](../../verification/docs/run-a-check.md), the commands of a case and `muse-cli` get theirs in the same way. A Mac has [a job instead](confinement-on-macos.md#a-job-in-place-of-the-namespace).

- A command sees and signals only the processes of its own Attempt. `ps`, `pkill` and `kill` find none of the Host, of a Check or of another Attempt.
- **It is no file or network containment.** Files, network, environment and user are the same, and so are the sockets under `/run`. With the sandbox off a command can still reach the serving Host, or a service that acts for it, through a socket.
- What a command leaves running ends with it. From outside, a cancel, the time limit and the [settlement](after-a-restart.md) find every process by the mark of the Attempt.

## What a tool may stumble on

- Process IDs start again in each namespace. A tool that names a file in a shared `/tmp` by its process ID can meet that of another Attempt or Check. `mktemp` and `mkdtemp` do not repeat.
- `sudo` and other setuid programs do not work. Files of other users show the owner `nobody`.
- `systemd-run --user --scope` fails, because the service manager reads the process ID as one of the machine. A Host started inside then falls back to process groups. Neither a Worker nor a Check gets `XDG_RUNTIME_DIR`.
- A missing CLI ends with status 127 and `not found`, one ended by a signal with 128 and its number.

Where the namespace cannot be made, the Host does not start and says why ([setup guide](../../../docs/operations/when-something-fails.md)). If it stops working later, the Attempt fails: nothing runs without it. Each start costs about 60 ms (bubblewrap 0.4.0, Linux 5.4).

## What the Host starts outside

- bubblewrap itself, the parent of each namespace.
- `git`, and what the configuration of the repository or the operator makes it run. Hooks, signing and `fsmonitor` are off ([and what cannot be](../../git/docs/call-git.md#hooks-and-signing)). **Filter drivers are not**: see below.
- `gh`, for pull requests, and `ssh`, for [Checks](../../verification/docs/other-machines.md) and [Attempts](other-machines.md) on other machines, with `node --version` for the first.
- `rm`, which removes the directories of an Attempt, and `chmod`, before a checkout of a Check is removed.
- The page of the [`ui` row](../../ui/README.md), with `tailscale serve` where the row has `serve`, and on macOS `caffeinate`, which keeps the machine awake.
- On macOS `launchctl`, `ps`, `perl` and `sysctl`, for the jobs.
- `systemd-analyze`, for the calendar of a Schedule, and the `systemd-run` and `systemctl` calls of the DSH subprocess service.
- The Codex quota reading (`codex app-server`), which runs no command of a Worker.

What an operator runs, such as `system update`, is outside too.

## Filters run outside

A `filter.<name>.clean`, `smudge` or `process` runs when the Host checks a commit out or captures a change. It is the driver that the configuration of the repository or of the operator names, never one of a nested repository or of the worktree's git directory. The files of the worktree choose only which of those applies.

**A driver whose command is a path in the repository runs the file as the Worker left it: name a program outside the repository.** A fetch or push also runs the credential helper and ssh command configured for it. With the sandbox off a command can write the repository's configuration, so a program it names there runs outside the namespace.
