---
summary: What holds for a pass of any Workflow, and the words that measure tasks
---
# What a pass is

<<<<<<< HEAD
**It changes no merge rule**: what a merge needs is in the [gate](../../packages/gate/docs/conditions.md), what a Coordinator judges beyond it in the [orchestration skill](../../.agents/skills/orchestration/SKILL.md#6-merge). The status `succeeded` says that a Work's steps ran, and is never a pass.
=======
**It changes no merge rule**: what a merge needs is in the [orchestration skill](../../.agents/skills/orchestration/SKILL.md#6-merge), what a program reads of it in what the [gate prints](../../packages/gate/README.md#how-it-works). The status `succeeded` says that a Work's steps ran, and is never a pass.
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8

## Rules for every Workflow

1. **One subject.** When it, criteria or environment changes, it is judged again.
2. **Three answers**: pass, fail and no verdict. Missing, unreadable or unmeasured evidence gives no verdict.
3. **Every condition is met.** None makes up for another.
4. **Nobody judges their own result.** A program judges what it can, another Account the rest, or says "cannot tell".
5. **Evidence, not permission.** A `merge` of the gate does not prove that the Operator need not be asked ([who merges](../architecture/work-and-pull-request.md#review-and-merge)). The installed release's rule judges a change, not its own; nothing enforces that.

Today falls short:

- Nothing compares the environment; an earlier run or review can count for a newer head.
- A Check that ran out of time fails, and the gate says `not-yet` for failed and missing evidence alike.
- No program joins the conditions of Research or records its reader's answer.
<<<<<<< HEAD
- [Ordinary documents](../../packages/gate/docs/conditions.md#the-review) can merge without a review, and the change says what the Check runs.

**Program**: a program checks it today. **Reader**: somebody other than the writer is asked. **Not built**: nobody but the writer is, and it holds nothing back until the Operator agrees.

## Research

For `research` and `investigate`. The subject is the hash of the final text.

| Condition | Today |
| --- | --- |
| Every quotation of a `research` is found in its source | Program: [citation check](../../packages/verification/docs/citations.md) |
| The files and lines an `investigate` names hold its quotations and say what it says | Reader: [open them](../operations/work-and-clients.md#prove-the-result) |
| No point of the Task is left out; the conclusion is not "cannot tell" | Reader |
| Each finding names the quotation it rests on | Not built |
| The quotation supports the claim | Reader of another Account; no record of it |
| What the result led to is written down | Coordinator, [afterwards](../operations/ask-for-research.md#afterwards) |

**It allows** the result to be recorded as settled, **not** a change to start from it; the [findings loop](../architecture/findings-loop.md) has its own grant. A `brainstorm` never passes: it proposes.

## Development

The subject is the candidate commit of a Work, then the head of its pull request.

| Condition | Today |
| --- | --- |
| The Check passed on the exact candidate | Program: [no branch without it](../../packages/work/docs/how-a-work-moves.md) |
| CI is green on the head and covers the join with `dev`; no conflict, no open conversation | Program: [gate](../../packages/gate/docs/conditions.md) |
| The review the merge rule asks for is by an Account that wrote none of the change and names no important finding | Reader, then the gate, with [known limits](../../packages/gate/docs/what-it-cannot-tell.md) |
| The head holds each noted correction of the Operator | Reader; the gate cannot tell |
| Each criterion's evidence holds, with its rows of the table of cases: 0 criteria do not hold or cannot be told | Reader: [review](../../packages/work/docs/review.md); the count is not built |
| **Documents:** who follows them does right: no failing command, no sentence against the code, no wrong rule | Reader |
| **Documents:** the documentation check reports no fault | Program: [`docs.py check`](../governance/documentation.md#check-a-change) |
| **Tests:** each new test fails on the code before and passes on the code after | Reader, from the writer's table; for old behaviour, on [broken code](../../.agents/skills/test/SKILL.md#1-baseline) |
| **Tests:** none both passed and failed on one commit | Not built |
| **Review:** it read the exact head and ends with the line a program reads | Program: the [gate](../../packages/gate/docs/conditions.md#the-review), for the head given and the line; not the reading |
| **Review:** a refuted finding is counted | Not built |

**It allows** a merge into `dev` where nothing asks the Operator. **It never allows** a release: the Operator accepts a stable one after 7 days in a row of real use without an open blocker ([rule](stability.md#two-levels)).

**After the merge**, separately: a merged change passes if no important fault it caused is found within 7 days after its merge. Reader, [by hand](../../.agents/project.md#escaped-faults); unchecked, no verdict.

## Operations

The subject is a case at a commit over a window.

| Condition | Today |
| --- | --- |
| Every limit was measured and met, and no command failed. Works of Schedules: [their limits](../../packages/schedule/docs/measure.md) | Program: [table of the case](../../packages/verification/docs/operations.md) |
| The case's commands were found sound before the run | Reader: [merge the case first](../operations/judge-a-running-system.md) |
| The case and its files did not change since the window began; the release that ran is the commit judged; the window is over and long enough, with enough samples; each injected fault that took effect is listed | Not built |

**It says** that this version kept its limits in this window, and **allows** nothing by itself.
=======
- [Small changes](../../.agents/skills/orchestration/SKILL.md#6-merge) can merge without a review, and the change says what the Check runs.
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8

## Words of measuring

- A **task**: a first request with all its repairs, even five. A [Task](../../GLOSSARY.md) is one request.
- **Done the first time**: a merged task whose first Check passed and whose first review named no important finding. Failed Check: not done. Passed, unreviewed: no verdict.
- **Passed after the merge**: no important fault that a merged change caused is found within 7 days after its merge. A reader looks, [by hand](../../.agents/project.md#escaped-faults); unchecked, no verdict.
