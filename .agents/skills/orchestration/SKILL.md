---
name: orchestration
description: Use when coordinating work through System - deciding whether to submit a Work, writing its Task, following it, reading its result, asking for a review or a repair, merging into dev, and handing over to another session.
---

# Orchestration

Read the skill [`system`](../../../packages/mcp/skills/system/SKILL.md) first; this one adds what is particular to this
repository.

## 1. Take over

[When a takeover is complete](../../../docs/operations/submit-and-follow.md#reopen-a-work).

## 2. Choose who does it

All work with a fitting Workflow goes to System, a repair too, but for work with sensitive data
([the limit](../../../docs/architecture/development-phase.md#what-is-on-and-off)). By hand you do only:

- what carries this loop: reading, one aimed test in a scratch worktree, comments, answers,
  [clearing a conflict with `dev`](../../../docs/operations/work-and-clients.md#clear-a-conflict-with-dev);
- a merge that the merge program does not make ([step 6](#6-merge)), a [release](../release/SKILL.md) and any step on the
  installed Host;
- signing a real Account in or out, changing its settings, or a trial on one that the operator must allow;
- work with no fitting Workflow: note the gap in `handoff.md`;
- a fix for a defect in System that stops the kind of Work which would carry it, and what the operator agrees to after
  [repeated failure](#4-follow-it): the pull request says so.

Split a Task only for a [stated reason](../../../docs/requirements/requirements.md#whole-tasks-first). Keep no more changes in
flight than are being reviewed. Every change meets
[Before a Task is submitted](../../../packages/mcp/skills/intent/SKILL.md#before-a-task-is-submitted).

At most 6 pull requests to `dev` are open that wait for a review, a repair or the merge. At the cap, submit no new Work that
opens one. A fix for a red `dev`, for a Host that stops or loses Works, or for a security fault is free of the cap. Not counted
are a pull request that is only read and never merged, and a parked one: a draft listed as parked under `## Merge order` of
`handoff.md`, with no review or repair running. Taking it up again needs a free place.

## 3. Submit once

As `system` says from [Write the Task](../../../packages/mcp/skills/system/SKILL.md#write-the-task) on. Name the `item`
or the `topic` [it is for](../../../docs/operations/submit-and-follow.md#what-it-is-for).

## 4. Follow it

After a failure [find the cause first](../../../docs/operations/after-a-failure.md). After two failures of a Task for the same cause, stop
submitting it, record the cause in `handoff.md` and give the operator a recommendation; an unavailable Account or a stopped Host
does not count.

## 5. Prove the result

Beyond the steps of [Prove the result](../../../docs/operations/work-and-clients.md#prove-the-result):

- Where [the Task says `two`](../../../docs/operations/write-a-task.md#how-many-reviews), submit the second review.
- Whoever wrote the newest change never reviews it. An Account that wrote an older part reviews
  only when none that wrote nothing can, now or once it is idle. So a repair waits, where possible, for the Account that
  wrote the change. A repair that takes over a change another one left makes both Accounts its writers. A clean join with
  `dev` loses no reviewer. After a join in which a conflict was cleared or a file changed, or a commit that names no Attempt,
  every writer is lost as a reviewer until a later commit that names an Attempt changes something.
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
- a correction noted in `handoff.md`: nobody merges, asked or not, until the head holds it and was reviewed, or the operator
  withdraws it;
- a place in the merge order, a group or a wait for a release, and a parked one;
- one of the [findings loop](../../../docs/architecture/authority.md#the-findings-loop) while the loop's drafts are held, until you read it.

**Ask also when the gate does not**, in doubt too:

- a change of how a login is obtained, stored, read, sent, renewed, shown or hidden, of a permission or a sandbox, of this
  rule, of what keeps a reviewer independent, or of CI, that neither the gate nor a review named;
- a test deleted, skipped, loosened, a changed time limit included, or isolated so that it hides the machine, that neither named;
- every release and every step on the installed Host;
- one of the findings loop while its grant says that it waits for the operator.

**Not asked, though the gate asks,** is a deleted test when the operator's recorded answer approves deleting its feature and is
named on the pull request, the test is about that feature alone and goes with it, and a review that counts names the test and
says so.

**The order.** Ready pull requests that change the same package stand in `handoff.md` under `## Merge order`, smallest first
unless one waits for another. Only the first joins `dev` or
[runs CI](../../../docs/operations/work-and-clients.md#start-ci) again. Two to four may
[share one run](../../../docs/operations/work-and-clients.md#share-one-run-of-ci).

**After each merge** read the run of `check` on `dev`:

- While it goes, merge only what changes other packages than the merges not yet proven, and nothing that all packages share.
- While it is red, merge only its repair or revert. A release waits for a green one.
- When two pull requests that were each green are red together, even once, tell the operator, and write in `coordinator.md`
  that CI tests the join with the newest `dev` before every merge. The program reads no notes: put `hold` on every pull
  request, [start CI](../../../docs/operations/work-and-clients.md#start-ci) on one at a time, and take it off
  once CI tested that join.

Tell the operator what was merged, by the program too, with the link, and whether it touched logins, permissions, the code of
the Check, or a skill, or moved tests. Ask once for a batch; one that goes to the Host starts with [`release`](../release/SKILL.md).

## 7. Hand over

Write the notes, so that a new session could continue from them alone, and tell the operator what
[a handover](../../../docs/operations/submit-and-follow.md#reopen-a-work) tells.
