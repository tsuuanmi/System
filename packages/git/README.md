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
| `pin(repository, commit, env?, signal?)` | Keeps the commit reachable under `refs/system/artifacts/`, so garbage collection cannot drop the subject of a record. While another process holds the lock of that ref, as one that keeps the same commit does, it waits up to 10 seconds, then fails; an aborted `signal` ends the wait. |
| `addWorktree(repository, path, commit, env?, { signal, timeoutMs, whole }?)` | A detached, locked worktree at a commit: registered [in turn](#calls-that-read-every-registration), then its files checked out. Git gives it the patterns of the repository's sparse checkout; with `whole` it gets none, so every file of the commit is there and stays when git runs in it later. A checkout that fails, is aborted or takes longer than `timeoutMs` leaves nothing, and neither does a registration that takes longer, [but for two cases](#calls-that-read-every-registration). |
| `removeWorktree(repository, path, env?, timeoutMs?)` | Removes a worktree with its registration, also one whose checkout was cut short. Git is ended after `timeoutMs`. What git cannot remove is not reported. |
| `hasWorktree(repository, path, env?, signal?)` | Whether the path is registered as a linked worktree of the repository, its directory present or not. |
| `inTurn(repository, env, run)` | Does `run` one at a time with the other calls of this process in the same repository, as [below](#calls-that-read-every-registration). |
| `captureTree(repository, worktree, base, message, env?, signal?, flush?)` | Everything in the worktree except ignored files, as one commit on `base`. Commits made inside the worktree are flattened into it, and an unchanged worktree is `base` itself. The worktree's own index is not changed. What git cannot read and a nested repository are left out, and the result then has `leftOut`, the first three of their paths and how many more, which the message of the commit repeats as `Left-Out`; without it the capture is whole. A file that the worktree's own sparse checkout leaves out is not a deletion; where that cannot be told, the capture fails. What a nested repository or the worktree's own git directory configures is not read, or runs nothing ([what a capture takes](../runtime/README.md#what-a-capture-takes)). An aborted `signal` fails the capture. `flush` is that of `git()`, for each call that writes. |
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
`hook.<event>.enabled` still runs them**, as git 2.54.0 was seen to do on macOS: there each could be turned off only by its own name. Hooks of git's Perforce and
mail commands, which System does not run, are not turned off. A push to a repository on this machine runs the hooks that the receiving
repository has, as one on a server does.

`commit.gpgSign`, `tag.gpgSign` and `push.gpgSign` are `false`. So is `core.safecrlf`, by which a repository has git refuse a file whose line
ends would not come back as they are: a capture takes such a file with the line ends that git gives it. Filter drivers and credential helpers of the
configuration do run ([what the Host starts](../runtime/README.md#the-process-namespace)).

## What is flushed to the disk

A record of System can name a commit, so the commit has to be on the disk before the record is. Git flushes what it writes
itself, by two settings (`FLUSHED`) that are in no configuration file and win over every one:

| Setting | What it does |
| --- | --- |
| `core.fsync=committed` | Flushes the objects (commits, trees and files, loose or in a pack) and the refs that git writes: the commit of a capture, the refs under `refs/system/` and a branch. By itself git flushes no loose object and no ref. An index is not flushed: it records nothing. |
| `core.fsyncMethod=batch` | Writes the loose files of one `git add` out and flushes the disk once for all of them. One flush for each file would make a large `git add` many times slower. |

`git()` sets them on the command line of each call. A Worker's own git gets them
[through its environment](../runtime/README.md#confinement), because git does not write again, and so does not
flush, an object that the repository has: what the Worker's `git add` or `git commit` stored is flushed then or not at all.
The variables hold for every repository that a Worker's commands touch, the temporary ones of its tests included, and make
small commits take about twice as long: 100 pairs of `git add` and `git commit` took 5.0 s with them and 2.6 s without (one machine, 2026-12-25).

**A stopped Attempt is captured with `flush: false`**, at a cancel and when a later Host settles it. It has
[3 seconds](../runtime/README.md#the-attempt) at a cancel, or 12 on [another machine](../runtime/README.md#where-an-attempt-runs), a flush of some thousand files can take longer, and a capture
that is lost is worse than a power cut soon after it. Neither its loose objects nor its ref
are then flushed, unless the user's configuration asks for it.

What is not covered:

- What a Worker stores with a git that lacks the variables, because it or its CLI dropped or replaced them, and objects it
  writes without git. The sandbox of Claude Code
  [was seen to keep them](../runtime/README.md#seen-with-the-real-cli).
- Objects that were there before, such as a base that the user's own git stored.
- The content that a Git LFS filter stores itself, outside the objects of git.
- Objects that the repository takes from another one (`objects/info/alternates`).
- A git older than `core.fsync` (2.36), which ignores both settings.
- The name of the last ref, until a later flush: git flushes what is in a file, not the directory that names it. For the
  files before it that relies on the file system keeping a new name once a later flush has returned, as ext4 does with its
  journal in order.

**What was tried** (2026-12-27): a virtual machine was cut off at random 40 times while a Host committed. None of 261 commits
was lost, and `git fsck` was clean each time; with git without the flushes every commit was lost, so the trial can see a loss.
The machine was emulated (QEMU) and its disk was a file. A real disk whose cache loses what it said it kept was not tried.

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

When the `git worktree prune` of another git, which a fetch or a commit can start, takes the half-made registration of an `addWorktree`
before git has locked it, git ends with `could not open '.../locked' for writing: No such file or directory`, and `addWorktree` registers the
worktree once more. A second such failure, and any other, is the caller's.

Three things can still meet a call: a git that this process did not start, such as the operator's; a call that is
still running after those 10 seconds, and then also the calls that waited behind it, which stop
waiting together; and one for which git did not say within 2 seconds where the repository is:
it then has a turn only with calls that name the same path and also got no answer (in a bare repository named by its
real path, also with those that got one).

## Tests

`tests/git.test.ts` runs real git on repositories it creates in a temporary
directory. It needs git 2.41 or later, for `git sparse-checkout check-rules`. Run it alone with `node --test packages/git/tests/git.test.ts`.
