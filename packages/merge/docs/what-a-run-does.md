---
summary: What a run of the merge program does, prints and leaves for status, how to free a head it tried, and its timer
covers: [packages/merge/src/index.ts, packages/merge/src/programs.ts, packages/merge/bin/merge.ts]
---
# What a run does

- With `--merge` it holds a lock of the repository: two runs in one network namespace of a machine never merge at once.
- A pull request that was joined holds back the join of another only while `check` is queued or runs on its head, was started there in the same run, or cannot be read.

## What it prints

```text
#<number> <head> <what>: <reason>
```

| `<what>` | Means |
| --- | --- |
| `merge`, with `--merge` `merged` | The gate answers `merge`, and it goes first |
| `join`, with `--merge` `joined` | Only a run of `check` that covers the join with `dev` is missing, and it goes first |
| `start`, with `--merge` `started` | Only a run of `check` on the head is missing, also when the head does not hold the newest `dev`, and [CI is started](drafts-and-hold.md#the-mark-that-starts-ci). It can stand on several lines |
| `wait` | Something is missing or failed, another goes first, an earlier run tried this head, the label `hold` keeps it back, or it is [a draft](drafts-and-hold.md) whose Works have not ended, that no Work opened, or that lacks its review |
| `ask` | The gate answers `ask`, or it goes into another branch or comes from another repository, where its author can mark it ready |

The exit status is 1 when something was not read or judged, the list was cut at the newest 1000 open pull requests, a merge, join or start of CI failed or its outcome is not known, the lock was not free, or the run was stopped. A join that GitHub refuses, as for a conflict, and a head that was tried leave it 0.

## What it leaves for `status`

At its end a run that read the list of the open pull requests, also one without `--merge`, writes `merge-answers.json` in the [Host home](../../host/docs/host-home.md): the time, the repository, and the head, `<what>` and the start of `<reason>` of each pull request, at most the 100 with the highest numbers. It replaces the file of the run before. [`status`](../../../docs/operations/answer-how-system-is-doing.md#read-status) gives each open pull request its answer from there.

A run that was stopped, or that could not read that list, leaves the earlier file. One that cannot write the file says so on one line of stderr; its merges, joins, starts and exit status are the same. The file is of one repository: where timers run the program for several, it holds the last run alone.

## A head that was tried

The comment is written before the merge. A later run that finds it for the present head writes nothing for that pull request and says `wait`, whatever the gate answers. A comment is also left when the label `hold`, a red `dev` or another change stopped the merge after it. A Coordinator then merges it by hand, pushes a new head or joins `dev` into it, or deletes the comment, after which the same head is tried again.

Only a comment by the program's own account or by an owner, member or collaborator of the repository counts.

## Time limits

The wait for the lock and each run of the gate take at most 120 seconds, `git` 30 and a call of `gh` 60. After 8 minutes no further pull request is judged, and after 15 the run stops where it is.

## Run it from a timer

Write these units by hand, with a `PATH` that finds `node`, `gh` and `git`:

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

Start it with `systemctl --user daemon-reload` and `systemctl --user enable --now system-merge.timer`; its lines are in `journalctl --user -u system-merge`.

### Turn merging on and off

**Only the operator turns `--merge` on**, and only on a release whose [gate asks about a change of this program](../../gate/docs/conditions.md#what-is-asked).

- **On:** add `--merge` before the checkout in `ExecStart`, then `systemctl --user daemon-reload`.
- **Off:** take it out again and reload. A run that still goes ends as it began.

### Stop the program

The second command stops a run that still goes:

```sh
systemctl --user disable --now system-merge.timer
systemctl --user stop system-merge.service
```

The last line of a run stopped during a merge, a join or a start of CI names the pull request: look at it.
