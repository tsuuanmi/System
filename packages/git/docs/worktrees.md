---
summary: Which files a worktree of a sparse repository gets, and what its capture takes
covers: [packages/git/src/index.ts]
---
# Worktrees of a sparse checkout

A repository can show only some of its files (`git sparse-checkout`), as a partial clone of a large one does.

## Add

`addWorktree` gives the worktree the sparse checkout of the repository, so it has the files that this leaves in and no other. With `whole`, as for a Check, it gets every file.

No call fetches an object that a partial clone lacks. **So a `whole` worktree of a clone that lacks a file fails**, and with it a Check there. This needs git 2.45 or later: an older one fetches the object.

**An Attempt on [another machine](../../runtime/docs/other-machines.md) gets every file of the base**: the sparse checkout is not sent.

## Capture

`captureTree` takes each file that is in the worktree, also one written where files are left out. Of a tracked file that is not there, the index and the patterns of the worktree say what it is:

| Index and patterns | In the commit |
| --- | --- |
| Both leave it out | It stays as the index holds it |
| Neither leaves it out, or the sparse checkout has ended | It is deleted |
| They disagree, or the patterns are gone while the sparse checkout is on | None: the capture fails and names the file |

The last is so after the index was removed, or after `git update-index --skip-worktree` by hand. While a file is left out, a capture needs git 2.41 or later.
