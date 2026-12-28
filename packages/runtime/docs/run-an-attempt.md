---
summary: What happens during one Attempt, how its result is decided, and what is kept of it
covers: [packages/runtime/src/index.ts]
related: ["[[packages/work/README]]", "[[packages/git/README]]", "[[packages/runtime/docs/what-a-capture-takes]]", "[[packages/runtime/docs/files-that-stay]]"]
---
# Run an Attempt

Part of [runtime](../README.md). Code: `runAttempt` in `src/index.ts`.

## The root

A row makes its `root` with mode 0700. One that is there is refused when it belongs to another user, or when its group or others may write it; a link is judged by the directory it leads to. The Attempt then fails before anything is written, and the reason says what to run, such as `chmod go-w '<path>'`. A Claude Code quota reading gives nothing and says it on the stderr of the Host. The [settlement](after-a-restart.md) of an earlier Attempt does not look at the owner or the mode of `root`.

An Attempt whose directory `<root>/<attempt>` is there already fails and removes nothing.

## The result

Decided in this order: **cancelled**, **failed by the time limit**, **failed by the turn**, **succeeded**.

| The turn of a change step | Result | The files |
| --- | --- | --- |
| Ended with `done`, every criterion `met` or `check` | `succeeded` | Captured |
| Ended with `done`, a criterion `unmet` or `blocked` | `failed`: `the Worker finished without meeting every criterion` | Captured |
| Ended with `blocked` | `failed`: `the Worker is blocked: ...` | Captured |
| Was cut off: the Worker is [unavailable](failures.md) | `failed`, `unavailable` | Captured |
| Reached the time limit | `failed`, `timedOut` | Captured once no process is left. `work` [goes on from them once](../../work/docs/run-an-attempt.md#the-time-limit) |
| Gave an invalid result, or the CLI failed otherwise | `failed` | Not kept |
| Was cancelled, by a stop of the Host or of its Work | `cancelled` | Captured when 3 seconds are enough. Else the reason ends with `nothing was kept: <why>` |

- Files that equal the base give the base as the change of a failed Attempt, so a failed result without a change never says that nothing was changed.
- A capture that [is not whole](what-a-capture-takes.md) fails the Attempt, also after `done`. The reason says `the change is not whole` and names what was left out. The rest is the change, or none when nothing else was changed.
- When the capture fails too, the reason gives both failures and there is no change: [the files stay](files-that-stay.md). When only the refs could not be written, the commit is still the change of the failed Attempt.
- `model` in the result is what the CLI says it runs, so an alias such as `sonnet` becomes the exact name. Where it says none, and always for Codex, it is what was passed; it is absent when the CLI chose by itself.

The Host checks the report again: a wrong, missing or repeated criterion ID fails the step and keeps the change. It checks presence and IDs, never the truth of evidence.

## The limits

| What | Limit |
| --- | --- |
| The turn | `timeoutMinutes` of the row, 60 |
| The capture after a turn | 10 minutes. More is a hang, such as that of a filter, and fails the Attempt. A stop of the Host does not shorten it |
| The capture after a cancel | 3 seconds, of the 10 that the Host has for its whole stop |
| The output kept | The last 64 MiB of stdout, 64 KiB of stderr |

When the Host's own stop limit comes first the files stay, and the next Host [settles the Attempt](after-a-restart.md). **Known limit**: the removal of the files has no limit, so a disk that hangs holds the Slot.

## A process that git left

A git filter can leave a process in the background. The processes [that carry the mark of the Attempt](../../work/docs/how-a-work-moves.md#what-runs-at-once) are ended before the answer. Where one cannot be, the reason says that `a process of the Attempt may still run`, and an Attempt that would have succeeded with a change is `failed`, its change still given.

## After an Attempt that was cut off

The next one gets that commit as `kept`. Its worktree is a checkout of it, and its capture is still one commit on the base. When the kept commit cannot be checked out, the Attempt starts from the base and the prompt says nothing of earlier files.

## A text step

- It gets an empty directory. With a `base`, as for `review`, it gets a worktree of that commit; what is written there is thrown away.
- Nothing is captured. A text that is missing is invalid; `work` checks whether it is blank or too large.
- `blocked` fails it with its reason.
- A CLI that had printed its whole result, with `done`, before the time limit stopped it succeeds with that text. Half a result is none.
