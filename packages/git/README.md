# git

A library for exact Git identity: one safe `git` call, a ref pinned to its commit
and tree, a detached worktree added and removed, a worktree captured as one commit,
and a branch created once. Built on the `git` executable; it loads no plugin and needs no credentials. A worktree
is not a Sandbox, and nothing here pushes, merges or publishes.

## What is here

| Function | What it does |
| --- | --- |
| `git(dir, args, env?, options?)` | Runs git in `dir` with no hooks, no signing ([how](#hooks-and-signing)) and no prompt, in an environment built from `PATH` and `HOME` alone, as the author `System`. The objects and refs it writes are [flushed to the disk](#what-is-flushed-to-the-disk), but not with `flush: false`. It reads a commit as it is: `refs/replace` is not followed. A failure is a `GitError` with the exit status and output. |
| `snapshot(path, ref)` | The exact commit and tree `ref` names in the repository holding `path`. |
| `pin(repository, commit, env?)` | Keeps the commit reachable under `refs/system/artifacts/`, so garbage collection cannot drop the subject of a record. |
| `addWorktree(repository, path, commit, env?, { signal, timeoutMs, whole }?)` | A detached, locked worktree at a commit: registered [in turn](#calls-that-read-every-registration), then its files checked out. Git gives it the patterns of the repository's sparse checkout; with `whole` it gets none, so every file of the commit is there and stays when git runs in it later. A checkout that fails, is aborted or takes longer than `timeoutMs` leaves nothing, and neither does a registration that takes longer, [but for two cases](#calls-that-read-every-registration). |
| `removeWorktree(repository, path, env?, timeoutMs?)` | Removes a worktree with its registration, also one whose checkout was cut short. Git is ended after `timeoutMs`. What git cannot remove is not reported. |
| `hasWorktree(repository, path, env?, signal?)` | Whether the path is registered as a linked worktree of the repository, its directory present or not. |
| `inTurn(repository, env, run)` | Does `run` one at a time with the other calls of this process in the same repository, as [below](#calls-that-read-every-registration). |
| `captureTree(repository, worktree, base, message, env?, signal?, flush?)` | Everything in the worktree except ignored files, as one commit on `base`. Commits made inside the worktree are flattened into it, and an unchanged worktree is `base` itself. The worktree's own index is not changed. What git cannot read and a nested repository are left out, and the result then has `leftOut`, the first three of their paths and how many more, which the message of the commit repeats as `Left-Out`; without it the capture is whole. A file that the worktree's own sparse checkout leaves out is not a deletion; where that cannot be told, the capture fails. What a nested repository or the worktree's own git directory configures is not read, or runs nothing ([what a capture takes](../runtime/README.md#what-a-capture-takes)). An aborted `signal` fails the capture. What the commit adds to `base` is [flushed to the disk](#what-is-flushed-to-the-disk) before it returns, unless `flush` is false or that step fails or passes its limit. |
| `leftOutOf(repository, commit)` | The `leftOut` of the capture that made the commit, read from its message. |
| `worktreeGitDirectory(common, worktree)` | The git directory that `git worktree add` made for the worktree in the repository's common one, found without running git. A `.git` that names anything else throws. |
| `createBranch(repository, name, commit)` | Creates the branch at the commit. An existing branch is never moved. |

The worktree operations and `pin` accept an optional `env`, passed to every
git process. Runtime and Check execution use it to preserve the Attempt mark
during preparation, capture and cleanup.

## Hooks and signing

Every call sets `core.hooksPath` to `/dev/null`, which stops the hooks in the hooks directory, and `hook.<event>.enabled` to
`false` for each event that git has a hook for. That stops a hook that a configuration names (`hook.<name>.event`
with `hook.<name>.command`), whatever its name; seen with git 2.55. **A git that runs such hooks and does not know
`hook.<event>.enabled` still runs them**: there each could be turned off only by its own name. Hooks of git's Perforce and
mail commands, which System does not run, are not turned off. A push to a repository on this machine runs the hooks that the receiving
repository has, as one on a server does.

`commit.gpgSign`, `tag.gpgSign` and `push.gpgSign` are `false`. Filter drivers and credential helpers of the
configuration do run ([what the Host starts](../runtime/README.md#the-process-namespace)).

## What is flushed to the disk

A record of System can name a commit, so what the commit adds has to be on the disk before the record is. A call of
`git()` sets, unless it has `flush: false`, on its command line and in no configuration file:

| Setting | What it does |
| --- | --- |
| `core.fsync=committed` | Flushes the objects (commits, trees and files, loose or in a pack) and the refs that git writes, on top of what git flushes without it: the commit of a capture, the refs under `refs/system/` and a branch. An index is not flushed: it records nothing. |
| `core.fsyncMethod=batch` | Writes the loose files of one `git add` out and flushes the disk once for all of them, not once for each. |

Git does not write again, and so does not flush, an object that the repository has: a Worker's own `git add` or
`git commit` leaves such objects. `captureTree` therefore flushes, itself, every object that its commit has and `base`
has not, whoever wrote it. The Worker's own commits are flattened into that commit, so no record names them and they are
not flushed. When one of the objects is in a pack it flushes every pack. A file that cannot be flushed keeps no other from
it; when git cannot list the objects, the step flushes none.

The step fails no capture. The listing and the flush have 10 seconds together (`FLUSH_MS`): at their end the capture returns
the commit it made, and what was not flushed by then may not be on the disk. A stop, or a time limit of the capture, that
comes during the step fails the capture, as at any other time.

It flushes 2 files at a time (`FLUSHES`). Each flush holds one of the file threads of the Host's Node, 4 by default, and
the capture of a stopped Attempt beside it has 3 seconds and needs them too: with all 4 held by a large flush it loses its
change. The number is that of one capture: two large ones that flush at once hold all 4. A flush that the disk never ends
cannot be ended: the capture goes on, and still holds those 2 threads.

**A stopped Attempt is captured with `flush: false`**, so with neither the settings nor this step, at a cancel and when a
later Host settles it: it has [3 seconds](../runtime/README.md#the-attempt) at a cancel, a flush of some thousand files
takes longer, and a capture that is lost is worse than a power cut in the half minute after it. A machine that is shut
down in order writes its disk anyway.

What this does not cover:

- Objects that were there before and that the commit does not add to `base`, such as a base that the user's own git stored.
- Objects that the repository takes from another one (`objects/info/alternates`).
- The content that a Git LFS filter stores itself, outside the objects of git.
- A git older than `core.fsync` ignores both settings: there only the objects that a capture flushes itself are sure to
  be on the disk.
- The name of the last ref, until a later flush.
- git flushes what is in a file, not the directory that names it. That relies on the file system keeping the new name
  once a later flush has returned, as ext4 does with its journal in order. A real power cut was not tried.
- A push to a repository on this machine: the git that receives it does not get these settings.

## Calls that read every registration

`git worktree remove`, `list` and `add` read the registration of every worktree of the
repository. When another one goes between git's look at its `commondir` and the read of
it, git ends with `failed to read .../commondir: No such file or directory` and has done
nothing: a removal then leaves its own registration, and an add makes no worktree. So `addWorktree`,
`removeWorktree` and `hasWorktree` go through `inTurn`, as do the removal of
[scratch directories](../verification/README.md) and that of [an Attempt](../runtime/README.md#when-a-directory-cannot-be-removed), which delete the files before their turn: one at a time for each repository, whichever
of its checkouts is named. A call waits at most 10 seconds for those before it, then runs
beside them, so one that hangs does not hold the others.

A checkout can take minutes, so only the registration of `addWorktree` is in its turn and the
files come after it. A process killed between the two leaves a registered, locked worktree that has
no files: `removeWorktree` and the removal of scratch directories take it out like one that was cut
short in the middle of its files.

What `addWorktree` made and did not finish it removes itself, and gives git `timeoutMs` for that, at most 30 seconds. Two
things can stay for the caller to settle: what a removal that hangs has not removed, and what a registration killed before it wrote the
`.git` of the worktree has made, an empty directory or an entry in `worktrees` of the git directory.

Three things can still meet a call: a git that this process did not start, such as the operator's; a call that is
still running after those 10 seconds, and then also the calls that waited behind it, which stop
waiting together; and one for which git did not say within 2 seconds where the repository is:
it then has a turn only with calls that name the same path and also got no answer (in a bare repository named by its
real path, also with those that got one).

## Tests

`tests/git.test.ts` runs real git on repositories it creates in a temporary
directory. It needs git 2.41 or later, for `git sparse-checkout check-rules`. Run it alone with `node --test packages/git/tests/git.test.ts`.
