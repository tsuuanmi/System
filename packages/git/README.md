# @system/git

A library (ADR-0017 decision 2), not a Cordis plugin: it has no `apply`, no
`Config` and no row in the bundle. [work](../work/README.md), [agents](../runtime-cli/README.md),
[app](../app/README.md), [effects](../effects/README.md) and [verifiers](../verifiers/README.md) import it.

- `git(dir, args, env?, options?)` runs git with no hooks, no signing and no prompt, and a
  minimal environment (`PATH` and `HOME` of the caller, else `/usr/bin:/bin` and `/`); a failure is a
  `GitError` that names the command and directory in its message (for humans: read its `exitCode`,
  `stdout` and `stderr` instead). `gitSync` is the same call, blocking, for a synchronous interface.
  Every git call of System goes through these two, and none runs `git` itself. (The plain `.mjs`
  files of `packages/install/bin` run before anything is built and keep their own calls.)
- A call has no wall-clock bound: a call that makes progress is never killed. A transfer that stalls is
  stopped by git (`GIT_HTTP_LOW_SPEED_LIMIT` 1000 B/s for `GIT_HTTP_LOW_SPEED_TIME` 60 s) and by ssh
  (`GIT_SSH_COMMAND` with `ServerAliveInterval=15 ServerAliveCountMax=4`); the caller's `env` wins,
  and a caller's `GIT_SSH` or `GIT_SSH_COMMAND` is left as it is. `options.timeoutMs` is an optional
  backstop for a caller that wants one; `options.maxBuffer` raises the output limit (16 MiB) and
  `options.input` is written to git's standard input.
- The commit identity is the product's own: `System <system@localhost>` as author and committer, whatever
  the repository or the user configures.
- `addWorktree` checks a commit out, detached, into a new worktree; `removeWorktree` removes it.
- `captureTree` records everything in a worktree (ignored files excepted) as one commit on a base;
  an unchanged worktree is the base itself, unless the attempt committed `Docs-Unchanged:` trailers, which a new commit of the same tree keeps.

Snapshotting a ref, pinning a commit and the fetch checks stay in [work](../work/src/git.ts):
they use its kinds and errors.
