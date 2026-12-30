---
summary: What a person removes after a killed Host, or when an Attempt gets the ID of an earlier one
related: ["[[packages/work/README]]", "[[packages/runtime/docs/files-that-stay]]", "[[packages/runtime/docs/other-machines]]", "[[packages/git/README]]"]
---
# After a restart

Part of [runtime](../README.md). Code: `settleIn` in `src/index.ts`.

**Nothing looks under an earlier `root`.** When the `root` of a row was changed while the Host was down, the reason reads `nothing was kept: its directory was gone`: remove what is left there yourself.

## An ID that comes again

After a restore, or when the store no longer holds a Work, an Attempt can get the ID of an earlier one.

- The change kept under its ID moves to `refs/system/earlier/<attempt>`, which keeps the last change moved there. Nothing removes these refs.
- Where the earlier directory is still in `root`, the new Attempt fails before a Worker starts: `could not prepare the worktree: EEXIST: ...`. The directory can hold the only copy of the earlier work. Take out what you need, then [remove it](files-that-stay.md#a-change-that-could-not-be-captured).
