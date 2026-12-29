---
summary: What happens during one Check, what the command gets, why it stopped, and what a killed Host leaves
covers: [packages/verification/src/checks.ts, packages/verification/src/scratch.ts]
related: ["[[packages/verification/docs/containment]]", "[[packages/work/README]]", "[[packages/git/README]]"]
---
# Run a Check

Part of [verification](../README.md).

1. **Checkout.** A new worktree of the commit, in the scratch directory `system-check-<attempt>` under the system temp directory. Every file is there, also where the repository is sparse. It has 30 minutes.
2. **Trial.** A command that does nothing runs under the same containment, or under the process namespace alone. If it fails, the Check does not run.
3. **Command.** `/bin/sh -c <check.run>` runs in a [process namespace](../../runtime/docs/process-namespace.md) of its own. At its time limit it gets an interrupt, and 10 seconds later it is killed. `gnutimeout` holds the limit where the Check's `PATH` has one, as on a system whose `timeout` is not GNU's, and else `timeout`.
4. **Result.** The exit status and the last 16 KiB of each stream are kept.
5. **Cleanup.** The worktree, its registration and the scratch directory go, also after a failure or an abort.

## What the command gets

Nothing of the Host's environment but:

- `PATH`, `LANG` and `HOME`; with `sandbox: true` `HOME` is an empty directory, new on every run;
- `CI=1`, `GIT_NO_REPLACE_OBJECTS=1`, `SYSTEM_CHECK_NAME` and the mark of the Attempt;
- `env` of the row.

## Why it stopped

| You see | It means |
| --- | --- |
| `timedOut`, status 124 | The limit was reached |
| Status 137, not `timedOut` | The command ignored the interrupt, or its own signal killed it |
| `the Check was not run` | The containment or the namespace could not be made. The command never ran unconfined, and there is no Verdict |
| stderr of the Host names files that stay | They could not be deleted. The result holds: [delete them by hand](#what-could-not-be-removed) |

## After a restart

[Work](../../work/docs/how-a-work-moves.md#what-runs-at-once) ends the processes that carry the mark of the Attempt. Then the checkout, its registration in the repository and the scratch directory go; that of an engineering case is `system-case-<attempt>`. A step that was cut off runs again once.

## What could not be removed

The Host names it on its stderr, and nothing waits for it. Files that cannot be deleted stay in the scratch directory under `left-<random>`. Delete them by hand, with the rights of the user who owns them. What a Host with another `TMPDIR` left stays, unnamed.

A command can write in its scratch directory, so no file there says where git runs: the repository is the one the record of the Work names. A link in the place of the scratch directory is left and reported. A live process that swaps a directory for a link during the removal can still lead it outside, or make git delete the checkout behind the link. [macOS](containment-on-macos.md#when-it-is-removed) has a wider gap.

## Files of Git LFS

A Check finds such a file as its pointer, unless its command fetches the content. The push of the Host runs [no `pre-push` hook](../../git/docs/call-git.md#hooks-and-signing), so **new content does not reach the remote**. Do not give a `development` Work a change of files with the filter `lfs`.
