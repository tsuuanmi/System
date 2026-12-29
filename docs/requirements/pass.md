---
summary: What a pass is for each kind of work, who confirms it today, and two words used in measuring
related: ["[[docs/requirements/purpose]]", "[[docs/requirements/stability]]", "[[docs/architecture/work-and-pull-request]]"]
---
# What a pass is

The one definition. **It changes no merge rule**: what a merge needs is in the [orchestration skill](../../.agents/skills/orchestration/SKILL.md#6-merge), what a program reads of it in the [gate](../../packages/gate/docs/conditions.md). The status `succeeded` says that a Work's steps ran, and is never a pass.

## Rules for every Workflow

1. **One subject**, named below. When it, the criteria or the environment changes, it is judged again.
2. **Three answers**: pass, fail and no verdict. Evidence that is missing, unreadable or not measured gives no verdict.
3. **Every condition is met.** None makes up for another.
4. **Nobody judges their own result.** A program judges what it can, another Account the rest, and it may answer "cannot tell".
5. **Evidence, not permission.** A `merge` of the gate does not prove that the Operator need not be asked ([who merges](../architecture/work-and-pull-request.md#review-and-merge)). The installed release's rule judges a change, not the change's own; nothing enforces that.

Where today falls short:

- Nothing compares the environment; an earlier run or review counts for some newer heads.
- A Check that ran out of time fails, and the gate says `not-yet` for failed and missing evidence alike.
- No program joins the conditions of Research or records its reader's answer.
- Some [small changes](../../packages/gate/docs/reviews.md#how-many) merge without a review, and what the Check runs comes from the change.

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
| What the result led to, or why it was set aside, is written down | Coordinator, [afterwards](../operations/ask-for-research.md#afterwards) |

**It allows** the result to be recorded as settled, **not** a change to start from it; the [findings loop](../architecture/findings-loop.md) has its own grant. `attest` is judged by its quotations and a reader. `brainstorm` and `sort` never pass: they propose or order.

## Development

The subject is a commit: the candidate of a Work, then the head of its pull request.

| Condition | Today |
| --- | --- |
| The Check passed on the exact candidate | Program: [no branch without it](../../packages/work/docs/how-a-work-moves.md) |
| CI is green on the head and covers the join with `dev`; no conflict or open conversation | Program: the [gate](../../packages/gate/docs/conditions.md) |
| The reviews the merge rule asks for are by Accounts that wrote none of the change, and name no important finding | Reader, then the gate, with [known limits](../../packages/gate/docs/what-it-cannot-tell.md) |
| The head holds each noted correction of the Operator | Reader; the gate cannot tell |
| Each criterion's evidence holds, with its rows of the table of cases: 0 criteria do not hold or cannot be told | Reader: a [review](../../packages/work/docs/review.md); the count is not built |
| 0 important faults it caused are found within 7 days after the merge | Reader, [written by hand](../../.agents/project.md#escaped-faults) |
| **Documents:** who follows them does right: no failing command, no sentence against the code, no wrong rule | Reader |
| **Documents:** the documentation check reports no fault | Program: [`docs.py check`](../governance/documentation.md#check-a-change) |
| **Tests:** each new test fails on the code before and passes on the code after | Reader, from the writer's table; for old behaviour, on [broken code](../../.agents/skills/test/SKILL.md#1-baseline) |
| **Tests:** none both passed and failed on one commit | Not built |
| **Review:** it read the exact head and ends with the line a program reads | Program: the [gate](../../packages/gate/docs/reviews.md) |
| **Review:** a refuted finding is counted | Not built |

**It allows** a merge into `dev` where nothing asks the Operator. **It never allows** a release: the Operator [accepts that](stability.md#two-levels), after 7 days without a fault that blocks.

## Operations

The subject is a case at a commit over a window.

| Condition | Today |
| --- | --- |
| Every limit was measured and met, and no command failed. Works of Schedules: [their limits](../../packages/schedule/docs/measure.md) | Program: [table of the case](../../packages/verification/docs/engineering.md) |
| A reader found the case's commands sound before the run | Reader: [merge the case first](../operations/judge-a-running-system.md) |
| The case and its files did not change since the window began; the release that ran is the commit judged | Not built |
| The window is over and long enough, with enough samples; each injected fault that took effect is listed | Not built |

**It says** that this version kept its limits in this window. **It allows** nothing by itself.

## Words used in measuring

- A **task** is a first request with all its repairs: with five it is still one. A [Task](../../GLOSSARY.md) is one request.
- **Done the first time**: a merged task whose first Check passed and whose first review named no important finding.
