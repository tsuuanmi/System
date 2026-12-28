---
summary: Which files of a worktree are in the captured change, which are left out, and when the capture fails
related: ["[[packages/git/README]]", "[[packages/runtime/docs/files-that-stay]]", "[[packages/runtime/docs/run-an-attempt]]"]
---
# What a capture takes

Part of [runtime](../README.md). The capture is [`captureTree`](../../git/README.md). It takes the files of the worktree as data, and is the same after a turn, on a cancel and at settlement.

## Left out, and the Attempt fails

The change is then not whole: the rest is kept, and the reason names the first three paths as far as it has room.

- **What git cannot read**: a file or directory its owner may not read, a path longer than the system takes, a pipe or socket in the place of a tracked file. A tracked file stays as in the Worker's last commit, or as in its index when an ignore rule matches it. Nothing new is captured in a directory that can be listed and not entered, or that holds such a long path.
- **A repository inside the worktree**, with a commit or without, also when the Worker committed it or added it as a submodule. The Host starts no git in it.

## Not in the change, and nothing says so

- Ignored files and directories, and an untracked pipe, socket or device.
- **A tracked file that was taken out of the index (`git rm --cached`) and is ignored.** One that is not ignored is captured again. When the index is gone, every file of the last commit counts as tracked.
- Files put in the directory of a submodule of the base. The submodule itself is recorded as the commit it is at; one that is not checked out or cannot be read stays as it is.
- The `.git` of a directory that has tracked files and was made a repository by `git init`. Its files are captured.
- With [`commandHome`](settings.md): a file that only the operator's own ignore rules match. The Worker's git sees it as untracked; the capture reads the operator's rules.

A repository whose `.git` cannot be read is none for git: its other files are captured. Where a `.gitignore` cannot be read, the files that it would ignore are captured.

## The capture fails

- A failure that is not of one path, such as a required filter driver that fails.
- **A worktree whose `.git` is not the file that `git worktree add` wrote**: a link, a directory, a file over 16 KiB, or one that names another git directory. The reason ends with `is not a git repository of its own`, and no git reads it.
- A `config.worktree` that git cannot parse, in a repository with `extensions.worktreeConfig`.
- **A missing file that may be deleted or left out**: `cannot be told whether … was deleted or is left out`. The index and the sparse patterns disagree. It happens after the index was removed or read anew, after `--skip-worktree` by hand, and for a file left out whose removal is staged and not committed.
- More causes are in [Files that stay](files-that-stay.md#why-a-capture-fails).

## A sparse checkout

The worktree has its own, whatever that of the repository is. A file in the worktree is captured wherever it is. One that is left out stays as the index holds it, and one deleted inside the sparse checkout is recorded as deleted.

With missing files it needs git 2.41 or later, for `git sparse-checkout check-rules`. The patterns are read from a file of at most 1 MiB.

## Whose configuration counts

The configuration and `info/attributes` are those of the repository. The git directory of the worktree gives only its `HEAD`, its index and its sparse checkout, read as data.
