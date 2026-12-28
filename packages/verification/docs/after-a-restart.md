---
summary: What a killed Host leaves of a Check, a case or a citation step, and how the next Host removes it
covers: [packages/verification/src/scratch.ts]
related: ["[[packages/work/README]]", "[[packages/git/README]]", "[[packages/verification/docs/run-a-check]]"]
---
# After a restart

Part of [verification](../README.md). Code: `src/scratch.ts`. First [work](../../work/README.md#slots-ownership-and-restart) ends the processes that carry the mark of the Attempt. Then its `settle` removes the checkout, its registration in the repository and the scratch directory. A step that was cut off runs again once.

| It ran | What can stay |
| --- | --- |
| A Check | `system-check-<attempt>` under the system temp directory, and a worktree registered in the repository |
| A case | `system-case-<attempt>`, and the same registration |
| A citation step | No file. Only the program that reads a PDF is a process of its own; it ends within its 20 seconds or at the start of the next Host |

Where the name would pass 255 bytes, the SHA-256 of the Attempt ID stands for the ID: `printf %s <ID> | sha256sum`.

## What could not be removed

It is named on the stderr of the Host and keeps nothing waiting. Files of a checkout that cannot be deleted stay in the scratch directory under `left-<random>`. Delete them by hand, with the rights of the user who owns them.

- Making the files writable may take 5 minutes, and git has 30 seconds for the registration. After that the rest is removed all the same.
- Anything in the place of the scratch directory that is no directory of the Host's user, such as a link, is left as it is and reported. While git runs it is named `system-left-<random>`; when it cannot be named back, the report says where it stays.
- A Host looks only under its own temp directory: what a Host with another `TMPDIR` left stays.

## What must stay true

A command can write in its scratch directory. So no file there says where git runs: the repository is the one the record of the Work names, and without it no git runs. Removals in one repository [take turns](../../git/README.md#calls-that-read-every-registration).

On Linux the removal holds the scratch directory open, so a link put in its place is not followed. Three gaps are known:

- A directory inside it is reached by name, so a live process that swaps it for a link at that moment can lead the removal outside.
- Git goes by the name of the checkout. In the moment between the last look and the end of git, a link put there can make git delete the checkout behind it.
- macOS has no `/proc/self/fd`. There the whole removal goes by name, and a link that takes the place of the directory after the look is followed.
