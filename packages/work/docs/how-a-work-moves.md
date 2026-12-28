---
summary: The steps of a Work, what runs at once, the names of branches, and what `waiting` means
covers: [packages/work/src/index.ts, packages/work/src/record.ts, packages/work/src/places.ts]
related: ["[[packages/work/docs/run-an-attempt]]"]
---
# How a Work moves

Code: `advance` in `src/index.ts`, `nextMoves` in `src/record.ts`. The records are in the storage domain `system_work`.

1. **Worker step.** The Worker gets the pinned commit, or for a [repair inside the Work](development.md) the candidate, and makes exactly one commit on that.
2. **Check step.** The Check runs on that commit. A failure or a time-out ends the Work without a branch.
3. **Integration.** After a pass the Host makes the local branch at the candidate.
4. **End.** `succeeded`, `failed` or `cancelled`.
5. **[Publication](publish.md)** follows a success where a destination is pinned. Its failure does not change the end. A Work that reviews its change publishes before its end.

## What runs at once

- A **Slot** is held by one Attempt of a Worker from its dispatch until its outcome is recorded. A Check and a publication use none.
- Up to `checks` Checks run on this machine, and more on [other machines](../../verification/docs/other-machines.md).
- Works of one repository run side by side, each in its own worktree. Steps of one Work run one after the other, but text steps that read nothing of each other run at once.
- A login runs at most `maxConcurrentAttempts` ([Runtime](../../runtime/docs/settings.md#an-account-of-either-row), [website](../../website/docs/settings.md)), one by default. Workers that share a login share the smallest limit.

**Order.** First a repair that waits for the login that wrote the change, then direct Works, then those of Schedules, the oldest first. Nothing that runs is interrupted. A Schedule's Work can wait as long as direct Works fill every Slot.

## Branch names

- `branch: feat/shorter-log` gives `feat/shorter-log-w169eb439`, with eight digits of the Work ID. Without `branch` it is `system/<work id>`.
- A repair inside a Work gets `<branch>-repair-<n>`, local only.

`branch` is `<type>/<description>`. The type is `feat`, `fix`, `docs`, `research`, `chore` or `release`. The description has 1 to 50 lower-case letters, digits, hyphens and dots, begins and ends with a letter or digit, and has no two separators in a row. `branch` is refused with `repairs`, and where a local branch is named like the type alone.

The Host never moves or renames a branch. When the name is there already, as after [restoring a backup](../../../docs/operations/restore-a-backup.md), the Work fails and names the branch and its commit: read the result there, or send the Task again under another key. A branch that a killed Host made at the candidate is taken as its own.

## What `waiting` says

Among others:

- `an Account: <login> runs k of k Attempts`: a place of that login, which can be [kept for a repair](repairs.md#who-takes-it).
- `the Worker <ref> for step <step>, until <time>`: an Account that [comes back](routing.md#wait-for-an-account) then.
- `the <kind> move to be made again: <error>`: [the repository](failures.md#a-move-that-fails).
- `Attempt <ID> of ... is not confirmed stopped`: the end of its processes, after [a restart](after-a-restart.md#an-attempt-of-an-earlier-host) or [a cancel](after-a-restart.md#cancel-a-work). `host.status` lists these as `unconfirmed`.
