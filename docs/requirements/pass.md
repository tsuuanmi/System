---
summary: What holds for a pass of any Workflow, and the words that measure tasks
related: ["[[docs/requirements/purpose]]", "[[docs/requirements/stability]]", "[[docs/architecture/work-and-pull-request]]"]
---
# What a pass is

**It changes no merge rule**: what a merge needs is in the [orchestration skill](../../.agents/skills/orchestration/SKILL.md#6-merge), what a program reads of it in what the [gate prints](../../packages/gate/README.md#how-it-works). The status `succeeded` says that a Work's steps ran, and is never a pass.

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
- [Small changes](../../packages/gate/docs/reviews.md#how-many) can merge without a review, and the change says what the Check runs.

## Words of measuring

- A **task**: a first request with all its repairs, even five. A [Task](../../GLOSSARY.md) is one request.
- **Done the first time**: a merged task whose first Check passed and whose first review named no important finding. Failed Check: not done. Passed, unreviewed: no verdict.
- **Passed after the merge**: no important fault that a merged change caused is found within 7 days after its merge. A reader looks, [by hand](../../.agents/project.md#escaped-faults); unchecked, no verdict.
