---
type: requirement
status: active
related: [requirements/purpose, requirements/stability, operations/work-and-clients, ADR-0002, ADR-0003, ADR-0005, ADR-0010]
---

# What a pass is

This is the one definition of a pass, for System and for each of its Workflows. The operator
decided on 2026-12-25 to have one. The words Check, Verifier, Verdict, Gate and Approval are in the
[glossary](../../GLOSSARY.md).

**It changes no merge rule.** What a merge needs is in the
[orchestration skill](../../.agents/skills/orchestration/SKILL.md#6-merge) and what a program reads
of it in the [gate](../../packages/gate/README.md#what-it-reads). A condition marked **not built**
holds nothing back until the operator agrees to it.

In the tables, **program** means that a program checks the condition today, **reader** that a person
or a Worker is asked to, and **not built** that nothing checks it yet.

## Rules for every Workflow

1. **One subject.** A pass is about exactly one subject: a commit, the hash of a text, or a case at a
   commit over a window. When the subject changes, it is judged again.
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
| 1 | Program: a Check result for [another commit](../../packages/work/README.md#how-a-work-moves) is refused, a [citation check](../../packages/verification/README.md#citation-workers) names the hash of its text, and the [table of a case](../../packages/verification/README.md#engineering-workers) names case, commit and window. The [merge rule](../../.agents/skills/orchestration/SKILL.md#6-merge) says when an earlier CI run or review still counts for a newer head. |
| 2 | Program, in different words: the citation check gives all three answers. A Check that [could not be run](../../packages/verification/README.md#what-a-run-does) gives no Verdict, and one that ran out of time fails. A case with a limit that was not measured "does not hold". The gate says `not-yet` for evidence that failed and for evidence that is missing. |
| 3 | Program: the [gate](../../packages/gate/README.md#what-it-reads) and the table of a case ask for all that they read. No program puts the conditions of Research together. |
| 4 | Program: the Host gives a [review](../../packages/work/README.md#review) to no login that wrote the change. Not built for Research. |
| 5 | The gate answers `ask` where the operator decides, and its [guide](../../packages/gate/README.md#run-it) runs it from the install; nothing enforces that. The command of the Check is pinned outside the change, but [what it runs](../decisions/ADR-0005-verified-integration-and-release.md#decision) comes from the change. |

## Development

The subject is a commit: the candidate of a Work, then the head of its pull request.

| Condition | Today | Where |
| --- | --- | --- |
| The Check passed on the exact candidate. | Program | The Host makes no branch [without it](../../packages/work/README.md#how-a-work-moves). |
| CI on the pull request still covers the join with `dev`. | Program | The [gate](../../packages/gate/README.md#the-commit-of-dev-that-check-tested) |
| There is no conflict and no open conversation. | Program | The [gate](../../packages/gate/README.md#what-it-reads) |
| The reviews that the merge rule asks for were made by Accounts that wrote none of the change, and name no important finding. | Reader, then program | Another Account [reads the change](../../packages/work/README.md#review). The gate counts the reviews and reads their last line, with [known limits](../../packages/gate/README.md#what-it-cannot-tell). |
| Each acceptance criterion names the test that proves it or says that none does, and a reader confirmed that. | Not built | The Host asks for [some evidence](../../packages/work/README.md#the-task-and-criterion-report) for each criterion, and the [reviewer](../../packages/work/workflows/review.yml) says whether it holds. Neither asks for a test by name. |
| A new test for changed behaviour fails on the code before the change. | Not built | The [Worker](../../packages/work/workflows/development.yml) is told to see it fail; nothing runs it on the earlier code. |
| The reviewer counts the criteria that do not hold or cannot be told, and the count is 0. | Not built | The [last line of a review](../../packages/work/README.md#review) has no such number. An unmet criterion is an important finding; one that cannot be told is only in the text. |

**A pass allows** a merge into `dev` where nothing asks the operator.
**It does not allow** a release, ever.

## Research

This is for `research` and `investigate`. The subject is the hash of the final text.

| Condition | Today | Where |
| --- | --- | --- |
| Every quotation is found in its source: a page or, for `investigate`, the file at the pinned commit. | Program for `research`; not built for `investigate` | The last [citation check](../../packages/verification/README.md#citation-workers) of the text. It [stops nothing](../operations/work-and-clients.md#the-states-of-a-citation-check): the Work succeeds whatever it finds. |
| No point that the Task asked for is missing, and the outcome is not "cannot tell". | Reader | Whoever asked reads the [opening of the result](../../packages/work/README.md#the-opening-of-a-result), which its own writer states. The Host reads it as fields for `research` only and [judges nothing](../operations/work-and-clients.md#ask-for-research). |
| Each finding names the quotation it rests on. | Not built | The Workers of [`research`](../../packages/work/workflows/research.yml) and [`investigate`](../../packages/work/workflows/investigate.yml) are asked to; nothing checks it. |
| A reader of another Account says that the quotation supports the claim. | Not built | Whoever uses a result is told to [open its sources](../operations/work-and-clients.md#prove-the-result). |

**A pass allows** the result to be recorded as settled.
**It does not allow** a change to start from it: the operator has not decided that. The
[findings loop](../decisions/ADR-0003-host-and-caller.md#the-findings-loop) has a grant and evidence
rules of its own, and does not rest on this pass.

`attest` is judged by its quotations and that reader alone. Its citation check fails the Work when
words are absent from an opened page, but lets one with no verdict succeed. A `brainstorm` and a
`sort` never pass: they propose or order.

## Engineering

The subject is a case at a commit over a window.

| Condition | Today | Where |
| --- | --- | --- |
| Every limit was measured and met, and no command failed. | Program | The [table of the case](../../packages/verification/README.md#engineering-workers) |
| The case and the files its commands run did not change since the window began. | Not built | The guide says to [merge the case first](../operations/work-and-clients.md#judge-a-running-system). |
| The release that ran is the commit that is judged. | Not built | The same guide says to name that commit; nothing compares the two. |
| The window is over, and long enough with enough samples. | Not built | The program only asks that the window [ends after it begins](../../packages/verification/README.md#engineering-workers). |
| The `faults` command lists each fault that took effect. | Not built | Its [output](../../packages/verification/README.md#engineering-workers) has values for limits and no field for faults. |
| A reader found the commands of the case sound before the run. | Reader | The [review of the case](../operations/work-and-clients.md#judge-a-running-system). No program knows whether it was made. |

**A pass says** that this version kept its limits in this window. It is evidence for a release, whose
qualification is in [Stable release qualification](stability.md).
**It does not allow** anything by itself: it releases nothing.

## Who holds which part

This is the direction, not what is there:

- [`verification`](../../packages/verification/README.md) holds the definition in code.
- [`gate`](../../packages/gate/README.md) holds the reading of the evidence and what the operator is asked.
- A program that merges only acts on the answer of `gate`.
