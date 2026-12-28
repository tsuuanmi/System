---
summary: What the gate does not see, so what a Coordinator checks before a merge
covers: [packages/gate/src/rule.ts]
related: ["[[packages/gate/docs/conditions]]", "[[packages/gate/docs/listed-files]]", "[[packages/merge/docs/what-a-run-does]]"]
---
# What the gate cannot tell

Part of [gate](../README.md). Step 6 is [that of the `orchestration` skill](../../../.agents/skills/orchestration/SKILL.md#6-merge).

## The operator and the order of work

- Whether the operator gave a standing yes, or refused this pull request. Without a recorded yes every merge is asked, whatever the answer here.
- Whether `HANDOFF.md` notes a correction of the operator. It can answer `merge` for a head that step 6 holds.
- Whether a release or a step on the installed Host goes with the merge. Those are always asked.
- That a pull request is one of the [findings loop](../../../docs/decisions/ADR-0003-host-and-caller.md#the-findings-loop), which step 6 can ask about whatever it touches.
- Whether the trial of step 6 ended: it answers `merge` for a small change without a review also after the 20th.

## GitHub and `dev`

- Whether the run of `check` on `dev` is red or still runs, which by step 6 holds a merge. It reads the checks of the head alone.
- A check that GitHub does not list yet, and who reported a check or status. It takes the success of `check` as the Check of the join it tested.
- Whether a change of `dev` to another package breaks the pull request. Step 6 lets the run cover it, and the run of `check` on `dev` after the merge shows it.
- Whether the CI run of a group, by step 6, covers the join. It reads only the pull request's own run.
- A comment outside a review thread, and whether the pull request is a draft.

## Reviews

- Whether a review is right. It takes the numbers of the fixed line and the important findings of the short part above it, and reads no other text. That the reviewer is another Account than the writer is the Host's rule.
- Whether an `investigate` Work counts as a review of a pull request that no Work owns. So there it answers `not-yet` also when step 6 is met, unless the change is small enough to need no review.
- Whether an earlier review read the whole change or only a repair. It counts both for a large change.
- Whether an important finding is disputed, which goes to the operator. A new review of the same head does not close it here, only a new head does. On the operator's answer the Coordinator merges by hand.
- Who wrote a commit without the trailer `Attempt:`, such as one made by hand.
- The login behind a Worker, a known limit. It counts Accounts by the name of the Worker's row, so two rows signed in to one login count as two Accounts.

## The change

For these it relies on the reviewer's line and, for a change of at most 20 lines without a review, on the Coordinator's own reading:

- Logins, permissions, the merge rule, CI or the Check in a file or part that [the list](listed-files.md) does not name, such as a rule written into a new section.
- What a case runs outside `packages/schedule/bin/`.
- A test that was loosened with as many tests and assertions as before, a changed time limit, a removed row of a table that makes tests, a test that returns early, or one isolated so that it hides the machine.
- Of a [skip](listed-files.md#skipped-and-isolated-tests):
  - a condition that changes on a later line than the one that declares it, by a later assignment, in another file or behind a second name;
  - a guard declared by destructuring, as an `async function` or as a second name of one `const`, or that only a `todo:` or an `only:` names;
  - an option behind an inline comment, a default value, as in `skip = true`, and options that a test takes from elsewhere.
