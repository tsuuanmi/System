---
summary: What the next Host keeps and removes of an Attempt that a killed Host left, and why nothing was kept
related: ["[[packages/work/README]]", "[[packages/runtime/docs/files-that-stay]]", "[[packages/runtime/docs/other-machines]]", "[[packages/git/README]]"]
---
# After a restart

Part of [runtime](../README.md). Code: `settleIn` in `src/index.ts`. First [work](../../work/docs/how-a-work-moves.md#what-runs-at-once) ends the processes of the Attempt. While one may remain nothing else happens, and the Attempt holds its Slot. An Attempt on another machine [is settled there](other-machines.md#where-an-attempt-runs).

Then, in the directory `<root>/<attempt>` alone:

1. **Keep.** The worktree of a change step is captured as one commit on the base, under `refs/system/attempts/<attempt>`. A finished or cancelled Attempt has its change there before its removal starts, so a Host killed in between loses nothing.
2. **Remove.** The directories of the Attempt, then its registration, also when nothing could be kept, but for [files that stay after a cancel](files-that-stay.md#a-change-that-could-not-be-captured). A link goes as a link, never what it leads to.

Each has 30 seconds. A text step keeps nothing.

## Why `nothing was kept: <why>`

- The capture failed, or took longer than its limit.
- The directory was gone. So it reads also when the `root` of the row was changed while the Host was down: **nothing looks under the earlier `root`, so remove what is left there yourself.**
- The checkout or the removal of the worktree was under way, and missing files would read as deleted ones.
- `work` is not a worktree of the Work's repository. It is left alone.

## An ID that comes again

After a restore, or when the store no longer holds a Work, an Attempt can get the ID of an earlier one.

- The change kept under its ID moves to `refs/system/earlier/<attempt>`, which keeps the last change moved there. Nothing removes these refs.
- Where the earlier directory is still in `root`, the new Attempt fails before a Worker starts: `could not prepare the worktree: EEXIST: ...`. The directory can hold the only copy of the earlier work. Take out what you need, then [remove it](files-that-stay.md#a-change-that-could-not-be-captured).
