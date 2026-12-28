---
summary: What the next Host keeps and removes of an Attempt that a killed Host left, and why nothing was kept
related: ["[[packages/work/README]]", "[[packages/runtime/docs/files-that-stay]]", "[[packages/runtime/docs/machine-calls]]", "[[packages/git/README]]"]
---
# After a restart

Part of [runtime](../README.md). Code: `settleIn` in `src/index.ts`. First [work](../../work/docs/how-a-work-moves.md#what-runs-at-once) ends the processes of the Attempt. While one may remain nothing else happens, and the Attempt holds its Slot. An Attempt on another machine [is settled there](machine-calls.md#what-the-host-does).

Then, in the directory `<root>/<attempt>` alone:

1. **Keep.** The worktree of a change step is captured as one commit on the base, under `refs/system/attempts/<attempt>`. What a finished or cancelled Attempt captured is under that ref too, before its removal starts. So a Host killed between the capture and the record loses nothing.
2. **Remove.** The temporary directory of a Claude Code Attempt, the directory with the worktree, then its registration. This happens also when nothing could be kept, but for [files that stay after a cancel](files-that-stay.md#after-a-cancel-during-the-capture). A link goes as a link, never what it leads to.

Each has 30 seconds, because the Attempt holds its Slot; more is a hang. After the capture the processes are ended again: where one cannot be, the files stay and the Host asks again.

- A whole worktree is captured even when the ref names a change already, and the new capture replaces it. The kept change is the answer when the worktree is gone or not whole.
- A change that is [not whole](what-a-capture-takes.md) comes with a reason that names what was left out, as does the message of its commit (`Left-Out`). When only left-out paths were there, there is no commit.
- A text step keeps nothing. An unchanged worktree gives no change.

## Why `nothing was kept: <why>`

- The capture failed, or took longer than its limit.
- The directory was gone. So it reads also when the `root` of the row was changed while the Host was down: **nothing looks under the earlier `root`, so remove what is left there yourself.**
- The worktree was not marked whole: its checkout or its removal was under way, and missing files would read as deleted ones. The mark is the file `turn` in the Attempt's directory.
- `work` is not a worktree of the Work's repository. It is left alone.

Files that could not be removed are named on the stderr of the Host, and nothing looks for them again: [Files that stay](files-that-stay.md#a-directory-that-could-not-be-removed).

## An ID that comes again

After a restore, or when the store no longer holds a Work, an Attempt can get the ID of an earlier one.

- When it starts, the change kept under its ID moves to `refs/system/earlier/<attempt>`. That ref keeps the last change moved there. Nothing removes the refs under `refs/system/earlier`.
- Where the earlier directory is still in `root`, the new Attempt fails before a Worker starts: `could not prepare the worktree: EEXIST: file already exists, mkdir '<directory>'` (`the working directory` for a text step without a repository). The directory, its registration and the ref stay. Take out what you need and [remove it](files-that-stay.md#a-change-that-could-not-be-captured).
