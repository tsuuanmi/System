---
summary: What a command of a Worker sees of other processes, what the namespace does not separate, and what runs outside it
related: ["[[packages/work/README]]", "[[packages/runtime/docs/confinement]]", "[[packages/runtime/docs/confinement-on-macos]]"]
---
# The process namespace

Part of [runtime](../README.md). Code: `inNamespace` in `packages/work/src/processes.ts`. The CLI of an Attempt, and so every command of its Worker, runs in a process namespace of its own, made by bubblewrap, whatever `sandbox` says. So do a [Check](../../verification/docs/run-a-check.md) and the commands of a case. A Mac has [a job instead](confinement-on-macos.md#a-job-in-place-of-the-namespace).

- A command sees and signals only the processes of its own Attempt. What it leaves running ends with it.
- **It is no file or network containment.** With the sandbox off a command can still reach the serving Host, or a service that acts for it, through a socket.
- Where the namespace cannot be made, the Host does not start and [says why](../../../docs/operations/when-something-fails.md). If it stops working later, the Attempt fails.

## What a tool may stumble on

- Process IDs start again in each namespace, so a file in a shared `/tmp` named by one can meet that of another Attempt. Use `mktemp`.
- `sudo` and other setuid programs do not work, nor does `systemd-run --user --scope`. Neither a Worker nor a Check gets `XDG_RUNTIME_DIR`.

## What the Host starts outside

`git` and what its configuration makes it run, `gh`, `ssh`, `rm`, `chmod`, the page of the [`ui` row](../../ui/README.md), the Codex quota reading, and the system's tools for namespaces, jobs and schedules.

## Filters run outside

Hooks, signing and `fsmonitor` of git are off ([and what cannot be](../../git/docs/call-git.md#hooks-and-signing)). **Filter drivers are not**: a `filter.<name>.clean`, `smudge` or `process` in the configuration of the repository or of the operator runs when the Host checks a commit out or captures a change.

- **A driver whose command is a path in the repository runs the file as the Worker left it: name a program outside the repository.**
- A fetch or push also runs the credential helper and ssh command configured for it.
- With the sandbox off a command can write the repository's configuration, so a program it names there runs outside the namespace.
