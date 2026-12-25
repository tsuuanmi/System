# merge

One command that merges the pull requests into `dev` for which no question is needed, so that no
session has to stay open to join `dev`, wait for CI and merge. One run is one pass over the open
pull requests, then it ends; a timer starts the next. It merges at most one a run, or joins `dev`
into at most one.

Until [step 6 of the `orchestration` skill](../../.agents/skills/orchestration/SKILL.md#6-merge),
[ADR-0010](../../docs/decisions/ADR-0010-task-and-pull-request.md#review-and-merge) and
[the list of the gate](../gate/README.md#listed-files-and-parts) name this program, **run it without
`--merge`**: it then prints what it would do and writes nothing to GitHub.

The [gate](../gate/README.md) decides, the one beside this program in the same release. A gate that
`dev`, the checkout or a pull request holds is not run, so a changed rule acts only after a release.

## The ready mark

The Host opens pull requests as drafts, and a draft is never touched, only counted. By marking a
pull request ready for review a Coordinator gives it to the program, and says with it what the gate
cannot tell:

- they read the change, also where the gate asks for no review;
- no correction of the operator holds it;
- it is to be merged, not only read.

The mark stays when a new commit is pushed. Make the pull request a draft again (`gh pr ready --undo
<number>`) before a repair, and to take it back from the program.

A pull request from another repository is never written to: its author can mark it ready.

## Run it

```sh
node ~/.system/current/packages/merge/bin/merge.ts [--merge] <checkout>
```

`<checkout>` is a clone of the repository, whose `origin` is it on `github.com`. The command needs
what [the gate needs](../gate/README.md#run-it). With `--merge` it also needs Linux, for the lock,
and a `gh` whose account may comment, merge and push to the branches.

It prints how many drafts there are, why nothing is merged or joined when that holds for the whole
run, and one line for each ready pull request:

```text
#<number> <head> <what>: <reason>
```

| `<what>` | Means |
| --- | --- |
| `merge`, with `--merge` `merged` | The gate answers `merge`, and it is the lowest number of those. |
| `join`, with `--merge` `joined` | The run of `check` no longer covers the join with `dev`, by the gate's line that names the commit it tested, and that is its only `missing:`. |
| `wait` | Something is missing, another goes first, or it could not be judged, merged or joined. |
| `ask` | The gate answers `ask`, it goes into another branch than `dev`, or it comes from another repository. |

The exit status is 0 when every pull request was judged. It is 1 when something could not be read, when
a write failed or its outcome is not known, and when the lock was not free. A join that GitHub
refuses with status 422, such as for a conflict, is only named.

## What a run does

1. With `--merge` it takes the lock of the merges of the repository, the one that
   [`bin/approve.ts`](../ui/README.md#merge-what-the-operator-approved) takes, and holds it to its
   end. So neither merges while the other works. It waits up to 120 seconds, then ends and has
   written nothing.
2. It reads `check` on the newest `dev`. Unless it succeeded, nothing is merged and nothing joined.
3. It asks the gate about each ready pull request into `dev`, the lowest number first. The first that
   may be merged is merged at once, with the code of `approve.ts`: the pull request and `check` on
   `dev` are read again, a comment names this program, the head and the `met:` lines, and the squash
   merge has the head as its condition. The merge starts a new `check` on `dev`, so nothing more is
   merged or joined in this run.
4. When nothing was merged, it joins the newest `dev` into the lowest number that needs only that,
   with GitHub's
   [update-branch](https://docs.github.com/en/rest/pulls/pulls#update-a-pull-request-branch) and the
   expected head. It joins none while the head of another ready pull request into `dev` is a merge commit whose
   `check` has not run or still runs: that join is not to go out of date.

**It ends** within 15 minutes. `git` has 30 seconds, each call of `gh` 60 and each run of the gate 120.
After 8 minutes no further pull request is judged; each of the rest gets a line that says so. After
15 minutes the run stops where it is. At its end, or on SIGTERM, SIGINT or SIGHUP, it kills the
processes it started. A gate that is killed can leave its directory `system-gate-objects-*` in the
temporary directory.

## Try it

Run it without `--merge` beside a Coordinator and compare each line with what they do. It takes no
lock then and harms no other run. The operator turns `--merge` on after ten decisions that matched.

## Run it from a timer

Neither the Host nor its update installs or starts these. Write the two units by hand, with the
`PATH` that finds `node`, `gh` and `git` on your machine:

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

Then `systemctl --user daemon-reload` and `systemctl --user enable --now system-merge.timer`. The
lines are in `journalctl --user -u system-merge`. systemd starts no second run while one still goes.
To merge, add `--merge` before the checkout in `ExecStart` and reload.

**Stop it:** `systemctl --user disable --now system-merge.timer`, then
`systemctl --user stop system-merge.service` for a run that still goes. One that is stopped during a
merge or a join says so in its last line; look at that pull request. To stop it for one pull request
only, make that a draft.

## What it cannot tell

- What [the gate cannot tell](../gate/README.md#what-it-cannot-tell), but for what the ready mark says.
- Who marked a pull request ready, and at which head. A tool that opens one from a branch of the
  repository without the draft state has given it to the program.
- The order in `HANDOFF.md`, and a group that shares one CI run: it goes by the number.
- Whether a joined pull request will ever get its run of `check`. One that never does holds every
  other join until it is a draft or closed.
- Which `dev` a run of `check` tested, when the gate cannot tell. It joins nothing then; a Coordinator does.
- Whether a merge or join whose answer was lost went through. It says so, does nothing more in that run,
  and the next run reads GitHub anew.
- Pull requests before the newest 1000 open ones.
- A merge made in another way: the lock holds only this program and `approve.ts`, on one machine.

## Tests

`tests/merge.test.ts` runs the command as a child process against a stand-in `gh` and a stand-in gate,
with a checkout in a temporary directory; one test runs the real entry with the real gate, against the
same `gh`. No test calls GitHub. The lock is tested beside the real `approve.ts`.
