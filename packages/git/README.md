---
summary: One safe git call, exact commits kept, worktrees made and removed, and a worktree or the files of a folder captured as one commit
---
# git

A worktree is not a Sandbox. No function here pushes, merges or publishes; a caller can do so with `git()`.

## How it works

`snapshot` turns a ref into its commit and tree. `pin` keeps a commit under `refs/system/artifacts/`, safe from garbage collection. `captureTree` makes one commit of what is in a worktree, and `createBranch` gives it a branch. `snapshotFolder` makes one commit of the files of a plain folder, in a new repository. `commitFile` commits one file of a repository that people use too, and leaves what is staged or changed beside it. Each runs git through `git()`, which [sets what git may do](docs/call-git.md).

## Contract

- A call runs no hook and signs nothing, but for [what still runs](docs/call-git.md#hooks-and-signing), and git shows no prompt.
- Nothing of the caller's git environment reaches git: only `PATH` and `HOME`, what this package sets, and an explicit `env`.
- A commit is read as it is: `refs/replace` is not followed.
- The objects and refs that a call writes are flushed to the disk, except with `flush: false` and in [the cases not covered](docs/call-git.md#what-is-not-covered).
- A capture leaves the worktree's index as it is, and runs nothing that a Worker configured in the worktree's git directory.
- A snapshot of a folder writes and locks nothing in the folder, is whole or throws, and is alone in its repository.
- Only `commitFile` moves a branch: the one that is checked out, by its commit. It commits nothing while a merge, revert, cherry-pick or rebase is under way, the file is in conflict or HEAD is detached. `createBranch` fails when the branch is at another commit.

## Find what you need

| You want to | Read |
| --- | --- |
| Know which hooks can still run, or what a power cut can lose | [Call git](docs/call-git.md) |
