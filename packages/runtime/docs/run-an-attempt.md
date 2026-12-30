---
summary: Which directory an Attempt may use, and when its files are kept
covers: [packages/runtime/src/index.ts]
related: ["[[packages/work/README]]", "[[packages/runtime/docs/files-that-stay]]"]
---
# Run an Attempt

Part of [runtime](../README.md). Code: `runAttempt` in `src/index.ts`.

## The root

A row makes its `root` with mode 0700. One that belongs to another user, or that its group or others may write, fails the Attempt; the reason says what to run. An Attempt whose directory `<root>/<attempt>` is there already fails and removes nothing.

## What is kept

The files of a change step are captured as one commit after `done` or `blocked`, when the Worker was unavailable, at the time limit, and after a cancel when 3 seconds are enough. **After an invalid result, or another failure of the CLI, nothing is kept.**
