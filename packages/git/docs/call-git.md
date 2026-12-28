---
summary: What each git call of System sets, which hooks can still run, and what is flushed to the disk before a record names it
covers: [packages/git/src/index.ts]
related: ["[[packages/git/docs/worktrees]]", "[[packages/runtime/README]]"]
---
# Call git

Part of [git](../README.md). Code: `git()` in `src/index.ts`. It runs git in one directory, in an environment made of `PATH`, `HOME` and settings of its own, as the author `System`. A failure is a `GitError` with the exit status and the output.

## Hooks and signing

| Setting of every call | It stops |
| --- | --- |
| `core.hooksPath=/dev/null` | The hooks in the hooks directory |
| `hook.<event>.enabled=false`, for each event git has a hook for | A hook that a configuration names (`hook.<name>.event` with `hook.<name>.command`), whatever its name. Seen with git 2.55 |
| `commit.gpgSign`, `tag.gpgSign`, `push.gpgSign` `=false` | Signing |
| `core.safecrlf=false` | The refusal of a file whose line ends would not come back as they are. A capture takes it with the line ends that git gives it |

**What still runs:**

- **A hook that a configuration names, with a git that runs such hooks and does not know `hook.<event>.enabled`.** git 2.54.0 was seen to do so on macOS. There each can be turned off only by its own name.
- Hooks of git's Perforce and mail commands, which System does not run.
- The hooks of a repository on this machine that receives a push, as on a server.
- Filter drivers and credential helpers of the configuration ([what the Host starts](../../runtime/docs/process-namespace.md)).

## What is flushed to the disk

A record of System can name a commit, so the commit must be on the disk before the record is. By itself git flushes no loose object and no ref. Two settings (`FLUSHED`) win over every configuration file:

| Setting | What it does |
| --- | --- |
| `core.fsync=committed` | Flushes the objects and refs that git writes: the commit of a capture, the refs under `refs/system/` and a branch. Not an index, which records nothing |
| `core.fsyncMethod=batch` | Flushes the disk once for all loose files of one `git add`. One flush for each would make a large one many times slower |

**A Worker's own git gets them too**, [through its environment](../../runtime/docs/confinement.md). Git does not write again, and so does not flush, an object that the repository has: what the Worker's `git add` stored is flushed then or not at all. The variables hold for every repository its commands touch, the temporary ones of its tests included, and make small commits take about twice as long: 5.0 s against 2.6 s for 100 pairs of `git add` and `git commit` (one machine, 2026-12-25).

**A stopped Attempt is captured with `flush: false`**, at a cancel and when a later Host settles it. At a cancel it has [3 seconds](../../runtime/docs/run-an-attempt.md), or 12 on [another machine](../../runtime/docs/other-machines.md#where-an-attempt-runs). A flush of some thousand files can take longer, and a lost capture is worse than a power cut soon after it. Neither its loose objects nor its ref are then flushed, unless the user's configuration asks for it.

### What is not covered

- What a Worker stores without git, or with a git that lacks the variables because it or its CLI dropped them. The sandbox of Claude Code [was seen to keep them](../../runtime/docs/tried-with-the-real-clis.md#claude-code).
- Objects that were there before, such as a base that the user's own git stored.
- The content that a Git LFS filter stores itself, and objects taken from another repository (`objects/info/alternates`).
- Everything, with a git older than 2.36: it ignores both settings.
- The name of the last ref, until a later flush: git flushes a file, not the directory that names it. For the files before it that relies on the file system keeping a new name once a later flush has returned, as ext4 does with its journal in order.

**Tried** (2026-12-27): an emulated machine (QEMU, its disk a file) was cut off at random 40 times while a Host committed. None of 261 commits was lost; without the flushes all were. Not tried: a real disk whose cache loses what it said it kept.
