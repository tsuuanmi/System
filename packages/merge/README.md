# merge

One command that merges the pull requests into `dev` for which no question is needed, so that no
session has to stay open to join `dev`, wait for CI and merge. One run is one pass over the open
pull requests, then it ends; a timer starts the next. It merges at most one a run, or joins `dev`
into at most one.

Until [step 6 of the `orchestration` skill](../../.agents/skills/orchestration/SKILL.md#6-merge),
[ADR-0010](../../docs/decisions/ADR-0010-task-and-pull-request.md#review-and-merge) and
[the list of the gate](../gate/README.md#listed-files-and-parts) name this program, and ten of its
decisions matched those of a Coordinator, **run it without `--merge`**: it then prints what it would
do and writes nothing to GitHub.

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

A pull request from another repository is never written to and holds no join back: its author can
mark it ready.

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
| `merge`, with `--merge` `merged` | The gate answers `merge`, and it is the lowest number of those that no run tried at this head and that did not change since the answer. |
| `join`, with `--merge` `joined` | The run of `check` no longer covers the join with `dev`, by the gate's line that names the commit it tested, and that is its only `missing:`. It is the lowest number of those that no run tried at this head, that did not change since and that GitHub did not refuse. |
| `wait` | Something is missing, another goes first, an earlier run tried this head, its head branch is `main` or `dev` and needs a join, somebody closed, merged or changed it meanwhile, or it could not be judged, merged or joined. |
| `ask` | The gate answers `ask` and no run tried this head, it goes into another branch than `dev`, or it comes from another repository. |

The exit status is 0 when every pull request was judged and nothing that was tried failed. It is 1 when
something could not be read, when a merge or a join failed or its outcome is not known, also of a pull
request that was judged, when the list was cut at 1000, when the lock was not free, and when the run
was stopped. Two things leave it 0 and are only named: a join that GitHub refuses with status 422, such
as for a conflict, and a head that an earlier run tried.

## What a run does

1. With `--merge` it takes the lock of the merges of the repository, the one that
   [`bin/approve.ts`](../ui/README.md#merge-what-the-operator-approved) takes, and holds it to its
   end. So neither merges while the other works. It waits up to 120 seconds, then ends and has
   written nothing.
2. It reads `check` on the newest `dev`. Unless it succeeded, nothing is merged and nothing joined.
3. It asks the gate about each ready pull request into `dev` that is not from another repository, the
   lowest number first, and reads whether a run tried the head that the gate judged. The first that
   may be merged and whose head no run tried is merged at once, with the code of `approve.ts`: the pull request and `check` on
   `dev` are read again, a comment names this program, the head and the `met:` lines, and the squash
   merge has the head as its condition. One that changed since the gate answered, or whose merge
   GitHub refused, is passed over for the next number. A merge starts a new `check` on `dev`, so after
   it, or when its outcome is not known, nothing more is merged or joined in this run.
4. When nothing was merged, it joins the newest `dev` into the lowest number that needs only that,
   with GitHub's
   [update-branch](https://docs.github.com/en/rest/pulls/pulls#update-a-pull-request-branch) and the
   expected head. It joins none while the head of another ready pull request into `dev` is a merge commit whose
   `check` has not run or still runs, unless this run found that head tried: that join is not to go out of date.
   After the time for judging it joins none.
   One that changed, or that GitHub refused with status 422, is passed over for the next number. It
   joins nothing into a head branch named `main` or `dev`, because the join is a commit on that branch.

**Each head is tried once.** The comment is written before the merge, and a later run that finds it for
the present head writes nothing for that pull request, whatever the gate answers: no comment, no merge
and no join, which would make a new head to try. So a merge that GitHub refused, one whose outcome is
not known and a run stopped between the two leave one comment, and hold back no other pull request. Each
later run in which the gate gives an answer for that head says `wait`, that an earlier run tried it and
that a Coordinator looks. The Coordinator merges it by hand, pushes a new head or joins `dev` into it,
which is tried anew, or deletes the comment, after which the same head is.

Only a comment by the program's own account or by one that GitHub calls an owner, member or collaborator
of the repository counts, and `gh` hands over only who wrote those with the program's words, so other
comments hold nothing back, however many or long. The comment is known by its first line and by the words
that name the head. An edit that leaves both changes nothing; one that breaks either is as if the comment
were deleted, and one that names another head there marks that head as tried instead. When the comments
cannot be read, nothing is written for that pull request.

**It ends** within 15 minutes. `git` has 30 seconds, each call of `gh` 60 and each run of the gate 120.
After 8 minutes no further pull request is judged; each of the rest gets a line that says so. After
15 minutes the run stops where it is. At its end, or on SIGTERM, SIGINT or SIGHUP, it kills the
processes it started. A gate that is killed can leave its directory `system-gate-objects-*` in the
temporary directory.

## Try it

Run it without `--merge` beside a Coordinator and compare each line with what they do. It takes no
lock then and harms no other run. The operator turns `--merge` on only when both hold: ten decisions matched, and step 6, ADR-0010 and
the list of the gate name this program.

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
To merge, [once that is allowed](#try-it), add `--merge` before the checkout in `ExecStart` and reload.

**Stop it:** `systemctl --user disable --now system-merge.timer`, then
`systemctl --user stop system-merge.service` for a run that still goes. One that is stopped during a
merge or a join names the pull request in its last line; look at that one. To stop it for one pull request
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
  and the next run reads GitHub anew: it leaves a head that was tried, and joins one that still needs it.
- Pull requests before the newest 1000 open ones.
- A merge made in another way: the lock holds only this program and `approve.ts`, on one machine.

## What it leaves to a Coordinator

[Step 6](../../.agents/skills/orchestration/SKILL.md#6-merge) asks more around a merge than this program
does. The change that names it there is to say who does each:

- telling the operator after the merge, with the link, and what two Accounts read when the gate's `met:`
  line asks for that;
- listing the pull requests merged without a review, of at most 20 lines, and ending that trial after the
  20th or by its faults: the gate goes on answering `merge` for them, and this program goes on merging them;
- telling the operator when two pull requests that were each green make `dev` red, and following the note
  in `coordinator.md` that CI is then to test the join with the newest `dev` before every merge. This
  program reads no notes, and merges on a run that the gate says still covers the join;
- writing down, as work of its own, a fault that a review lists as older than the change: the gate does
  not count it, so this program merges and tells nobody of it.

The same change names the program in the sentence of [AGENTS.md](../../AGENTS.md#boundaries) on who merges
into `dev`, and in the table of what is approved in
[component boundaries](../../docs/architecture/component-boundaries.md#who-may-grant-an-approval).

## Tests

`tests/merge.test.ts` runs the command as a child process against a stand-in `gh` and a stand-in gate,
with a checkout in a temporary directory; two tests run the real entry with the real gate, one of them
to a line that makes a join. No test calls GitHub. The lock is tested beside the real `approve.ts`.
