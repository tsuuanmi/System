---
name: orchestration
description: Use when coordinating work through System - deciding whether to submit a Work, writing its Task, following it, reading its result, asking for a review or a repair, merging into dev, and handing over to another session.
---

# Orchestration

Read the skill [`system`](../../../packages/mcp/skills/system/SKILL.md) first; this one adds what is particular to this
repository.

## 1. Take over

Read the [notes](../../../packages/mcp/skills/system/SKILL.md#first-the-projects-notes);
[when a takeover is complete](../../../docs/operations/submit-and-follow.md#reopen-a-work).

## 2. Choose who does it

A change to an approved repository is a `development` Work, a case of a running system `operations`, the pull request of a
Work `review`; [the rest](../../../packages/mcp/skills/system/SKILL.md#look-something-up).

All work with a fitting Workflow goes to System, a repair too, but for work with sensitive data
([the limit](../../../docs/architecture/development-phase.md#what-is-on-and-off)). By hand you do only:

- what carries this loop: reading, one aimed test in a scratch worktree, comments, answers,
  [clearing a conflict with `dev`](../../../docs/operations/work-and-clients.md#clear-a-conflict-with-dev);
- a merge that the merge program does not make ([step 6](#6-merge)), a [release](../release/SKILL.md) and any step on the
  installed Host;
- signing a real Account in or out, changing its settings, or a trial on one that the operator must allow;
- work with no fitting Workflow: note the gap in `HANDOFF.md`;
- a fix for a defect in System that stops the kind of Work which would carry it, and what the operator agrees to after
  [repeated failure](#4-follow-it): the pull request says so.

Split a Task only for a [stated reason](../../../docs/requirements/philosophy.md#whole-tasks-first). Keep no more changes in
flight than are being reviewed. Every change meets
[Before a Task is submitted](../../../packages/mcp/skills/intent/SKILL.md#before-a-task-is-submitted).

At most 6 pull requests to `dev` are open that wait for a review, a repair or the merge. At the cap, submit no new Work that
opens one. A fix for a red `dev`, for a Host that stops or loses Works, or for a security fault is free of the cap. Not counted
are a pull request that is only read and never merged, and a parked one: a draft listed as parked under `## Merge order` of
`HANDOFF.md`, with no review or repair running. Taking it up again needs a free place.

## 3. Write the Task and submit once

As `system` says from [Write the Task](../../../packages/mcp/skills/system/SKILL.md#write-the-task) on. The Worker has only the
Task, the Memory and a checkout; a website Worker no checkout.

## 4. Follow it

Act by [what the record says](../../../docs/operations/submit-and-follow.md#reopen-a-work); after a failure
[find the cause first](../../../docs/operations/after-a-failure.md). After two failures of a Task for the same cause, stop
submitting it, record the cause in `HANDOFF.md` and give the operator a recommendation; an unavailable Account or a stopped Host
does not count.

## 5. Prove the result

Follow [Prove the result](../../../docs/operations/work-and-clients.md#prove-the-result). Beyond its steps:

- What the table of cases lacks goes into the repair. Every Account that wrote a part is lost as a reviewer, so a repair waits,
  where possible, for the Account that wrote the change.
- A pull request gets at most two repairs of review findings, those inside the Work counted. A join with `dev`, a new run of
  CI and a commit that only adds a test or changes wording are none, but read such a commit.
- When the review after the second still names an important finding, cut the change, write the Task anew or ask the operator.

Done when each criterion has evidence you opened, each important finding is closed and each minor one repaired or answered.

## 6. Merge

**The [gate](../../../packages/gate/README.md) holds the conditions** and prints each one that is missing or asked;
[what its lines leave out](../../../packages/gate/docs/conditions.md). Where `coordinator.md` records the operator's standing
yes, a pull request for which it answers `merge`, and which nothing below holds back, is merged without asking: by you
([steps](../../../docs/operations/work-and-clients.md#from-a-work-to-dev)) or, once the operator turned it on, by the
[merge program](../../../packages/merge/README.md). So is, by you, one that no Work owns when the gate prints only its
missing review, no `ask:`, and [an `investigate` Work](../../../packages/gate/docs/what-it-cannot-tell.md#reviews) stands for it
and names nothing to ask. Without that yes every merge is asked. You judge
[what the gate cannot tell](../../../packages/gate/docs/what-it-cannot-tell.md).

**An important finding** is closed by a repair and a new review, never by your own answer. A disputed one goes to the operator.

**The label [`hold`](../../../packages/merge/docs/drafts-and-hold.md#the-label-hold)** keeps a pull request from the program,
which judges drafts too, read or not. Put it on first, on a draft while its Work still runs, for:

- a known fault, or something still to be asked;
- a correction noted in `HANDOFF.md`: nobody merges, asked or not, until the head holds it and was reviewed, or the operator
  withdraws it;
- a place in the merge order, a group or a wait for a release, and a parked one;
- one of the [findings loop](../../../docs/architecture/findings-loop.md), until you read it.

<<<<<<< HEAD
**Ask also when the gate does not**, in doubt too:

- a change of how a login is obtained, stored, read, sent, renewed, shown or hidden, of a permission or a sandbox, of this
  rule, of what keeps a reviewer independent, or of CI, that neither the gate nor a review named;
- a test deleted, skipped, loosened, a changed time limit included, or isolated so that it hides the machine, that neither named;
=======
- CI passes on its exact head: every check that ran, not only the required one, and
  at least the Check ran;
- that CI run, which tests the merge with the `dev` of its moment, still covers the
  join: `dev` has since received no change to a package that the pull request changes
  too, nor to what all packages share (the root `package.json`, `pnpm-lock.yaml`,
  `pnpm-workspace.yaml`, `tsconfig.json`, `biome.json`, `.nvmrc`, `scripts/`, `.github/`). Otherwise
  (the gate says [how to read which commit of `dev` the run tested](../../../packages/gate/docs/conditions.md#the-commit-of-dev-that-check-tested))
  join the newest `dev` into its branch once it is the next to merge:
  `gh api -X PUT repos/<owner>/<repository>/pulls/<number>/update-branch -f expected_head_sha=<head>`
  adds a merge commit, on which CI runs and for which earlier reviews count as below.
  Wait while its `development` Work or a repair Work of it runs or has still to push: that push
  would be refused.
  Join before asking the operator to approve a head. A conflict is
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
    or permissions that the [gate lists](../../../packages/gate/src/rule.ts), or of a script it
    lists as run by neither CI nor `pnpm check` needs clean reviews of the exact head by two
    such Accounts, whatever its size. One pair serves all of these. For a login neither line
    may name `credentials`, and a line of a `review` before version 8 does not count. For
    permissions neither line may name `permissions`.
  - A test file with fewer tests or assertions, as when they moved to another file, needs
    one clean review of the exact head that names no test deleted, skipped, loosened or
    isolated, whatever the size; for this lower count alone, it may name a deleted test that the
    exception under "Always asked" below excepts. So does a new line that names a skip, todo,
    only or guard and does not begin with a call that skips or isolates, such as `test.skip(`:
    the review counts what [`review.yml`](../../../packages/work/workflows/review.yml) says, and
    one before version 8, which does not say it, does not count for such a line.
  - What judges Research or Operations, or a skill, as the
    [gate lists](../../../packages/gate/src/rule.ts) them, needs one clean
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
  without a conflict and that nobody edited. For a pull request that no
  Work owns, which can have no `review` Work, an `investigate` Work that read that exact
  head counts as a review when the Account that carried it wrote no part of the change.
  The Host does not bar the writers from it, so look up that Account. Its Task asks for
  the [fixed line](../../../packages/work/workflows/review.yml), the Coordinator posts its
  text on the pull request, and all else here about reviews holds for it;
- no `review` Work of it still runs, whatever head it reads, and the `development` Work that opened it has ended;
- no repair Work of it runs or has still to push its commit. One whose push failed has still to
  push it while the [gate](../../../packages/gate/README.md) names it, and no timer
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
- this rule wherever it is written, and what keeps a reviewer independent;
- CI, every file of `scripts/` but those the gate lists as run by neither CI nor
  `pnpm check`, and what says which commands `pnpm check` runs;
- a new dependency, a raised version, an install script allowed to run, or a change of `.npmrc` or
  `.pnpmfile.*`;
- a test deleted, skipped, loosened, a changed time limit included, or isolated so that
  it hides the machine, also in a small change of tests only. A new line that begins with a
  call such as `test.skip(` is always one of these; a lower count, or another line that names
  a skip, is none once a review says so, as above. Every other deleted, skipped, loosened or
  isolated test is asked, also in the same pull request as an excepted one. Excepted, though
  [the gate cannot tell](../../../packages/gate/docs/what-it-cannot-tell.md#the-operator-and-the-order-of-work),
  is a deleted test for which all of these hold:
  - the operator's answer that approves deleting its feature is recorded, in the project's
    notes or on the pull request, and named there;
  - the test is about that feature alone;
  - a review that counts for the head names each such test and says that it is about that
    feature alone;
  - the test goes in the same pull request as the feature;
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8
- every release and every step on the installed Host;
- one of the findings loop while its grant says that it waits for the operator.

**Not asked, though the gate asks,** is a deleted test when the operator's recorded answer approves deleting its feature and is
named on the pull request, the test is about that feature alone and goes with it, and a review that counts names the test and
says so.

**The order.** Ready pull requests that change the same package stand in `HANDOFF.md` under `## Merge order`, smallest first
unless one waits for another. Only the first joins `dev` or runs CI again. Two to four may
[share one run](../../../docs/operations/work-and-clients.md#share-one-run-of-ci).

**After each merge** read the run of `check` on `dev`:

- While it goes, merge only what changes other packages than the merges not yet proven, and nothing that all packages share.
- While it is red, merge only its repair or revert. A release waits for a green one.
- When two pull requests that were each green are red together, even once, tell the operator, and write in `coordinator.md`
  that CI tests the join with the newest `dev` before every merge. The program reads no notes: put `hold` on every pull
  request, and take it off one at a time once CI tested that join.

Tell the operator what was merged, by the program too, with the link, and whether it touched logins, permissions, the code of
the Check, or a skill, or moved tests. Ask once for a batch; one that goes to the Host starts with [`release`](../release/SKILL.md).
[Record the answer](../../../docs/operations/work-and-clients.md#record-an-operators-answer).

## 7. Hand over

Write the notes, so that a new session could continue from them alone, and tell the operator what
[a handover](../../../docs/operations/submit-and-follow.md#reopen-a-work) tells. A correction needed twice goes into the repository by a pull
request.
