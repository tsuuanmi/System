---
summary: Runs one Attempt of a Worker with the Claude Code, Codex or Antigravity CLI and returns its change or its text
related: ["[[packages/work/README]]", "[[packages/verification/README]]", "[[docs/decisions/ADR-0009-development-phase]]"]
---
# runtime

Runs one Attempt of a Worker: a worktree at the pinned base commit, an agent CLI in it, and the result as one exact commit or as a text. It implements the `Worker` of [work](../work/README.md). The agents are the Claude Code CLI, the Codex CLI and, for reviews only, the Antigravity CLI.

## How it works

1. `work` gives a Worker of one of the rows a request. A row has one Worker for each Account.
2. The Runtime makes `<root>/<attempt>/work`: a detached worktree for a change, or for a text step that reads a repository, and an empty directory for any other text.
3. It writes the settings of this one run beside the worktree, and starts the CLI in a [process namespace](docs/process-namespace.md) with the prompt on stdin.
4. The CLI ends with a structured result, or is stopped by a cancel or the time limit.
5. The files of a change step are captured as one commit on the base and kept under refs of System. A text is returned.
6. What still runs of the Attempt is ended, and its directory and registration go.
7. The result is `succeeded`, `failed` or `cancelled`, with a reason. `unavailable` in it lets `work` ask another Worker.

An Account of Claude Code can have its Attempts run on [another machine](docs/other-machines.md).

## Contract

- A change comes back as one commit on the pinned base. The Runtime pushes nothing.
- `runAttempt` never throws: whatever goes wrong is a result with a reason.
- What a cut-off turn wrote is captured, or the reason says why not and where the files stay. A capture that is not whole never succeeds.
- A lost Attempt is not settled while a process of it may still run.
- The CLI of an Attempt never runs without its process namespace, or its job on macOS. That is no containment: files and network are open to a command unless the row says `sandbox: true`.
- System writes the token of an Account to no file of the Attempt and no command line.
- An Attempt that may have begun on another machine runs nowhere else until that machine has said that it ended.

## Find what you need

| You want to | Read |
| --- | --- |
| Follow one Attempt, or see what is kept of it | [Run an Attempt](docs/run-an-attempt.md) |
| Know what the prompt says and what a Worker reports | [What a Worker is told](docs/what-a-worker-is-told.md) |
| See why a file is not in the change | [What a capture takes](docs/what-a-capture-takes.md) |
| Find or remove files that stayed | [Files that stay](docs/files-that-stay.md) |
| Set a row or an Account | [Settings](docs/settings.md) |
| Sign in an Account, or read its quota and usage | [Accounts and quota](docs/accounts-and-quota.md) |
| Understand the reason of a failed Attempt | [Failures](docs/failures.md) |
| Know when a repair goes on in the earlier session | [Go on in a session](docs/go-on-in-a-session.md) |
| Know what a Worker can reach | [Confinement](docs/confinement.md) |
| Hide a path of your own | [Hide paths with `denyRead`](docs/hide-paths.md) |
| Know what a repository's own Claude Code settings may do | [Settings of the repository](docs/settings-of-the-repository.md) |
| Open sockets to commands, or shorten `root` | [Sockets and temporary directories](docs/sockets-and-temporary-directories.md) |
| Run Works on this repository in the sandbox | [This repository in the sandbox](docs/this-repository-in-the-sandbox.md) |
| Know what a command sees of other processes | [The process namespace](docs/process-namespace.md) |
| Run Workers on a Mac | [Confinement on macOS](docs/confinement-on-macos.md) |
| Work on the Codex row | [Codex](docs/codex.md) |
| Set up reviews by Antigravity | [Antigravity](docs/antigravity.md) |
| Let another machine take Attempts | [Attempts on other machines](docs/other-machines.md) |
| Know how that machine is asked, and what stays there | [The calls to a machine](docs/machine-calls.md) |
| Know what a killed Host leaves behind | [After a restart](docs/after-a-restart.md) |
| Update a CLI, or see what was tried with it | [Tried with the real CLIs](docs/tried-with-the-real-clis.md) |

## Settings

Three rows, each with a list `accounts`. An unknown or wrong field stops the row and is named. Every field is in [Settings](docs/settings.md).

| Row | Without an Account |
| --- | --- |
| `claude-code` | One Worker on the operator's own login |
| `codex` | None |
| `antigravity` | None. [Its fields](docs/antigravity.md#set-it-up); the Profile does not name this row |

## Code

| Path | Holds | Held by |
| --- | --- | --- |
| `src/index.ts` | What the rows share: `runAttempt`, `settleIn`, the hidden logins, the environment, `spawn` | `tests/contract.test.ts` |
| `src/prompt.ts` | The prompt | `tests/claude-code.test.ts`, `tests/codex.test.ts` |
| `src/claude-code.ts` | The row `claude-code` | `tests/claude-code.test.ts` |
| `src/codex.ts` | The row `codex` | `tests/codex.test.ts` |
| `src/antigravity.ts` | The row `antigravity` | `tests/antigravity.test.ts` |
| `src/vendor-text.ts` | The one place where the wording of a CLI is read | The tests of the rows |
| `src/remote.ts` | The Host's side of an Attempt elsewhere | `tests/remote.test.ts` |
| `src/machine-protocol.ts`, `bin/worker-machine.ts` | The requests, and the program there | `tests/worker-machine.test.ts` |

```sh
node --test "packages/runtime/tests/*.test.ts"                           # about 90 s at low priority
SYSTEM_REAL_CLAUDE=1 node --test packages/runtime/tests/real-cli.test.ts # the real CLI: a few cents, needs the login
```

The tests use real git and stand-ins for the CLIs and `ssh`. The first command also runs the sandbox of the real `codex` where it is installed, with a stand-in login.

## Connected

Called by [work](../work/README.md), which chooses the Worker and ends lost processes. Captures are made by [git](../git/README.md). What it is built on: [packages](../../docs/architecture/built-on.md). Why the sandbox is off by default: [ADR-0009](../../docs/decisions/ADR-0009-development-phase.md).
