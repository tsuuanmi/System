---
summary: One safe git call, exact commits kept, worktrees made and removed, and a worktree captured as one commit
related: ["[[packages/runtime/README]]", "[[packages/verification/README]]", "[[packages/work/README]]"]
---
# git

A library for exact Git identity, built on the `git` executable. It loads no plugin and needs no credentials. A worktree is not a Sandbox. No function here pushes, merges or publishes; a caller can do so with `git()`.

## How it works

1. `snapshot` turns a ref into its exact commit and tree.
2. `pin` keeps a commit under `refs/system/artifacts/`, so that garbage collection cannot drop what a record names.
3. `addWorktree` makes a detached, locked [worktree](docs/worktrees.md) at a commit, where a Worker or a Check runs.
4. `captureTree` [makes one commit](docs/worktrees.md#capture) of what is in the worktree.
5. `createBranch` gives a commit a branch.
6. `removeWorktree` takes the worktree and its registration away.

Each runs git through `git()`, which [sets what git may do](docs/call-git.md). The worktree operations and `pin` take an `env` for every git process; Attempts and Checks keep their mark in it.

## Contract

- A call runs no hook and signs nothing, but for [what still runs](docs/call-git.md#hooks-and-signing), and git shows no prompt.
- Nothing of the caller's git environment reaches git: only `PATH` and `HOME`, what this package sets, and an explicit `env`.
- A commit is read as it is: `refs/replace` is not followed.
- The objects and refs that a call writes are flushed to the disk, except with `flush: false` and in [the cases not covered](docs/call-git.md#what-is-not-covered).
- A capture leaves the worktree's own index as it is, and runs nothing that a Worker configured in the worktree's own git directory.
- A branch is never moved. `createBranch` fails when the branch is at another commit.
- The functions that read the registrations of worktrees [take turns](docs/worktrees.md#take-a-turn) in a repository.

## Find what you need

| You want to | Read |
| --- | --- |
| Know what a call sets, which hooks can still run, or what a power cut can lose | [Call git](docs/call-git.md) |
| Add, find, capture or remove a worktree, or see what a failure leaves | [Worktrees](docs/worktrees.md) |

## Code

| Path | Holds | Held by |
| --- | --- | --- |
| `src/index.ts` | Every function; each says what it does | `tests/git.test.ts` |

Test it: `node --test packages/git/tests/git.test.ts`. It runs real git on repositories in a temporary directory, and needs git 2.41 or later for `git sparse-checkout check-rules`.

## Connected

Called by [runtime](../runtime/README.md) and [verification](../verification/README.md) for the directories they run in, and by [work](../work/README.md), [host](../host/README.md), [gate](../gate/README.md) and [evolution](../evolution/README.md). Why commits are pinned: [ADR-0002](../../docs/decisions/ADR-0002-pin-work-and-evidence.md).
