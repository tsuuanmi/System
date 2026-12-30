---
summary: What a run of the merge program does and prints, how to free a head it tried, and its timer
<<<<<<< HEAD
covers: [packages/merge/src/index.ts, packages/merge/src/programs.ts, packages/merge/bin/merge.ts]
related: ["[[packages/merge/docs/drafts-and-hold]]", "[[packages/gate/docs/what-it-cannot-tell]]"]
---
# What a run does

Part of [merge](../README.md), which has the steps. What holds in them:

- With `--merge` it holds a lock of the repository, so two runs in one network namespace of a machine never merge at once, also of two releases.
- Before a join and before the comment, the ready mark and the merge, it reads `check` on `dev` and the pull request again. One that changed, or that GitHub refused, is passed over for the next.
- After a merge or join, or one whose outcome is not known, it merges and joins nothing more.
- It joins none while another pull request, one that the gate finds lacking or that could not be judged, has a merge commit as its head, also one made by hand, whose `check` has not run or still runs, unless that head was [tried](#a-head-that-was-tried) or it is a [draft that would wait](drafts-and-hold.md#drafts) all the same.
- After the time for judging it begins no further join. One whose last reading began in time is still sent.
- It never joins into a head branch named `main` or `dev`, because the join is a commit on it.
=======
covers: [packages/merge/src/index.ts, packages/merge/bin/merge.ts]
---
# What a run does

## The ready mark

The Host opens pull requests as drafts, which the program only counts. Marking one ready gives it to the program, **also what is pushed later**. When to mark: [step 6 of the `orchestration` skill](../../../.agents/skills/orchestration/SKILL.md#6-merge).
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8

## What it prints

```text
#<number> <head> <what>: <reason>
```

| `<what>` | Means |
| --- | --- |
| `merge`, with `--merge` `merged` | The gate answers `merge`, and it goes first |
| `join`, with `--merge` `joined` | Only a run of `check` that covers the join with `dev` is missing, and it goes first |
| `wait` | Something is missing or failed, another goes first, an earlier run tried this head, the label `hold` keeps it back, or it is [a draft](drafts-and-hold.md) whose Works have not ended, that no Work opened, or of which no review succeeded |
| `ask` | The gate answers `ask`, or it goes into another branch or comes from another repository, where its author can mark it ready |

The exit status is 1 when something was not read or judged, the list was cut at the newest 1000 open pull requests, a merge or join failed or its outcome is not known, the lock was not free, or the run was stopped. A join that GitHub refuses, as for a conflict, and a head that was tried leave it 0.

## A head that was tried

The comment is written before the merge. A later run that finds it for the present head writes nothing for that pull request and says `wait`, whatever the gate answers. A comment is also left when the label `hold`, a red `dev` or another change stopped the merge after it. A Coordinator then merges it by hand, pushes a new head or joins `dev` into it, or deletes the comment, after which the same head is tried again.

Only a comment by the program's own account or by an owner, member or collaborator of the repository counts. An edit of its first line or of the words that name the head acts as a deletion.

<<<<<<< HEAD
## Time limits

The wait for the lock and each run of the gate take at most 120 seconds, `git` 30 and a call of `gh` 60. After 8 minutes no further pull request is judged, and after 15 the run stops where it is. The first reading of the Works of the drafts, which gives the order, counts in these times; one with the label `hold` is left out of it. A gate that is killed can leave its directory `system-gate-objects-*` in the temporary directory.

=======
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8
## Run it from a timer

The Host does not install these units of systemd. Write them by hand, with a `PATH` that finds `node`, `gh` and `git`:

```ini
# ~/.config/systemd/user/system-merge.service
[Service]
Type=oneshot
TimeoutStartSec=20min
Environment=PATH=/path/to/node/bin:/path/to/gh/bin:/usr/bin:/bin
ExecStart=/path/to/node/bin/node %h/.system/current/packages/merge/bin/merge.ts /path/to/checkout

# ~/.config/systemd/user/system-merge.timer
[Timer]
OnCalendar=*:0/5
[Install]
WantedBy=timers.target
```

Start it and read its lines:

```sh
systemctl --user daemon-reload
systemctl --user enable --now system-merge.timer
journalctl --user -u system-merge
```

### Turn merging on and off

<<<<<<< HEAD
**Only the operator turns `--merge` on**, and only on a release whose [gate asks about a change of this program](../../gate/docs/conditions.md#what-is-asked).
=======
**Only the operator turns `--merge` on**, and only on a release whose [gate lists this program](../../gate/src/rule.ts): an older gate lets a change of tests only through without a review.
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8

- **On:** add `--merge` before the checkout in `ExecStart`, then `systemctl --user daemon-reload`.
- **Off:** take it out again and reload. A run that still goes ends as it began.

### Stop the program

The second command stops a run that still goes:

```sh
systemctl --user disable --now system-merge.timer
systemctl --user stop system-merge.service
```

The last line of a run stopped during a merge or join names the pull request: look at it.
<<<<<<< HEAD

## What it cannot tell

- What [the gate cannot tell](../../gate/docs/what-it-cannot-tell.md). The label `hold` tells the program.
- Who marked a pull request ready, and at which head. One opened without the draft state is not held to its Works.
- The merge order in `HANDOFF.md`, and a group that shares one CI run.
- Whether a joined pull request will get its run of `check`. Without one it holds every other join: put `hold` on it or close it.
- Which `dev` was tested, when the gate cannot tell: a Coordinator joins there.
- Open pull requests before the newest 1000.
- A merge made in another way or on another machine: the lock does not hold it.
=======
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8
