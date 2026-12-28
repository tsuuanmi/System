---
related: ["[[docs/requirements/purpose]]", "[[docs/requirements/stability]]", "[[docs/operations/work-and-clients]]", "[[docs/decisions/ADR-0002-pin-work-and-evidence]]", "[[docs/decisions/ADR-0003-host-and-caller]]", "[[docs/decisions/ADR-0005-verified-integration-and-release]]", "[[docs/decisions/ADR-0010-task-and-pull-request]]"]
---

# What a pass is

This is the one definition of a pass, for System and each of its Workflows, as the operator decided
on 2026-12-25. Its other terms are in the [glossary](../../GLOSSARY.md).

**It changes no merge rule.** What a merge needs is in the
[orchestration skill](../../.agents/skills/orchestration/SKILL.md#6-merge) and what a program reads
of it in the [gate](../../packages/gate/README.md#what-it-reads). A condition marked **not built**
holds nothing back until the operator agrees to it.

In the tables, **program** means that a program checks the condition today, **reader** that somebody
other than the writer is asked to judge it, also where nothing records the answer, and **not built**
that no program checks it and nobody but the writer is asked.

## Rules for every Workflow

1. **One subject.** A pass is about exactly one subject: a commit, the hash of a text, or a case at a
   commit over a window. It holds while subject, criteria and environment are the same. When one of
   them changes, the subject is judged again.
2. **Three answers.** They are pass, fail and no verdict. Evidence that is missing, cannot be read or
   was not measured gives no verdict, never a pass.
3. **Every condition is met.** None makes up for another, and there is no average.
4. **Nobody judges their own result.** A program judges what a program can. The rest is read by
   another Account, which may answer that it cannot tell.
5. **Evidence, not permission.** What the operator is asked about is still asked. The rule that judges
   a change is that of the installed release, not that of the change.

The status `succeeded` of a Work says that its steps ran. It is never a pass.
The rules are the aim. Today they hold in part:

| Rule | Today |
| --- | --- |
| 1 | Program: a Check result for [another commit](../../packages/work/README.md#how-a-work-moves) is refused, a [citation check](../../packages/verification/README.md#citation-workers) names the hash of its text, and the [table of a case](../../packages/verification/README.md#engineering-workers) names case, commit and window. The criteria are [pinned with the Work](../decisions/ADR-0002-pin-work-and-evidence.md#decision); nothing compares the environment. The [merge rule](../../.agents/skills/orchestration/SKILL.md#6-merge) makes an exception: an earlier CI run or review can count for a newer head. |
| 2 | Program, in different words. The [citation check](../../packages/verification/README.md#citation-workers) gives all three answers. A Check that [could not be run](../../packages/verification/README.md#what-a-run-does) gives no Verdict, but one that ran out of time fails, although this rule would call that no verdict. A [case](../../packages/verification/README.md#engineering-workers) with a limit that was not measured "does not hold". The gate says `not-yet` both for evidence that failed and for evidence that is missing, and can give [no answer](../../packages/gate/README.md#run-it) when something could not be read. |
| 3 | Program: the [gate](../../packages/gate/README.md#what-it-reads) and the table of a case ask for all that they read. No program puts the conditions of Research together. |
| 4 | Program: the Host gives a [review](../../packages/work/README.md#review) to no login that wrote the change. The [merge rule](../../.agents/skills/orchestration/SKILL.md#6-merge) makes an exception: a small change can need no review, unless it changes tests only or touches what the [gate lists](../../packages/gate/README.md#listed-files-and-parts), such as what judges Research or Engineering, or a skill. Reader for Research: whoever uses the result is asked, and nothing records the answer. |
| 5 | Program, in part: the gate answers `ask` only for what it reads in the pull request and its reviews. Its `merge` does not prove that nothing is asked: see [what it cannot tell](../../packages/gate/README.md#what-it-cannot-tell). It is [run from the install](../../packages/gate/README.md#run-it), which nothing enforces. What the Check runs [comes from the change](../decisions/ADR-0005-verified-integration-and-release.md#decision). |

## Development

The subject is a commit: the candidate of a Work, then the head of its pull request.

| Condition | Today | Where |
| --- | --- | --- |
| The Check passed on the exact candidate. | Program | The Host makes no branch [without it](../../packages/work/README.md#how-a-work-moves). |
| CI is green on the head of the pull request. | Program | The [gate](../../packages/gate/README.md#what-it-reads) |
| That CI run still covers the join with `dev`. | Program | The [gate](../../packages/gate/README.md#the-commit-of-dev-that-check-tested) |
| There is no conflict and no open conversation. | Program | The [gate](../../packages/gate/README.md#what-it-reads) |
| The reviews that the merge rule asks for were made by Accounts that wrote none of the change, and name no important finding. | Reader, then program | A [review](../../packages/work/README.md#review), then the [gate](../../packages/gate/README.md#what-it-reads), with [known limits](../../packages/gate/README.md#what-it-cannot-tell) |
| The head holds each noted correction of the operator. | Reader | The [merge rule](../../.agents/skills/orchestration/SKILL.md#6-merge); the gate [cannot tell](../../packages/gate/README.md#what-it-cannot-tell). |
| The evidence of each acceptance criterion holds the rows of the table of cases that prove it, each with its test or why it has none, and a reader confirmed that. | Reader | The [writer](../../packages/work/workflows/development.yml) is asked for the rows in the evidence of each criterion; the [reviewer](../../packages/work/workflows/review.yml), to open what that evidence names, to look for what the table lacks and to report a table that is not there. No program reads the table. |
| A new test for changed behaviour fails on the code before the change. | Reader | The [writer](../../packages/work/workflows/development.yml) is asked to say in the table which missing code or break of the code turned the test red; the [reviewer](../../packages/work/workflows/review.yml), to read whether it would fail without the change and to compare that with the table. Nobody but the writer has to see it red, and no program reads the table. |
| The reviewer counts the criteria that do not hold or cannot be told, and the count is 0. | Not built | The [last line of a review](../../packages/work/README.md#review) has no such number. |

**A pass allows** a merge into `dev` where nothing asks the operator.
**It does not allow** a release, ever.

## Research

This is for `research` and `investigate`. The subject is the hash of the final text.

| Condition | Today | Where |
| --- | --- | --- |
| Every quotation is found in its source: a page or, for `investigate`, the file at the pinned commit. | Program for `research`; reader for `investigate` | The last [citation check](../../packages/verification/README.md#citation-workers) of the text, and [how to read it](../operations/work-and-clients.md#the-states-of-a-citation-check). Whoever uses an `investigate` is told to [open the sources that carry the decision](../operations/work-and-clients.md#prove-the-result); nothing records what they found. |
| No point that the Task asked for is missing, and the outcome is not "cannot tell". | Reader | Whoever asked [reads the result](../operations/work-and-clients.md#ask-for-research), whose [opening](../../packages/work/README.md#the-opening-of-a-result) its own writer states. |
| Each finding names the quotation it rests on. | Not built | The Workers of [`research`](../../packages/work/workflows/research.yml) and [`investigate`](../../packages/work/workflows/investigate.yml) are asked to do so. |
| A reader of another Account says that the quotation supports the claim. | Reader | Whoever uses a result is told to [open its sources](../operations/work-and-clients.md#prove-the-result); no record says who did or what they found. |

**A pass allows** the result to be recorded as settled.
**It does not allow** a change to start from it: the operator has not decided that. The
[findings loop](../decisions/ADR-0003-host-and-caller.md#the-findings-loop) has a grant of its own.

`attest` is judged by its quotations, with [this check](../../packages/verification/README.md#citation-workers)
and [these states](../operations/work-and-clients.md#the-states-of-a-citation-check), and by that reader alone. A `brainstorm` and a `sort` never pass: they propose or order.

## Engineering

The subject is a case at a commit over a window.

| Condition | Today | Where |
| --- | --- | --- |
| Every limit was measured and met, and no command failed. | Program | The [table of the case](../../packages/verification/README.md#engineering-workers) |
| The case and the files its commands run did not change since the window began. | Not built | The guide says to [merge the case first](../operations/work-and-clients.md#judge-a-running-system). |
| The release that ran is the commit that is judged. | Not built | The same guide says to name that commit; nothing compares the two. |
| The window is over, and long enough with enough samples. | Not built | The program only asks that the window [ends after it begins](../../packages/verification/README.md#engineering-workers). |
| The `faults` command lists each fault that took effect. | Not built | Its [output](../../packages/verification/README.md#engineering-workers) has values for limits and no field for faults. |
| A reader found the commands of the case sound before the run. | Reader | The guide says to [review and merge the case](../operations/work-and-clients.md#judge-a-running-system) before its window, and the [gate](../../packages/gate/README.md#listed-files-and-parts) asks for a review of every pull request that changes a case. No program checks that the case was reviewed and merged before its window, or that it came by a pull request at all. |

**A pass says** that this version kept its limits in this window. It is evidence for a
[release](stability.md). **It does not allow** anything by itself: it releases nothing.

## Who holds which part

This is the direction, not what is there:

- [`verification`](../../packages/verification/README.md) holds the definition in code.
- [`gate`](../../packages/gate/README.md) holds the reading of the evidence and what the operator is asked.
- A program that merges never does so without the answer `merge` of `gate`, or `ask` with the operator's approval. It may check more.
