---
summary: Which files of a worktree are in the captured change, which are left out, and when the capture fails
related: ["[[packages/git/README]]", "[[packages/runtime/docs/files-that-stay]]", "[[packages/runtime/docs/run-an-attempt]]"]
---
# What a capture takes

Part of [runtime](../README.md). [`captureTree`](../../git/README.md) takes the files of the worktree as data, in the same way after a turn, on a cancel and at settlement.

## Left out, and the Attempt fails

The rest is kept, and the reason names the first paths.

- **What git cannot read**: a file or directory its owner may not read, a path that is too long, a pipe or socket in the place of a tracked file.
- **A repository inside the worktree**, also when the Worker committed it or added it as a submodule. Two are captured like ordinary directories, and nothing says so: one whose `.git` cannot be read, and a directory with tracked files that was made a repository (`git init` in it).

## Not in the change, and nothing says so

- Ignored files and directories, and an untracked pipe, socket or device.
- **A tracked file that was taken out of the index (`git rm --cached`) and is ignored.**
- Files put in the directory of a submodule of the base. The submodule is recorded as the commit it is at.
- With [`commandHome`](settings.md): a file that only the operator's own ignore rules match, though the Worker's git shows it as untracked.

Where a `.gitignore` cannot be read, **the files that it would ignore are captured**.

## The capture fails

- A failure that is not of one path, such as that of a required filter driver.
- A worktree whose `.git` is not the file that `git worktree add` wrote.
- A `config.worktree` that git cannot parse.
- A missing file of which the index and the sparse patterns do not tell whether it was deleted or is left out, as after the index was removed or `--skip-worktree` was used by hand.
- Some rare states of the index or of a file.

Then [the files stay](files-that-stay.md).

## A sparse checkout

A file that is left out stays as the index holds it; one deleted inside the sparse checkout is recorded as deleted. With missing files it needs git 2.41 or later.

The configuration and `info/attributes` that count are those of the repository, not of the worktree's git directory.
