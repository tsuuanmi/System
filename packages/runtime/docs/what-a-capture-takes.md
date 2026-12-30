---
summary: Which files of a worktree are in the captured change, and which are left out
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

In a sparse checkout, a capture with missing files needs git 2.41 or later.
