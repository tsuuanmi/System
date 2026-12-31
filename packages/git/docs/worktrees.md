---
summary: Which files a worktree of a sparse repository gets, and what its capture takes
covers: [packages/git/src/index.ts]
---
# Worktrees of a sparse checkout

A repository can show only some of its files (`git sparse-checkout`), as a partial clone of a large one does.

## Add

`addWorktree` gives the worktree the sparse checkout of the repository, so it has the files that this leaves in and no other. With `whole` it gets every file.

No call fetches an object that a partial clone lacks. That holds for the Worker's git too, whose environment has `GIT_NO_LAZY_FETCH`: `git show` of a file whose content the clone lacks fails. It is a precaution, as a Worker can unset the variable, and needs git 2.45 or later: an older one fetches the object.

**So a `whole` worktree of a clone that lacks a file fails.** A Check there [runs without the files that are left out and lacking, and says so](../../verification/README.md#contract).

**An Attempt on [another machine](../../runtime/docs/other-machines.md) gets every file of the base**: the sparse checkout is not sent. A commit of a clone that lacks one of its files cannot be sent there, so its Attempts and Checks run on the Host's machine.

## Capture

`captureTree` takes each file that is in the worktree, also a new one beside files that are left out. Of a tracked file that is not there, the index and the patterns of the worktree say what it is:

| Index and patterns | In the commit |
| --- | --- |
| Both leave it out | It stays |
| Neither leaves it out, or the sparse checkout has ended | It is deleted |
| They disagree, or the patterns are gone while the sparse checkout is on | None: the capture fails and names the file |

The last is so after the index was removed, or after `git update-index --skip-worktree` by hand.

**A path that is left out and was in the base is in the commit as it was, or the capture fails and names it.** So it fails when a Worker puts a file, a link or a directory in its place or in that of a directory above it, and when it changes the file and then leaves it out, committed or not. To change such a file, the Worker first adds it to the sparse checkout of the worktree (`git sparse-checkout add`) and keeps it there.

While a file is left out, a capture needs git 2.41 or later.
