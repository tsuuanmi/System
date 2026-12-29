---
summary: What a pass is for Development, Research and Engineering, and what checks each condition today
related: ["[[docs/requirements/purpose]]", "[[docs/requirements/stability]]", "[[docs/architecture/work-and-pull-request]]", "[[docs/operations/work-and-clients]]"]
---
# What a pass is

The one definition, for System and each of its Workflows. **It changes no merge rule**: what a merge needs is in the [orchestration skill](../../.agents/skills/orchestration/SKILL.md#6-merge), and what a program reads of it in the [gate](../../packages/gate/docs/conditions.md). The status `succeeded` of a Work says that its steps ran. It is never a pass.

## Rules for every Workflow

1. **One subject**: a commit, the hash of a text, or a case at a commit over a window. When subject, criteria or environment changes, it is judged again.
2. **Three answers**: pass, fail and no verdict. Evidence that is missing, unreadable or not measured gives no verdict, never a pass.
3. **Every condition is met.** None makes up for another, and there is no average.
4. **Nobody judges their own result.** A program judges what it can. Another Account reads the rest and may answer that it cannot tell.
5. **Evidence, not permission.** What the Operator is asked about is still asked, and a `merge` of the gate does not prove that nothing is. No program merges without that `merge`, or the gate's `ask` and the Operator's approval. After the Operator's approval the command of the dashboard also passes over a run of `check` on an older `dev`, when all else that the gate names is only `ask`. The rule that judges a change is that of the installed release, not that of the change, which nothing enforces.

Where today falls short of them:

- Nothing compares the environment, and the merge rule lets an earlier run or review count for some newer heads.
- A Check that ran out of time fails, though rule 2 would give no verdict. The gate says `not-yet` for failed and for missing evidence alike.
- No program puts the conditions of Research together, or records a reader's answer there.
- A small change can be merged without a review, unless it changes only tests or touches what the [gate lists](../../packages/gate/docs/listed-files.md), and what the Check runs comes from the change.

In the tables, **program** means that a program checks it today, **reader** that somebody other than the writer is asked, and **not built** that nobody but the writer is. A condition that is not built holds nothing back until the Operator agrees to it.

## Development

The subject is a commit: the candidate of a Work, then the head of its pull request.

| Condition | Today |
| --- | --- |
| The Check passed on the exact candidate | Program: [no branch without it](../../packages/work/docs/how-a-work-moves.md) |
| CI is green on the head, still covers the join with `dev`, and there is no conflict and no open conversation | Program: the [gate](../../packages/gate/docs/conditions.md) |
| The reviews the merge rule asks for were made by Accounts that wrote none of the change, and name no important finding | Reader, then the gate, with [known limits](../../packages/gate/docs/what-it-cannot-tell.md) |
| The head holds each noted correction of the Operator | Reader; the gate cannot tell |
| Each criterion's evidence holds its rows of the table of cases, and a reader confirmed them | Reader: a [review](../../packages/work/docs/review.md) |
| A new test for changed behaviour fails on the code before the change | Reader, from the writer's table |
| The reviewer counts the criteria that do not hold or cannot be told, and the count is 0 | Not built |

**It allows** a merge into `dev` where nothing asks the Operator. **It never allows** a release.

## Research

For `research` and `investigate`. The subject is the hash of the final text.

| Condition | Today |
| --- | --- |
| Every quotation is found in its source | Program for `research`: the [citation check](../../packages/verification/docs/citations.md). Reader for `investigate`, who [opens the sources](../operations/work-and-clients.md#prove-the-result) |
| No point that the Task asked for is missing, and the outcome is not "cannot tell" | Reader |
| Each finding names the quotation it rests on | Not built |
| A reader of another Account says that the quotation supports the claim | Reader; no record of it |

**It allows** the result to be recorded as settled. **It does not allow** a change to start from it; the [findings loop](../architecture/findings-loop.md) has a grant of its own. `attest` is judged by its quotations and a reader. A `brainstorm` and a `sort` never pass: they propose or order.

## Engineering

The subject is a case at a commit over a window.

| Condition | Today |
| --- | --- |
| Every limit was measured and met, and no command failed | Program: the [table of the case](../../packages/verification/docs/engineering.md) |
| A reader found the commands of the case sound before the run | Reader: [merge the case first](../operations/judge-a-running-system.md) |
| The case and its files did not change since the window began | Not built |
| The release that ran is the commit that is judged | Not built |
| The window is over and long enough, with enough samples | Not built |
| Each injected fault that took effect is listed | Not built |

**It says** that this version kept its limits in this window. **It allows** nothing by itself: it is evidence for a [release](stability.md).
