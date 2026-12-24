---
name: orchestration
description: Use when coordinating work through System - deciding whether to submit a Work, writing its Task, following it, reading its result, asking for a review or a repair, merging into dev, and handing over to another session. Orders the Coordinator's steps and names the document that owns each one.
---

# Orchestration

The loop of a Coordinator, from an intent to a merged pull request. Each step names
where its rule lives. [AGENTS.md](../../../AGENTS.md) wins where this skill
disagrees.

## 1. Take over

Read the [project's notes](../../../docs/operations/coordinator-notes.md), then
the live state, which wins over the notes: `system status` has the Host, the Works and
the open pull requests in [one answer](../../../packages/api/README.md#the-status).
The whole list of Works, `system work list`,
[comes in pages](../../../packages/api/README.md#lists-in-pages). The [MCP tools](../../../packages/mcp/README.md) offer the
same operations. **Not connected** means no Host answers: say so, and never submit a
Work again to find out.

Done when you can name each Work in flight, each pull request and what it waits for.

## 2. Choose who does it

| The work is | Goes to |
| --- | --- |
| A change to the code or documents of an approved repository | A `development` Work |
| A question for sources on the web | A `research` Work; asked again and again, a [Schedule](../research/schedules.md) |
| A question for a repository's own files | An `investigate` Work |
| A report written elsewhere, to be checked | An `attest` Work |
| Research results to sort into findings; its Task can go to outside websites | A `sort` Work |
| Whether a running system keeps its written limits | An `engineering` Work |
| Ideas or a choice between candidates | A `brainstorm` Work |
| The pull request of a Work, to be read by a Worker that did not write it | A `review` Work |

Outside a Work, every kind of work with a fitting Workflow goes to System as a Work,
a repair too: you write the Task, prove the result and ask the operator for the approvals
that are theirs. A Worker carrying a Task does the work itself, inside that Work.
Work with sensitive data is not given to System in the Development phase
([the limit](../../../docs/decisions/ADR-0009-development-phase.md#decision)).
What you do to carry this loop is not such work: reading the live state, a diff or a
file to write a Task or prove a result, running tests and breaking code in a scratch
worktree to prove a result,
[clearing a conflict with `dev`](../../../docs/operations/work-and-clients.md#clear-a-conflict-with-dev),
commenting on a pull request, and answering the operator.
These stay by hand, because no Work can do them yet:

- merging ([step 6](#6-merge)), a release and any step on the installed Host ([`release`](../release/SKILL.md), [setup guide](../../../docs/operations/setup.md));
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
a change, name the files it will write and compare them with the changes in flight:
two that write the same file run one after the other, the second submitted after the
first is merged. A long document that many changes touch may be shared when each
writes another section of it.

## 3. Write the Task and submit once

A wish in the operator's own words goes through the
[`intent`](../../../packages/mcp/skills/intent/SKILL.md) skill, which asks only what they
alone can decide and compares the Task with their words before it is submitted.
Follow [Write a Task](../../../docs/operations/work-and-clients.md#write-a-task) and
[Submit once](../../../docs/operations/work-and-clients.md#submit-once). Read the
Task as the Worker will: it has the Task, the Memory and its checkout, and a website
Worker has only the first two. Note the Work ID in `HANDOFF.md`.

## 4. Follow it

Read `system work show --work <id>` and act by
[what the record says](../../../docs/operations/work-and-clients.md#reopen-and-decide).
A failed Work can hold a [change worth keeping](../../../docs/operations/work-and-clients.md#read-a-failed-workers-change).
When a Work fails, find the cause from its record first, then correct the Task or the
cause and submit again. An Account that was unavailable or a Host that stopped is not
a failure of the Task. After two failures of the same Task for the same cause, stop
submitting it, record the cause in `HANDOFF.md` and tell the operator with a
recommendation, which can be to do the work by hand.

## 5. Prove the result

A Worker's report and a passing Check are not acceptance.

1. Read the diff against each acceptance criterion.
2. Submit a [`review`](../../../docs/operations/work-and-clients.md#ask-for-a-review)
   Work, which another Account carries, and read it.
3. Break the code yourself only for a new test that no review says it broke, and see
   the test go red ([`lean.md`](../test/lean.md), [`verify`](../verify/SKILL.md)).
4. For what is wrong, wait for every review of the head, then submit one repair Task
   that names the Work and holds every finding to repair.
   A pull request gets at most two repairs of review findings; a join with `dev` or a
   new run of CI is not a repair. When the review after the second still names an important finding, cut
   the change, write the Task anew or ask the operator. A repair goes to the Account
   that wrote the change where that is possible, because every Account that wrote a
   part is lost as a reviewer.
5. Submit new `review` Works of the new head. Only when as many reviews, by as many
   Accounts, as [step 6](#6-merge) asks for the present change have each read an earlier
   head whole, their `context` names the last head that all of them covered and the
   earlier findings, so that they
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
meets every condition below is merged without asking, whatever its size and also
when it changes a skill or another document that steers people or Workers. Tell
the operator afterwards, with the link. The conditions are:

- CI passes on its exact head: every check that ran, not only the required one, and
  at least the Check ran;
- that CI run, which tests the merge with the `dev` of its moment, still covers the
  join: `dev` has since received no change to a package that the pull request changes
  too, nor to what all packages share (the root `package.json`, `pnpm-lock.yaml`,
  `pnpm-workspace.yaml`, `tsconfig.json`, `.nvmrc`, `scripts/`, `.github/`). Otherwise
  (the gate says [how to read which commit of `dev` the run tested](../../../packages/gate/README.md#the-commit-of-dev-that-check-tested))
  join the newest `dev` into its branch once it is the next to merge:
  `gh api -X PUT repos/<owner>/<repository>/pulls/<number>/update-branch -f expected_head_sha=<head>`
  adds a merge commit, on which CI runs and for which earlier reviews count as below.
  Wait while a repair Work of it runs or has still to push: that push would be refused.
  Join before asking the operator to approve a head. A conflict is
  [cleared by hand](../../../docs/operations/work-and-clients.md#clear-a-conflict-with-dev)
  and needs a new review. Never close and reopen, rebase or force-push for a run, nor
  push to `dev` or `main`. Running a finished run again does not help: it
  [tests the same commit](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs),
  the old join;
- it has an [independent review](#5-prove-the-result) of that exact head: a `review`
  Work carried by another Account than the one that wrote the change. A change of
  more than 200 lines added or deleted outside tests and documents needs two such
  reviews of its exact head, by two different Accounts that wrote none of it; another
  provider than the first review's is preferred when one is free, and nobody waits
  for it. A review of an earlier
  commit counts for the head when only merges of `dev` came after it that git makes
  without a conflict and that nobody edited
  ([gate](../../../packages/gate/README.md#what-it-reads)). For a pull request that no
  Work owns, which can have no `review` Work, an `investigate` Work that read that exact
  head counts as a review when the Account that carried it wrote no part of the change.
  The Host does not bar the writers from it, so look up that Account. Its Task asks for
  the [fixed line](../../../packages/work/README.md#review), the Coordinator posts its
  text on the pull request, and all else here about reviews holds for it;
- no review that counts for the head names an important finding. A repair and a new
  review close one, never the Coordinator's own answer; a disputed one goes to the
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
join with the newest `dev` before every merge.

Always asked, whatever the size:

- logins or credentials;
- permissions, this rule included wherever it is written;
- CI, the Check, or the code that runs or contains the Check;
- a new dependency, a raised version, or an install script allowed to run;
- a test deleted, skipped, loosened, or isolated so that it hides the machine;
- every release and every step on the installed Host;
- a pull request of the
  [findings loop](../../../docs/decisions/ADR-0003-host-and-caller.md#the-findings-loop)
  while that grant says it waits for the operator.

In doubt, ask. Without a recorded standing yes, every merge is asked. Ask once for
the batch. When the batch goes to the Host, use [`release`](../release/SKILL.md)
from its first step, so that the operator is asked once.
[Record the answer](../../../docs/operations/work-and-clients.md#record-an-operators-answer)
when it is given, and read there what a refusal holds.

## 7. Hand over

Write the [project's notes](../../../docs/operations/coordinator-notes.md) at the
moments they name, and each answer of the operator
[where it is recorded](../../../docs/operations/work-and-clients.md#record-an-operators-answer).
Tell the operator what changed for them and what needs their decision,
each decision once, with your recommendation. A correction that was needed twice goes
into the repository by a pull request.

Done when a new session could continue from the notes alone.
