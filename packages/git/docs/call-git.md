---
summary: What each git call sets, which hooks still run, and what a power cut can lose
covers: [packages/git/src/index.ts]
related: ["[[packages/git/docs/worktrees]]", "[[packages/runtime/README]]"]
---
# Call git

Part of [git](../README.md). `git()` runs git in one directory, in an environment made of `PATH`, `HOME` and settings of its own, as the author `System`.

## Hooks and signing

Every call turns off the hooks of the hooks directory (`core.hooksPath`), the hooks that a configuration names (`hook.<event>.enabled`) and signing. It also sets `core.safecrlf=false`: a capture takes a file whose line ends would not come back as they are, with those that git gives it.

**What still runs:**

- A hook that a configuration names, with a git that runs such hooks and does not know `hook.<event>.enabled`, such as 2.54.0. There each can be turned off only by its own name.
- The hooks of a repository on this machine that receives a push.
- Filter drivers and credential helpers of the configuration ([what the Host starts](../../runtime/docs/process-namespace.md)).

## What is flushed to the disk

A record of System can name a commit, so the commit must be on the disk before the record is. By itself git flushes no loose object and no ref. Two settings (`FLUSHED`) win over every configuration file: `core.fsync=committed` flushes the objects and refs that git writes, and `core.fsyncMethod=batch` keeps that fast.

**A Worker's own git gets them too**, [through its environment](../../runtime/docs/confinement.md), because git does not write again, and so does not flush, an object that the repository has.

**A stopped Attempt is captured with `flush: false`**, at a cancel and when a later Host settles it. A cancel has only [seconds](../../runtime/docs/run-an-attempt.md), and a lost capture is worse than a power cut soon after it.

### What is not covered

A power cut can still lose:

- What a Worker stores without git, or with a git that lacks the variables.
- Objects that were there before.
- The content that a Git LFS filter stores itself, and objects taken from another repository (`objects/info/alternates`).
- Everything, with a git older than 2.36: it ignores both settings.
- The name of the last ref, until a later flush: git flushes a file, not the directory that names it. Earlier names are safe only on a file system that keeps a new name once a later flush has returned, as ext4 does.
- What a disk said it kept and did not.
