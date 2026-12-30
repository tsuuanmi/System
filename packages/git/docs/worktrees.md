---
summary: How a worktree is added, captured and removed, and what a failure leaves
covers: [packages/git/src/index.ts]
related: ["[[packages/git/docs/call-git]]", "[[packages/runtime/README]]"]
---
# Worktrees

Part of [git](../README.md).

## Add and remove

`addWorktree` registers a detached, locked worktree [in turn](#take-a-turn), then checks its files out, which can take minutes. A repository whose own checkout is sparse, so that it shows only some of its files, is refused; with `whole` the worktree gets every file.

`removeWorktree` removes a worktree with its registration. **What git cannot remove is not reported**: `hasWorktree` says whether a path is still registered.

What a failure leaves:

- **A checkout that fails, is aborted or passes `timeoutMs`:** nothing, but for what a removal that hangs leaves.
- **A registration that passes `timeoutMs`:** what a removal that hangs leaves, an empty directory, or an entry in `worktrees` of the git directory, for the caller to settle.
- **A process killed between registration and files:** a registered, locked worktree without files. `removeWorktree` takes it out.

## Take a turn

`git worktree add`, `list` and `remove` read the registration of every worktree of the repository, and fail when another one goes meanwhile. So the three functions above go through `inTurn`: one at a time for each repository. The removal of [scratch directories](../../verification/docs/run-a-check.md#after-a-restart) and of [an Attempt](../../runtime/docs/files-that-stay.md#a-directory-that-could-not-be-removed) does too.

A call waits at most 10 seconds for those before it, then runs beside them. **Do not call `inTurn` inside a turn of the same repository**: it would wait for itself. A git that this process did not start, such as the operator's, takes no turn and can still meet a call.

## Capture

`captureTree` makes one commit on the base of everything in the worktree except ignored files that its index does not hold. Commits made inside are flattened into it, and an unchanged worktree is the base itself.

- **What git cannot read, and a nested repository, are left out.** The result then has `leftOut`: the first three paths and how many more. The message of the commit repeats it as `Left-Out`.
- **A worktree that hides a tracked file, as with `git sparse-checkout`, is not captured.** The file would count as deleted. While a sparse checkout is on there, any missing tracked file counts as hidden.
- **What a Worker left is data.** The configuration of a nested repository or of the worktree's own git directory is not read, or runs nothing: [what a capture takes](../../runtime/docs/what-a-capture-takes.md).

The `.git` in a worktree is a Worker's to write, so `worktreeGitDirectory` finds the git directory without running git and refuses one that git did not make.
