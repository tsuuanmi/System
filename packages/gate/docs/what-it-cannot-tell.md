---
summary: What the gate does not see, so what a Coordinator checks before a merge
covers: [packages/gate/src/rule.ts]
related: ["[[packages/gate/docs/conditions]]", "[[packages/gate/docs/listed-files]]", "[[packages/merge/docs/what-a-run-does]]"]
---
# What the gate cannot tell

Part of [gate](../README.md). What to do about each is in [step 6 of the `orchestration` skill](../../../.agents/skills/orchestration/SKILL.md#6-merge).

## The operator and the order of work

- Whether the operator gave a standing yes, refused this pull request, or has a correction noted in `HANDOFF.md`. Without a recorded yes every merge is asked.
- Whether a release or a step on the installed Host goes with the merge. Those are asked.
- Whether the operator approved deleting a feature whose tests the pull request deletes. The gate still answers `ask` for such a test, also when [step 6](../../../.agents/skills/orchestration/SKILL.md#6-merge) excepts it, and the merge is made by hand.
- Whether it is a pull request of the [findings loop](../../../docs/architecture/findings-loop.md), and whether the trial of small changes without a review has ended.

## GitHub and `dev`

- Whether `check` on `dev` is red or still runs, which holds a merge.
- A check that GitHub does not list yet, and who reported a check or status.
- Whether a change of `dev` to another package breaks the pull request.
- A CI run of a group, a comment outside a review thread, and whether the pull request is a draft.

## Reviews

- Whether a review is right, and whether an earlier one read the whole change or only a repair.
- An `investigate` Work that counts as the review of a pull request that no Work owns.
- Whether an important finding is disputed. Only a new head closes one here; on the operator's answer the Coordinator merges by hand.
- Who wrote a commit without the trailer `Attempt:`.
- The login behind a Worker: a writer's other row of one login counts as another Account.

## The change

The reviewer or, without a review, the Coordinator looks for:

- Logins, permissions, the merge rule, CI or the Check in a file or part that is [not listed](listed-files.md), such as a rule in a new section.
- What a case runs outside `packages/schedule/bin/`.
- A test loosened with as many tests and assertions as before, a changed time limit, a removed row of a table of tests, an early return, or isolation that hides the machine.
- A [skip](listed-files.md#skipped-and-isolated-tests) whose condition or option is set elsewhere, destructured, an `async function`, a second name, a default value, behind a comment, or named only by a `todo:` or `only:`.
