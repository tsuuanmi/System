---
summary: What the gate does not see, so what a Coordinator checks before a merge
covers: [packages/gate/src/rule.ts]
---
# What the gate cannot tell

What to do about each is in [step 6 of the `orchestration` skill](../../../.agents/skills/orchestration/SKILL.md#6-merge).

## The operator and the order of work

- Whether the operator gave a standing yes, refused this pull request, or has a correction noted in `handoff.md`.
- Whether a release or a step on the installed Host goes with the merge.
- Whether the operator approved deleting the feature of a deleted test. The answer stays `ask`, and the merge is made by hand.
- Whether it is a pull request of the [findings loop](../../../docs/architecture/authority.md#the-findings-loop).

## GitHub and `dev`

- Whether `check` on `dev` is red or still runs.
- A check that GitHub does not list yet, and who reported a check or status.
- Whether a change of `dev` to another package breaks the pull request.
- A CI run of a group, a comment outside a review thread, and whether the pull request is a draft.

## Reviews

- Whether a review is right, and whether an earlier one read the whole change or only a repair.
- A review of a pull request that no Work owns: the answer stays `not-yet`. An `investigate` Work that read the exact head stands for the review, and the merge is made by hand, when its text ends with the [fixed line](../../work/workflows/review.yml), names nothing important, the Coordinator posted it, and its Account wrote no part: look that up, the Host does not bar a writer from it. The gate does not read what it names: a weakened test, or a kind other than `check`, is asked as from any review, and so is each `ask:` of the gate.
- Whether an important finding is disputed, or older than the change. A counted one holds until a new review; on the operator's answer the Coordinator merges by hand.
- Whether an Account that wrote nothing could have read the change that the writer of an older part reviewed.
- Who wrote a commit without the trailer `Attempt:`, and that a change was taken over from a Work that is not the first Work of the pull request or a repair of it.
- The login behind a Worker: a writer's other row of one login counts as another Account.

## The change

The reviewer looks for these, and where no review was needed the Coordinator, before a merge by hand. The [merge program](../../merge/README.md) looks for none of them: what it merges without a review nobody has read, so [a change that may loosen a test or touch such code is not `none`](../../../docs/operations/write-a-task.md#how-many-reviews).

- What an ordinary document says, also one that states a policy, as [what is on and off](../../../docs/architecture/development-phase.md#what-is-on-and-off).
- A login, a permission, the merge rule, CI or the Check in a file or part that is [not asked about](conditions.md#what-is-asked), such as a rule in a new section or an operation of `api` newly marked `read: true`, which another device may ask.
- What a [file that instructs the reviewer](conditions.md#what-is-asked) leads to under another name: a page it imports, the target of a link, a file that settings or a plugin name. Adding the import, the link or the name is asked about, a later change of that other file is not.
- What a skill or a command that is not asked about tells a reviewer, by its description, which a CLI shows to each, or by its text once it is taken up. So also a new one that is written for reviewers.
- What a case runs.
- A test loosened, moved with less in it, or given another time limit; a removed row of a table of tests, an early return, or isolation that hides the machine.
- A skip that does not begin its line.
