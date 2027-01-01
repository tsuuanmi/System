---
summary: Runs one Attempt of a Worker with an agent CLI and returns its change or its text
covers: [packages/runtime/src/version.ts, packages/runtime/src/prompt.ts, packages/runtime/src/vendor-text.ts]
---
# runtime

## How it works

Each row has one Worker for each Account. The Runtime makes a worktree, or an empty directory for a text step that reads no repository, and starts the CLI in a [process namespace](docs/confinement.md#the-process-namespace), the prompt on stdin. The files of a change step are captured as one commit; a text is returned. `unavailable` in the result lets `work` ask another Worker.

Beside the turn the Runtime asks the CLI for its `--version`, which the record of the Attempt keeps as `cliVersion`.

## Contract

- A change comes back as one commit on the pinned base, with the Runtime's own message. Commits that the Worker made are flattened into it, and their messages are lost. The Runtime pushes nothing.
- `runAttempt` never throws: a failure is a result with a reason.
- What a cut-off turn wrote is captured, or the reason says why not and where the files stay. A capture that is not whole never succeeds.
- No Attempt waits for the version of its CLI, or fails for want of it. It is absent when the CLI gave none by the end of the turn: it failed, took over 30 seconds, printed anything but one line with its version, or was replaced meanwhile. The same program file is not asked again until the row starts anew. **Where `command` is a launcher that stays the same while the program behind it is updated, the record goes on naming the earlier version.**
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
