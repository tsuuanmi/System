---
summary: What happens during one Check, what the command gets, and why it stopped
covers: [packages/verification/src/checks.ts, packages/verification/src/scratch.ts]
related: ["[[packages/verification/docs/containment]]", "[[packages/verification/docs/after-a-restart]]"]
---
# Run a Check

Part of [verification](../README.md). Code: `src/checks.ts`, `src/scratch.ts`.

1. **Checkout.** A new worktree of the commit, in the scratch directory `system-check-<attempt>` under the system temp directory. Every file of the commit is there, also where the repository's own checkout is sparse. Replacement refs (`git replace`) are not followed. More than 30 minutes ends it, with every process it started.
2. **Trial.** `/bin/true` runs under the same containment, or under the process namespace alone. If it fails, the Check does not run.
3. **Command.** `/bin/sh -c <check.run>` runs under the time limit, in a [process namespace](../../runtime/docs/process-namespace.md) of its own. At the limit it gets an interrupt, and 10 seconds later it is killed.
4. **Result.** The exit status and the last 16 KiB of each stream are kept.
5. **Cleanup.** The worktree, its registration and the scratch directory go, also after a failure or an abort.

## What the command gets

Nothing of the Host's environment, then:

| Variable | Value |
| --- | --- |
| `PATH` | The Host's |
| `HOME` | The operator's; with `sandbox: true` an empty directory, new on every run |
| `CI`, `GIT_NO_REPLACE_OBJECTS` | `1` |
| `SYSTEM_CHECK_NAME`, `LANG`, `env` of the row, the mark of the Attempt | |

A command that must behave otherwise in a Check can look at `CI` or `SYSTEM_CHECK_NAME`.

## Why it stopped

| You see | It means |
| --- | --- |
| `timedOut`, status 124 | The limit was reached |
| Status 137, not `timedOut` | On Linux: the command ignored the interrupt and was killed, or it was killed by its own signal. On macOS a command that ignores the interrupt has status 124 |
| `exit status N, as of a command ended by SIG...` | 128 and the number of a signal. A command that exits with that status by itself reads the same |
| `signal` is set | The signal reached bubblewrap itself |
| `the Check was not run` | bubblewrap failed at the run itself. There is no Verdict |
| A containment or a namespace that cannot be made | The command never ran unconfined. There is no Verdict |
| stderr of the Host names files that stay | They could not be deleted, such as those a container wrote as another user. The result holds: [After a restart](after-a-restart.md) |

A command that deletes its scratch directory keeps its result.

## On macOS

`perl` takes the place of `timeout`, and a launchd job that of the namespace ([runtime](../../runtime/docs/confinement-on-macos.md#a-job-in-place-of-the-namespace)). Two more things differ:

- A signal that the Check sends to its own process group starts no clock. On Linux `timeout` takes it for its own end and kills the command 10 seconds later.
- After an abort, what ignores the interrupt is killed after 4 seconds.

## Files of Git LFS

A Check finds such a file as its pointer, unless its command fetches the content. The push of the Host runs [no `pre-push` hook](../../git/docs/call-git.md#hooks-and-signing), so new content does not reach the remote. Do not give a `development` Work a change of files with the filter `lfs`.
