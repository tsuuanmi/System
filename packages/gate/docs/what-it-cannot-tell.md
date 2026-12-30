---
summary: What the gate does not see, so what a Coordinator checks before a merge
covers: [packages/gate/src/rule.ts]
<<<<<<< HEAD
related: ["[[packages/gate/docs/conditions]]", "[[packages/merge/docs/what-a-run-does]]"]
---
# What the gate cannot tell

Part of [gate](../README.md). What to do about it is in [step 6 of the `orchestration` skill](../../../.agents/skills/orchestration/SKILL.md#6-merge).
=======
---
# What the gate cannot tell

What to do about each is in [step 6 of the `orchestration` skill](../../../.agents/skills/orchestration/SKILL.md#6-merge).
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8

## The operator and the order of work

- Whether the operator gave a standing yes, refused this pull request, or has a correction noted in `HANDOFF.md`.
- Whether a release or a step on the installed Host goes with the merge.
- Whether the operator approved deleting the feature of a deleted test. The answer stays `ask`, and the merge is made by hand.
- Whether it is a pull request of the [findings loop](../../../docs/architecture/findings-loop.md).

## GitHub and `dev`

- Whether `check` on `dev` is red or still runs.
- A check that GitHub does not list yet, and who reported a check or status.
- Whether a change of `dev` to another package breaks the pull request.
- A CI run of a group, a comment outside a review thread, and whether the pull request is a draft.

## Reviews

- Whether a review is right, and whether an earlier one read the whole change or only a repair.
- A review of a pull request that no Work owns: the answer stays `not-yet`. An `investigate` Work that read the exact head stands for the review, and the merge is made by hand, when its text ends with the [fixed line](../../work/docs/review.md#what-a-program-reads-in-the-text), names nothing important, the Coordinator posted it, and its Account wrote no part: look that up, the Host does not bar a writer from it. The gate does not read what it names: a weakened test, or a kind other than `check`, is asked as from any review, and so is each `ask:` of the gate.
- Whether an important finding is disputed, or older than the change. A counted one holds until a new review; on the operator's answer the Coordinator merges by hand.
- Who wrote a commit without the trailer `Attempt:`.
- The login behind a Worker: a writer's other row of one login counts as another Account.

## The change

The reviewer looks for these, and the Coordinator where no review was needed:

<<<<<<< HEAD
- What an ordinary document says, also one that states a policy, as [what is on and off](../../../docs/architecture/development-phase.md#what-is-on-and-off).
- A login, a permission, the merge rule, CI or the Check in a file or part that is [not asked about](conditions.md#what-is-asked), such as a rule in a new section or an operation of `api` newly marked `read: true`, which another device may ask.
- What a case runs.
- A test loosened, moved with less in it, or given another time limit; a removed row of a table of tests, an early return, or isolation that hides the machine.
- A skip that does not begin its line.
=======
- Logins, permissions, the merge rule, CI or the Check in a file or part that is [not listed](../src/rule.ts), such as a rule in a new section.
- What a case runs outside `packages/schedule/bin/`.
- A test loosened with as many tests and assertions as before, a changed time limit, a removed row of a table of tests, an early return, or isolation that hides the machine.
- A [skip](listed-files.md#skipped-and-isolated-tests) whose condition or option is set elsewhere, destructured, an `async function`, a second name, a default value, behind a comment, or named only by a `todo:` or `only:`.
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8
