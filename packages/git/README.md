# git

A library for exact Git identity: one safe `git` call, a ref pinned to its commit
and tree, a detached worktree added and removed, a worktree captured as one commit,
and a branch created once. Built on the `git` executable; it loads no plugin and needs no credentials. A worktree
is not a Sandbox, and nothing here pushes, merges or publishes.

## What is here

| Function | What it does |
| --- | --- |
| `git(dir, args, env?, options?)` | Runs git in `dir` with no hooks, no signing and no prompt, in an environment built from `PATH` and `HOME` alone, as the author `System`. A failure is a `GitError` with the exit status and output. |
| `snapshot(path, ref)` | The exact commit and tree `ref` names in the repository holding `path`. |
| `pin(repository, commit, env?)` | Keeps the commit reachable under `refs/system/artifacts/`, so garbage collection cannot drop the subject of a record. |
| `addWorktree`, `removeWorktree` | A detached, locked worktree at a commit, and its removal with its registration. |
| `hasWorktree(repository, path, env?, signal?)` | Whether the path is registered as a linked worktree of the repository, its directory present or not. |
| `inTurn(repository, env, run)` | Does `run` one at a time with the other calls of this process in the same repository, as [below](#calls-that-read-every-registration). |
| `captureTree(repository, worktree, base, message, env?, signal?)` | Everything in the worktree except ignored files, as one commit on `base`. Commits made inside the worktree are flattened into it, and an unchanged worktree is `base` itself. The worktree's own index is not changed. A file that the worktree's own sparse checkout leaves out is not a deletion; where that cannot be told, the capture fails. What a nested repository or the worktree's own git directory configures is not read, or runs nothing ([what a capture takes](../runtime/README.md#what-a-capture-takes)). An aborted `signal` fails the capture. |
| `worktreeGitDirectory(common, worktree)` | The git directory that `git worktree add` made for the worktree in the repository's common one, found without running git. A `.git` that names anything else throws. |
| `createBranch(repository, name, commit)` | Creates the branch at the commit. An existing branch is never moved. |

The worktree operations and `pin` accept an optional `env`, passed to every
git process. Runtime and Check execution use it to preserve the Attempt mark
during preparation, capture and cleanup.

## Calls that read every registration

`git worktree remove`, `list` and `add` read the registration of every worktree of the
repository. When another one goes between git's look at its `commondir` and the read of
it, git ends with `failed to read .../commondir: No such file or directory` and has done
nothing: a removal then leaves its own registration. So `removeWorktree` and
`hasWorktree` go through `inTurn`, as does the removal of
[scratch directories](../verification/README.md): one at a time for each repository, whichever
of its checkouts is named. A call waits at most 10 seconds for those before it, then runs
beside them, so one that hangs does not hold the others.

Four things can still meet a call: `addWorktree`, which takes no turn because its checkout
can take minutes; a git that this process did not start, such as the operator's; a call that is
still running after those 10 seconds, and then also the calls that waited behind it, which stop
waiting together; and one for which git did not say within 2 seconds where the repository is:
it then has a turn only with calls that name the same path.

## Tests

`tests/git.test.ts` runs real git on repositories it creates in a temporary
directory. It needs git 2.41 or later, for `git sparse-checkout check-rules`. Run it alone with `node --test packages/git/tests/git.test.ts`.
