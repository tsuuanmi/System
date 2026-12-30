---
summary: Runs one Attempt of a Worker with an agent CLI and returns its change or its text
related: ["[[packages/work/README]]", "[[packages/verification/README]]", "[[docs/architecture/development-phase]]"]
---
# runtime

Runs an agent CLI for one Attempt of a Worker, in a worktree at the pinned base commit, and returns one exact commit or a text.

## How it works

1. `work` gives a Worker a request. Each row has one Worker for each Account.
2. The Runtime makes a worktree, or an empty directory for a text step that reads no repository.
3. It writes the settings of this run and starts the CLI in a [process namespace](docs/process-namespace.md), the prompt on stdin.
4. The CLI ends with a structured result, or is stopped.
5. The files of a change step are captured as one commit. A text is returned.
6. What still runs of the Attempt is ended, and its directory goes.
7. The result is `succeeded`, `failed` or `cancelled`, with a reason. `unavailable` in it lets `work` ask another Worker.

## Contract

- A change comes back as one commit on the pinned base. The Runtime pushes nothing.
- `runAttempt` never throws: a failure is a result with a reason.
- What a cut-off turn wrote is captured, or the reason says why not and where the files stay. A capture that is not whole never succeeds.
- A lost Attempt is not settled while a process of it may still run.
- The CLI never runs without its process namespace, or its job on macOS. That is no containment: files and network are open to a command unless the row says `sandbox: true`.
- System writes the token of an Account to no file of the Attempt and no command line.
- An Attempt that may have begun on another machine runs nowhere else until that machine has said that it ended.

## Find what you need

| Task | Read |
| --- | --- |
| Follow an Attempt | [Run an Attempt](docs/run-an-attempt.md) |
| Prompt and report | [What a Worker is told](docs/what-a-worker-is-told.md) |
| A file missing from a change | [What a capture takes](docs/what-a-capture-takes.md) |
| Files left on disk | [Files that stay](docs/files-that-stay.md) |
| Set a row or Account | [Settings](docs/settings.md) |
| Sign in, read quota | [Accounts and quota](docs/accounts-and-quota.md) |
| Understand a failure | [Failures](docs/failures.md) |
| Repair in the same session | [Go on in a session](docs/go-on-in-a-session.md) |
| What a Worker can reach | [Confinement](docs/confinement.md), [its git directory](docs/the-git-directory.md), [its processes](docs/process-namespace.md), [on macOS](docs/confinement-on-macos.md) |
| Hide your own paths | [Hide paths](docs/hide-paths.md) |
| Open sockets, shorten `root` | [Sockets and temporary directories](docs/sockets-and-temporary-directories.md) |
| Confine Works on this repository | [This repository in the sandbox](docs/this-repository-in-the-sandbox.md) |
| One CLI | Claude Code: [settings of the repository](docs/settings-of-the-repository.md). [Codex](docs/codex.md). [Antigravity](docs/antigravity.md) |
| Use another machine | [Attempts on other machines](docs/other-machines.md) |
| After a killed Host | [After a restart](docs/after-a-restart.md) |

## Settings

The fields are in [Settings](docs/settings.md).

| Row | Without an Account |
| --- | --- |
| `claude-code` | One Worker on the operator's own login |
| `codex` | None |
| `antigravity`, for the synthesis of a research only | None. The Profile does not name [this row](docs/antigravity.md#set-it-up) |

## Code

| Path | Holds | Held by |
| --- | --- | --- |
| `src/index.ts` | What the rows share | `tests/contract.test.ts` |
| `src/prompt.ts` | The prompt | `tests/claude-code.test.ts`, `tests/codex.test.ts` |
| `src/claude-code.ts`, `src/codex.ts`, `src/antigravity.ts` | One row each | The test of the same name |
| `src/vendor-text.ts` | The one place where the wording of a CLI is read | The tests of the rows |
| `src/remote.ts` | Attempts on other machines | `tests/remote.test.ts` |
| `src/machine-protocol.ts`, `bin/worker-machine.ts` | The requests, and the program there | `tests/worker-machine.test.ts` |

The tests use stand-ins for the CLIs and `ssh`. When the version of a CLI changes, try its row with the real one. For Claude Code:

```sh
SYSTEM_REAL_CLAUDE=1 node --test packages/runtime/tests/real-cli.test.ts # costs money, needs the login
```

## Connected

Called by [work](../work/README.md). Captures are made by [git](../git/README.md). [What it is built on](../../docs/architecture/built-on.md). [Why the sandbox is off by default](../../docs/architecture/development-phase.md#what-is-on-and-off).
