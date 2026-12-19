# git

A library for exact Git identity: one safe `git` call, a ref pinned to its commit
and tree, a detached worktree added and removed, a worktree captured as one commit,
and a branch created once. It loads no plugin and needs no credentials. A worktree
is not a Sandbox, and nothing here pushes, merges or publishes.

## What is here

| Function | What it does |
| --- | --- |
| `git(dir, args, env?, options?)` | Runs git in `dir` with no hooks, no signing and no prompt, in an environment built from `PATH` and `HOME` alone, as the author `System`. A failure is a `GitError` with the exit status and output. |
| `snapshot(path, ref)` | The exact commit and tree `ref` names in the repository holding `path`. |
| `pin(repository, commit)` | Keeps the commit reachable under `refs/system/artifacts/`, so garbage collection cannot drop the subject of a record. |
| `addWorktree`, `removeWorktree` | A detached, locked worktree at a commit, and its removal with its registration. |
| `captureTree(repository, worktree, base, message)` | Everything in the worktree except ignored files, as one commit on `base`. Commits made inside the worktree are flattened into it, and an unchanged worktree is `base` itself. The worktree's own index is not used. |
| `createBranch(repository, name, commit)` | Creates the branch at the commit. An existing branch is never moved. |

## Tests

`tests/git.test.ts` runs real git on repositories it creates in a temporary
directory. Run it alone with `node --test packages/git/tests/git.test.ts`.

## Ported from System v1

From `tsuuanmi/system-version-1` at `c6276472`: `packages/git/src/index.ts`, and
`snapshot` and `pin` from `packages/work/src/git.ts`. Left behind: the merge and
waiver handling of a capture, tree and ref listing, the blocking variants and every
remote operation. `createBranch` is new.
