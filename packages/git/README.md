# Git

Status: Planned.

## Responsibilities

- Resolve exact refs and read repository snapshots without altering them. Distinguish absence from a failed read.
- Allocate distinct worktrees at pinned commits and capture the exact resulting tree and parents.
- Clean up only the worktree allocated to the Attempt; a failed cleanup must not change a different worktree.

## Boundary

Repository operations do not decide what passes or grant merge or publication authority. A Git worktree is not a security sandbox.

## First acceptance check

Create two worktrees from one commit in a disposable repository. Capture and remove one; verify the expected tree, the untouched second worktree and the unchanged integration ref.

[Component boundaries](../../docs/architecture/component-boundaries.md)
