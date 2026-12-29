---
name: orchestration
description: Use when coordinating work through System - deciding whether to submit a Work, writing its Task, following it, reading its result, asking for a review or a repair, merging into dev, and handing over to another session. Orders the Coordinator's steps and names the document that owns each one.
---

# Orchestration

Read the skill [`system`](../../../packages/mcp/skills/system/SKILL.md) first: it holds what is common to every
project. This skill holds what is particular to this repository.

The loop of a Coordinator, from an intent to a merged pull request. Each step names
where its rule lives. [AGENTS.md](../../../AGENTS.md) wins where this skill
disagrees.

## 1. Take over

As `system` says in [First, the project's notes](../../../packages/mcp/skills/system/SKILL.md#first-the-projects-notes).
The live state wins over the notes.
When a takeover is complete is in [Reopen and decide](../../../docs/operations/work-and-clients.md#reopen-and-decide).

## 2. Choose who does it

Which Workflow takes which work is in the instructions of the `system` MCP server and in
[Look something up](../../../packages/mcp/skills/system/SKILL.md#look-something-up).
Without the MCP server, for what `system` does not list: a change to an approved repository is
a `development` Work, whether a running system keeps its written limits `engineering`, research
results to sort `sort`, the pull request of a Work `review`.

Outside a Work, every kind of work with a fitting Workflow goes to System as a Work,
a repair too: you write the Task, prove the result and ask the operator for the approvals
that are theirs.
Work with sensitive data is not given to System in the Development phase
([the limit](../../../docs/decisions/ADR-0009-development-phase.md#decision)).
What you do to carry this loop is not such work: reading the live state, a diff or a
file to write a Task or prove a result, running one aimed test in a scratch
worktree to prove a result,
[clearing a conflict with `dev`](../../../docs/operations/work-and-clients.md#clear-a-conflict-with-dev),
commenting on a pull request, and answering the operator.
These stay by hand, because no Work can do them yet:

- a merge that the merge program does not make ([step 6](#6-merge)), a release and any step on the installed Host ([`release`](../release/SKILL.md), [setup guide](../../../docs/operations/setup.md));
- signing a real Account in or out, changing its settings, or a trial on a real
  Account that the operator must allow.

Other work with no fitting Workflow is also done by hand: write the gap down in
`HANDOFF.md`, so that a Workflow can be added when the same gap is met twice.

A fix for a defect in System that stops the kind of Work which would carry the fix
may also be made by hand, even if other Works still run, and so may work the operator
agrees to after [repeated failure](#4-follow-it). Its pull request, if any, says so.

One Worker carries a whole Task. Split it only for a
[stated reason](../../../docs/requirements/philosophy.md#whole-tasks-first), and
keep no more changes in flight than are being reviewed.

At most 6 pull requests to `dev` are open that wait for a review, a repair or the
merge. At the cap, finish those first and submit no new Work that opens one; Works
already running end normally. A fix for a red `dev`, for a Host that stops or loses
Works, or for a security fault is free of the cap. Not counted are a pull request that
is only read and never merged, and a parked one: a draft listed as parked under
`## Merge order` of the project's `HANDOFF.md`, with no review and no repair running.
Taking a parked one up needs a free place.

Before submitting
a change, follow [Before a Task is submitted](../../../packages/mcp/skills/intent/SKILL.md#before-a-task-is-submitted).

## 3. Write the Task and submit once

As `system` says in [Write the Task](../../../packages/mcp/skills/system/SKILL.md#write-the-task) and
[Submit once, then follow the ID](../../../packages/mcp/skills/system/SKILL.md#submit-once-then-follow-the-id).
Read the Task as the Worker will: it has the Task, the Memory and its checkout, and a website
Worker has only the first two, or, as a reader of a `diff-review`, the Task and the diff.

## 4. Follow it

Act by [what the record says](../../../docs/operations/work-and-clients.md#reopen-and-decide), and after a failure
[find the cause first](../../../docs/operations/work-and-clients.md#after-a-failure). An Account that was unavailable or a Host that stopped is not
a failure of the Task. After two failures of the same Task for the same cause, stop
submitting it, record the cause in `HANDOFF.md` and tell the operator with a
recommendation, which can be to do the work by hand.

## 5. Prove the result

A Worker's report and a passing Check are not acceptance.

1. Read the diff against each acceptance criterion, and the rows of the table of cases
   in its evidence. What the table lacks goes into the repair.
2. Read the review that the `development` Work had by itself. The Host opened the pull
   request, had it read by an Account that wrote none of it, and gave important
   findings back to the writer, at most twice
   ([what a Work does by itself](../../../docs/operations/work-and-clients.md#from-a-work-to-dev)).
   Submit no review and no repair while that Work runs. Submit a
   [`review`](../../../docs/operations/work-and-clients.md#ask-for-a-review) Work, which
   another Account carries, for what is left, unless [step 6](#6-merge) asks for none: the
   second review of a large change, and a head that a `repairs` Work, a human commit or a
   join made. Read the whole text of each: the comment on the pull request only counts the
   findings and shows the important ones of the newest head.
3. For what is still wrong, such as an important finding of the second review or one
   that CI showed, wait for every review of the head, then submit one repair Task
   that names the Work and which findings of which review to repair: the Worker is given the review texts.
   A pull request gets at most two repairs of review findings, those inside the Work
   counted; a join with `dev`, a
   new run of CI and a commit that only adds a test or changes wording are not repairs, but
   such a commit is still read and CI is green on it. When the review after the second still names an important finding, as the
   reason of a Work that ended `failed` for it says, cut
   the change, write the Task anew or ask the operator. A repair waits for the Account
   that wrote the change where that is possible, because every Account that wrote a
   part is lost as a reviewer.
4. Submit as many new `review` Works of the new head as [step 6](#6-merge) still asks for:
   each goes to a free regular Account that has not read that head, else to one that has, which the gate
   counts once; a stand-by takes it only when no regular one can ([routing](../../../packages/work/README.md#routing)).
   Only when as many Accounts as it asks for have each read an earlier head whole, and
   at most 200 lines outside tests and documents came after it, without the merges of
   `dev` that git makes alone, their `context` names the last head that all of them
   covered and the earlier findings, so that they
   [read the repair](../../../docs/operations/work-and-clients.md#ask-for-a-review).
   A review that is still missing gets no such head and reads the whole change.

Do not run the whole Check: the Host ran it on the candidate, and CI runs it on the
pull request.

Done when each criterion has evidence you opened, each important finding is closed
as [step 6](#6-merge) says and each minor finding is repaired or answered on the
pull request.

## 6. Merge

Follow [From a Work to `dev`](../../../docs/operations/work-and-clients.md#from-a-work-to-dev).
For a pull request that conflicts with `dev`,
[clear the conflict](../../../docs/operations/work-and-clients.md#clear-a-conflict-with-dev).
Where `coordinator.md` records the operator's standing yes, a pull request that
meets every condition below is merged without asking, by you or, once the operator turned
it on, by the [merge program](../../../packages/merge/README.md), whatever its size and also
when it changes a skill or another document that steers people or Workers. Tell
the operator afterwards, with the link, also of what the program merged.

**The ready mark gives a pull request to the program**, which merges it when its gate
answers `merge`, whatever was pushed since. Mark it (`gh pr ready <number>`) only when you
read the change, no noted correction holds it and nothing is still to be asked that the
[gate cannot tell](../../../packages/gate/README.md#what-it-cannot-tell). Make it a draft
again (`gh pr ready --undo <number>`) before a repair and to take it back. Keep as a draft
one that waits in the merge order or for a release, and each member of a group until its
own merge. With you stay what the operator is told, the list of the trial, a fault to write
down as work of its own, and a red `dev`.

When you merge by hand, mark the draft ready first: GitHub refuses to merge a draft. Delete the
branch only after `gh pr view <number> --json state` says `MERGED`: without its branch an open
pull request is closed. When GitHub refused the merge, make the pull request a draft again, so
that the program does not join `dev` into a member of a group.

The conditions are:

- CI passes on its exact head: every check that ran, not only the required one, and
  at least the Check ran;
- that CI run, which tests the merge with the `dev` of its moment, still covers the
  join: `dev` has since received no change to a package that the pull request changes
  too, nor to what all packages share (the root `package.json`, `pnpm-lock.yaml`,
  `pnpm-workspace.yaml`, `tsconfig.json`, `biome.json`, `.nvmrc`, `scripts/`, `.github/`). Otherwise
  (the gate says [how to read which commit of `dev` the run tested](../../../packages/gate/README.md#the-commit-of-dev-that-check-tested))
  join the newest `dev` into its branch once it is the next to merge:
  `gh api -X PUT repos/<owner>/<repository>/pulls/<number>/update-branch -f expected_head_sha=<head>`
  adds a merge commit, on which CI runs and for which earlier reviews count as below.
  Wait while its `development` Work or a repair Work of it runs or has still to push: that push
  would be refused.
  Join before asking the operator to approve a head, unless they press the button of the
  dashboard, which [passes over an older `dev`](../../../packages/ui/README.md#what-a-merge-needs):
  a join would end an approval that waits there. A conflict is
  [cleared by hand](../../../docs/operations/work-and-clients.md#clear-a-conflict-with-dev)
  and makes a new head to review. Never close and reopen, rebase or force-push for a run, nor
  push to `dev` or `main`. Running a finished run again does not help: it
  [tests the same commit](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs),
  the old join;
- it has an [independent review](#5-prove-the-result) of that exact head: a `review`
  Work, or the review inside a `development` Work, carried by an Account that wrote none of the change. Lines below are those added
  or deleted outside tests and documents:
  - More than 200 lines need two whole readings in all, by two such Accounts, and one of
    the reviews reads the exact head. A whole reading of an earlier head counts while at
    most 200 lines came after that head, without the merges of `dev` that git makes alone.
    When two count, the review of the exact head is by either of them or another such
    Account, and may read only the repair.
  - A change of code that runs or contains the Check, of a file or part of logins
    or permissions that the [gate lists](../../../packages/gate/README.md#listed-files-and-parts), or of a script it
    lists as run by neither CI nor `pnpm check` needs clean reviews of the exact head by two
    such Accounts, whatever its size. One pair serves all of these. For a login neither line
    may name `credentials`, and a line of a `review` before version 8 does not count. For
    permissions neither line may name `permissions`.
  - A test file with fewer tests or assertions, as when they moved to another file, needs
    one clean review of the exact head that names no test deleted, skipped, loosened or
    isolated, whatever the size. So does a new line that names a skip, todo, only or guard and
    does not begin with a call that skips or isolates, such as `test.skip(`: the review
    counts what [`review.yml`](../../../packages/work/workflows/review.yml) says, and one
    before version 8, which does not say it, does not count for such a line.
  - What judges Research or Engineering, or a skill, as the
    [gate lists](../../../packages/gate/README.md#listed-files-and-parts) them, needs one clean
    review of the exact head, whatever the size. The operator is not asked for this reason.
  - A change of a test file with 0 lines needs one clean review of the exact head.
  - At most 20 lines need no review, as a trial, when the change touches nothing of the
    four points before and nothing always asked. All else here holds. Your own reading of the
    diff is then the only one: look for what the gate does not see, a loosened test, a changed
    time limit, and a login, a permission or a part of this rule in a file it does not list.
    A finding of an earlier review is still closed as below. The trial is the first 20 such pull requests:
    list them in the project's notes. After the 20th, or once the reading of a
    release as a whole finds two or more faults of behaviour from them, they are reviewed again until the operator decides:
    the gate does not know that, so mark none ready before its review.

  For a second review another provider is preferred when one is free, and nobody waits
  for it. A review of an earlier
  commit counts for the head when only merges of `dev` came after it that git makes
  without a conflict and that nobody edited
  ([gate](../../../packages/gate/README.md#what-it-reads)). For a pull request that no
  Work owns, which can have no `review` Work, an `investigate` Work that read that exact
  head counts as a review when the Account that carried it wrote no part of the change.
  The Host does not bar the writers from it, so look up that Account. Its Task asks for
  the [fixed line](../../../packages/work/README.md#review), the Coordinator posts its
  text on the pull request, and all else here about reviews holds for it;
- no `review` Work of it still runs, whatever head it reads, and the `development` Work that opened it has ended;
- no repair Work of it runs or has still to push its commit. One whose push failed has still to
  push it while the [gate](../../../packages/gate/README.md#what-it-reads) names it, and no timer
  does: run `system work publish --work <id>`. When the refusal lasts, submit a new repair, or
  merge by hand, which leaves that commit out;
- no review that counts for the head names an important finding. A repair and a new
  review of its head close one, never the Coordinator's own answer; a disputed one goes to the
  operator. A fault that the review lists as older than the change and not made worse
  by it does not hold the pull request: write it down as work of its own. When reviews
  that count differ on that, it is an important finding;
- when `HANDOFF.md` notes a correction of the operator for it, its head holds the
  correction and that head was reviewed. Until then it is not merged, asked or not.
  A correction the operator withdraws no longer holds the merge;
- it touches nothing that is always asked.

When more than one ready pull request changes the same package, keep one order for
them in the project's `HANDOFF.md`, under `## Merge order`: smallest first, unless one
waits for another. Only the first in line joins `dev` or runs CI again; the next
starts when it is merged or taken out of the line. Pull requests that share no
package need no order.

Two to four ready pull requests may share one CI run as a group; one alone goes by the
conditions above. A group is the exception to one at a time: its members that stand in a
merge order are the first of that line, in its order. Each first meets every condition
above on its own, but for two. One that touches what is always asked has the operator's
yes and meets every other condition. And its own green run need not still cover the
newest `dev`: that is the only `missing:` of the [gate](../../../packages/gate/README.md),
run on each before the first merge, that the group's run replaces.

The group's run tests a branch of the newest `dev` with exactly these heads squashed onto
it, without a conflict, in the order of their merges. Its draft pull request is only for
the run: close it, never merge it. Its body repeats every `Docs-Unchanged` waiver from the
bodies and commit trailers of its members. A red group merges nothing: split it to find
the cause. When the run is green, squash-merge the members one after another in that
order: `dev` gets one commit for each and ends with the tested tree. In a group no merge waits
for the run of `check` on `dev` of the member before, but a red one stops the rest, as
below. When a head or, other than by these merges, `dev` has moved, stop and make the
group's run again from the newest `dev`.

After each merge, read the run of `check` on `dev`. While it still goes, merge only a
pull request that changes other packages than the merges it has not yet proven and
nothing that all packages share; a release waits for the last run. While it is red,
merge nothing but its repair or revert, and release nothing. When it is red because
two pull requests that were each green do not work together, even once, tell the
operator and write in the project's `coordinator.md` that from then on CI tests the
join with the newest `dev` before every merge. The program reads no notes: from then on
mark one pull request at a time ready, once CI tested that join.

Always asked, whatever the size:

- logins or credentials, when a review names them or they are in a file or part the gate
  does not list;
- permissions, the sandbox of a Worker included, when a review names them or they are in a
  file or part the gate does not list;
- this rule wherever it is written, what keeps a reviewer independent, and who may press
  the merge button of the dashboard;
- CI, every file of `scripts/` but those the gate lists as run by neither CI nor
  `pnpm check`, and what says which commands `pnpm check` runs;
- a new dependency, a raised version, an install script allowed to run, or a change of `.npmrc` or
  `.pnpmfile.*`;
- a test deleted, skipped, loosened, a changed time limit included, or isolated so that
  it hides the machine, also in a small change of tests only. A new line that begins with a
  call such as `test.skip(` is always one of these; a lower count, or another line that names
  a skip, is none once a review says so, as above;
- every release and every step on the installed Host;
- a pull request of the
  [findings loop](../../../docs/decisions/ADR-0003-host-and-caller.md#the-findings-loop)
  while that grant says it waits for the operator.

What a review of an earlier head names of these is asked too, also when the reviews of the
head name nothing. A pull request that touches several of the groups above is merged when the
condition of each is met. After the merge, tell the operator which of them it touched: the `met:`
lines of the gate name them.

In doubt, ask. Without a recorded standing yes, every merge is asked. Ask once for
the batch. When the batch goes to the Host, use [`release`](../release/SKILL.md)
from its first step, so that the operator is asked once.
[Record the answer](../../../docs/operations/work-and-clients.md#record-an-operators-answer)
when it is given, and read there what a refusal holds.

## 7. Hand over

Write the notes and record each answer as `system` says, and tell the operator what
[a handover](../../../docs/operations/work-and-clients.md#reopen-and-decide) tells.
A correction that was needed twice goes into the repository by a pull request.

Done when a new session could continue from [the notes](../../../docs/operations/coordinator-notes.md) alone.
