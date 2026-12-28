---
summary: The steps from admission to the end, what runs at once, the names of branches, and what `waiting` means
covers: [packages/work/src/index.ts, packages/work/src/record.ts, packages/work/src/places.ts]
related: ["[[packages/work/docs/run-an-attempt]]", "[[packages/work/docs/routing]]", "[[packages/work/docs/failures]]"]
---
# How a Work moves

Part of [work](../README.md). Code: `advance` in `src/index.ts`, `nextMoves` in `src/record.ts`. The records are in the storage domain `system_work`.

1. **Worker step.** The Worker gets the pinned commit, or for a [repair inside the Work](development.md) the candidate. Its change must be exactly one commit on that. An unchanged worktree is a failed step. The tests it runs are its [Preflight](../../runtime/docs/run-an-attempt.md), not a Verdict.
2. **Check step.** The Check runs on that commit, and its result must name it. A failure or a time-out ends the Work with `integration: blocked` and no branch.
3. **Integration.** After a pass the Host makes the local [branch](#branch-names) at the candidate.
4. **End.** `succeeded`, `failed` or `cancelled`. A stored end stays.
5. **Publication** follows a success where a destination is pinned: [Publish](publish.md). Its failure does not change how the Work ended. A `development` Work that [reviews its change](development.md) publishes before its end.

A Work of text steps has no candidate, Check or branch. It succeeds with `result`, the output of its last step, and `integration: { state: none }`.

## What runs at once

- A **Slot** is held by one Attempt of a Worker from its dispatch until its outcome is recorded. A Check and a publication use none.
- Up to `checks` Checks run on this machine, and as many more as the [other machines](../../verification/docs/other-machines.md) have places. One that comes back waits for a place here. The Verdict names the machine, or why the Check came back.
- Works of one repository run side by side, each in its own worktree.
- Steps of one Work run one after the other. In a Work of text steps, those that read nothing of each other run at once.
- A login runs at most `maxConcurrentAttempts` ([Runtime](../../runtime/docs/settings.md#an-account-of-either-row), [website](../../website/docs/settings.md)), one by default. Workers that share a login share the smallest limit.

**Order.** A repair that waits for the login that wrote the change is looked at first, then direct Works, then those of Schedules, the oldest first. Nothing that runs is interrupted, and a blocked Work holds up no other. A Schedule's Work can wait as long as direct Works fill every Slot. Its key, `schedule/<name>/<firing>` with or without `/retry`, tells it and proves nothing about who submitted it.

## Branch names

| The branch of | Is |
| --- | --- |
| A Task with `branch: feat/shorter-log`, Work `w-169eb43982a4ca6e` | `feat/shorter-log-w169eb439`: the first eight digits of the Work ID follow |
| A Task without `branch` | `system/<work id>` |
| A repair inside a Work | `<branch>-repair-<n>`, local only: its commit is pushed to the branch of the pull request |

`branch` is `<type>/<description>`. The type is `feat`, `fix`, `docs`, `research`, `chore` or `release`. The description has 1 to 50 lower-case letters, digits, hyphens and dots, begins and ends with a letter or digit, and has no two separators in a row ([Conventional Branch 1.1.0](https://conventionalbranch.org/)). It is refused with `repairs`, and where the repository has a local branch named like the type, because git cannot hold `feat/...` beside `feat`. Names made by people are in [AGENTS.md](../../../AGENTS.md#boundaries).

The Host never moves or renames a branch. Before each Attempt, and again when it makes the branch, it looks whether the name is there already, as after [restoring a backup](../../../docs/operations/restore-a-backup.md). Then the Work fails and names the branch and its commit: read the result there, or send the Task again under another key. A branch that a killed Host made at the candidate is taken as its own. For a repair there is [another look](repairs.md#the-look-before-it-starts).

## What `waiting` says

Most of it explains itself. The others:

| It begins with | The Work waits for |
| --- | --- |
| `an Account: <login> runs k of k Attempts` | A place of that login. `and wrote the change`, `and keeps its last place for a repair`: [Repairs](repairs.md#who-takes-it) |
| `the Worker <ref> for step <step>, until <time>` | An Account that [comes back](routing.md#wait-for-an-account) then |
| `the Host to read which Account wrote the change` | git, which failed: [Repairs](repairs.md#who-takes-it) |
| `the <kind> move to be made again: <error>` | The repository: [Failures](failures.md#a-move-that-fails) |
| `the git host, ...`, or a time and `to publish again ...` | The [next try](development.md#when-it-cannot-be-published) to publish |
| `Attempt <ID> of ... is not confirmed stopped` | The end of its processes, after [a restart](after-a-restart.md#an-attempt-of-an-earlier-host) or [a cancel](cancel-a-work.md) |

## What a client sees

- `work.show`: each Attempt with `startedAt` and `endedAt`. That of a `lost` one is when a later Host found it, not when it stopped.
- `work.list`: a row for each Work, with the title of the Task, [the start](../../api/docs/call-an-operation.md#lists-in-pages) of a long reason, and for a review the pull request it read. A record without a Task declaration can be read and need not run.
- `work.wait`: the ID, the status and the reason, as soon as the end is recorded. It does not wait for a publication after the end. See [the guide](../../../docs/operations/submit-and-follow.md#wait-for-the-end).
- `host.status`: `slots`, and as `unconfirmed` the Attempts that are not confirmed stopped.
