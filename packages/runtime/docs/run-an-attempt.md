---
summary: What happens during one Attempt, how its result is decided, and what is kept of it
covers: [packages/runtime/src/index.ts]
related: ["[[packages/work/README]]", "[[packages/git/README]]", "[[packages/runtime/docs/what-a-capture-takes]]", "[[packages/runtime/docs/files-that-stay]]"]
---
# Run an Attempt

Part of [runtime](../README.md). Code: `runAttempt` in `src/index.ts`.

## The root

A row makes its `root` with mode 0700. One that belongs to another user, or that its group or others may write, fails the Attempt; the reason says what to run. An Attempt whose directory `<root>/<attempt>` is there already fails and removes nothing.

## The result

Decided in this order: **cancelled**, **failed by the time limit**, **failed by the turn**, **succeeded**. One exception: a text step whose CLI had printed its whole answer when the time ended `succeeded`.

| The turn of a change step | Result | The files |
| --- | --- | --- |
| Ended with `done`, every criterion `met` or `check` | `succeeded` | Captured |
| Ended with `blocked`, or a criterion `unmet` or `blocked` | `failed` | Captured |
| Was cut off: the Worker is [unavailable](failures.md) | `failed`, `unavailable` | Captured |
| Reached the time limit | `failed`, `timedOut` | Captured. `work` [goes on from them once](../../work/docs/run-an-attempt.md#the-time-limit) |
| Gave an invalid result, or the CLI failed otherwise | `failed` | **Not kept** |
| Was cancelled, by a stop of the Host or of its Work | `cancelled` | Captured when 3 seconds are enough. Else the reason ends with `nothing was kept: <why>` |

- A capture that [is not whole](what-a-capture-takes.md) fails the Attempt, also after `done`. The rest is the change.
- When the capture after a turn fails there is no change, and [the files stay](files-that-stay.md).
- The Host never checks the truth of evidence.

## The limits

The turn has the `timeoutMinutes` of the row, the capture after it 10 minutes, and the capture after a cancel 3 of the 10 seconds that the Host has for its whole stop.

When the Host's own stop limit comes first the files stay, and the next Host [settles the Attempt](after-a-restart.md). The removal of the files has no limit: a disk that hangs holds the Slot.

A git filter can leave a process in the background. Where it cannot be ended, the reason says that `a process of the Attempt may still run`, and an Attempt that would have succeeded with a change is `failed`, its change still given.

## After an Attempt that was cut off

The next one starts from a checkout of that commit, else from the base. Its capture is still one commit on the base.

## A text step

It gets an empty directory or, with a `base`, a worktree of that commit. What is written there is thrown away. `blocked` fails the step.
