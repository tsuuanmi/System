---
summary: What the command of a Check gets, why it stopped, and what could not be removed
covers: [packages/verification/src/checks.ts, packages/verification/src/scratch.ts]
related: ["[[packages/verification/docs/containment]]", "[[packages/work/README]]", "[[packages/git/README]]"]
---
# Run a Check

Part of [verification](../README.md).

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

## What could not be removed

The Host names it on its stderr, and nothing waits for it. Files that cannot be deleted stay in the scratch directory under `left-<random>`. Delete them by hand, with the rights of the user who owns them. What a Host with another `TMPDIR` left stays, unnamed.

A live process that swaps a directory for a link during the removal can still lead it outside, or make git delete the checkout behind the link. [macOS](containment-on-macos.md#when-it-is-removed) has a wider gap.

## Files of Git LFS

A Check finds such a file as its pointer, unless its command fetches the content. The push of the Host runs [no `pre-push` hook](../../git/docs/call-git.md#hooks-and-signing), so **new content does not reach the remote**. Do not give a `development` Work a change of files with the filter `lfs`.
