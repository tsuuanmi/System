---
summary: Runs one Attempt of a Worker with an agent CLI and returns its change or its text
covers: [packages/runtime/src/prompt.ts, packages/runtime/src/vendor-text.ts]
---
# runtime

Runs an agent CLI for one Attempt of a Worker, in a worktree at the pinned base commit, and returns one exact commit or a text.

## How it works

1. `work` gives a Worker a request. Each row has one Worker for each Account.
2. The Runtime makes a worktree, or an empty directory for a text step that reads no repository.
3. It writes the settings of this run and starts the CLI in a [process namespace](docs/confinement.md#the-process-namespace), the prompt on stdin.
4. The CLI ends with its answer, or is stopped.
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
| Set a row or Account | [Settings](docs/settings.md) |
| What a Worker can reach, and how to hide a path | [Confinement](docs/confinement.md), [on macOS](docs/confinement-on-macos.md) |
| Run the row `antigravity` | [Antigravity](docs/antigravity.md) |
| Use another machine | [Attempts on other machines](docs/other-machines.md) |

## Settings

The fields are in [Settings](docs/settings.md).

| Row | Without an Account |
| --- | --- |
| `claude-code` | One Worker on the operator's own login |
| `codex` | None |
| `antigravity`, for the synthesis of a research only | None. The Profile does not name [this row](docs/antigravity.md#set-it-up) |
