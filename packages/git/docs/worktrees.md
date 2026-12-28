---
summary: How a worktree is added, captured and removed, why these calls take turns, and what a failure leaves behind
covers: [packages/git/src/index.ts]
related: ["[[packages/git/docs/call-git]]", "[[packages/runtime/README]]", "[[packages/verification/docs/after-a-restart]]"]
---
# Worktrees

Part of [git](../README.md). Code: `src/index.ts`.

## Add and remove

`addWorktree` registers a detached, locked worktree [in turn](#take-a-turn), then checks its files out, which can take minutes. A locked worktree survives a `git worktree prune`. It gets the patterns of the repository's sparse checkout; with `whole` it gets none, so every file of the commit is there, and stays when git runs in it later.

`removeWorktree` removes a worktree with its registration, also one whose checkout was cut short. Git is ended after its `timeoutMs`. What git cannot remove is not reported. `hasWorktree` says whether a path is registered, its directory present or not.

What a failure leaves:

| It fails | It leaves |
| --- | --- |
| The checkout fails, is aborted or passes `timeoutMs`, or the registration passes it | Nothing: `addWorktree` removes what it made, and gives git `timeoutMs` for that, at most 30 seconds. Two things can stay for the caller to settle: what a removal that hangs has not removed, and what a registration killed before it wrote the worktree's `.git` has made, an empty directory or an entry in `worktrees` of the git directory |
| The process is killed between registration and files | A registered, locked worktree without files. `removeWorktree` and the removal of scratch directories take it out |
| A `git worktree prune` of another git takes the registration before git has locked it, as a fetch or a commit can start one | `addWorktree` registers it once more. A second such failure, and any other, is the caller's |

`pin` waits about 3 seconds while another process holds the lock of its ref, then fails. An aborted `signal` ends the wait.

## Take a turn

`git worktree add`, `list` and `remove` read the registration of every worktree of the repository. When another one goes meanwhile, git ends with `failed to read .../commondir: No such file or directory` and has done nothing: a removal leaves its registration, and an add makes no worktree.

So the three functions above go through `inTurn`: one at a time for each repository, whichever of its checkouts is named. The removal of [scratch directories](../../verification/docs/after-a-restart.md) and of [an Attempt](../../runtime/docs/files-that-stay.md#a-directory-that-could-not-be-removed) does too, and deletes the files before its turn. A call waits at most 10 seconds for those before it, then runs beside them, so one that hangs does not hold the others. Do not call `inTurn` inside a turn of the same repository: it would wait for itself.

Three things can still meet a call:

- a git that this process did not start, such as the operator's;
- a call that still runs after those 10 seconds, and then also the calls that waited behind it, which stop waiting together;
- a call for which git did not say within 2 seconds where the repository is: it takes turns only by the path it was given.

## Capture

`captureTree` makes one commit on the base of everything in the worktree except ignored files that its index does not hold. Commits made inside are flattened into it, and an unchanged worktree is the base itself. An aborted `signal` fails it.

- **What git cannot read, and a nested repository, are left out.** The result then has `leftOut`: the first three paths and how many more. The message of the commit repeats it as `Left-Out`, which `leftOutOf` reads. Without it the capture is whole.
- **A file that the worktree's own sparse checkout leaves out is not a deletion.** Where that cannot be told, the capture fails.
- **What a Worker left is data.** The configuration of a nested repository or of the worktree's own git directory is not read, or runs nothing: [what a capture takes](../../runtime/docs/what-a-capture-takes.md).

`worktreeGitDirectory` finds the git directory that git made for a worktree without running git, because the `.git` in a worktree is a Worker's to write. One that names anything else is an error.
