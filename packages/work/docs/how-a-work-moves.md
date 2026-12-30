---
summary: What runs at once, and the names of branches
covers: [packages/work/src/index.ts, packages/work/src/record.ts, packages/work/src/places.ts]
related: ["[[packages/work/docs/run-an-attempt]]"]
---
# How a Work moves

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
