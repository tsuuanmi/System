---
summary: What a sandboxed command can read and write in the git directory of its repository, and the known limits
related: ["[[packages/runtime/docs/confinement]]", "[[packages/runtime/docs/hide-paths]]", "[[packages/git/README]]"]
---
# The git directory of the repository

Part of [runtime](../README.md). This page is about Linux; a Mac [guards less](confinement-on-macos.md#what-stays-open). With the sandbox on the git directory is mounted read-only, for the CLI itself too. **It needs git 2.31 or later.**

- Commands of Claude Code may write `objects`, `lfs` and most of the worktree's own directory. So they can commit, and cannot make a branch, a tag, a stash or a worktree. Commands of Codex may write none of it.
- `lfs` is made before the CLI starts, for a repository that uses the filter. **Another filter that writes in the git directory fails**, and so does Git LFS with an `lfs.storage` elsewhere that commands may not write.
- **Commands can read all of it, `config` too**: keep no token in the URL of a remote or in `http.extraheader`.
- **Where a path that `codex` hides holds it**, such as the Host home, its commands on Linux still read this one git directory, read-only: it is mounted once more below `system-git` in the temporary directory of the Attempt, and the worktree's `.git` leads there. Not done for one that is itself a hidden path, or that holds one or a program's socket when the turn starts.
- **Known limit**: the directories above are not guarded. Keep the repository out of `/tmp` and every other directory that commands may write.
- **Known limits of `system-git`**: a relative path in the git directory with enough `../` leads out of it, to where commands may write. A command can connect to a socket that a program makes in the git directory during the turn, as git's fsmonitor daemon does, or bound by a relative name. With `allowWrite` over the `root` of the Attempts, a command can move its Attempt directory away and make a false git directory at the old path, which a git outside the sandbox that kept the old directory would read.
