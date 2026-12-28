---
summary: How a change goes through its Check, its pull request, its review and at most two repairs, and how the Work ends
covers: [packages/work/workflows/development.yml]
related: ["[[packages/work/docs/repairs]]", "[[packages/work/docs/review]]", "[[packages/work/docs/publish]]"]
---
# A change and its review

Part of [work](../README.md). Code: `withRounds` in `src/workflows.ts`, `publishStep` in `src/index.ts`. The Workflow [`development`](../workflows/development.yml) has the steps `implement` and `check`.

A Work goes on through a review when its workspace names a [`pullRequest`](../README.md#settings), it names no `repairs`, and it is no replay. Admission then pins every step it may need: `review`, then twice `repair-<n>`, `check-<n>` and `review-<n>`. `work show` lists a repair once a review asked for it. The submission is refused when no Worker offers `review.finding`.

1. **Publish.** After a pass the Host opens the draft pull request. After a repair it pushes to that branch and updates [the comment](pull-request-text.md#the-comment-on-reviews-and-repairs).
2. **Review.** The step is that of a [review](review.md), by the same rule on who may read it. A repair makes a new head, so the login that read the one before may read it too. The text is the `output` of the Attempt.
3. **Decide.** The Host reads [the end of the text](review.md#what-a-program-reads-in-the-text). Without an important finding the Work ends as `succeeded`, also with minor ones.
4. **Repair.** With one, the writer is sent back, in its session where it can: [Repairs](repairs.md). It may show a finding wrong in its report and repair the others.
5. The repaired commit is checked, published and reviewed again.

Between two steps the Work holds no Slot and no process waits for it. All that the next step depends on is in the record, so the next Host goes on from there. The Host merges nothing.

**A danger:** a finding written in another form, as `* important:`, or below a bold heading in place of the line `Short findings:`, is not counted. A review that names no other beside `important=0` is then taken for clean.

## What ends the Work

| What happens | The Work |
| --- | --- |
| A review without an important finding | `succeeded` |
| The review after the second repair still names one | `failed` |
| The writer changes nothing at all | `failed`. No review runs again: read the answer in its report and decide |
| A Check fails after a repair | `failed`. The pull request stays at the commit before |
| A review has no last line, or ran out of its time | Another Account is asked once. After a second one, `failed`. The comment does not name such a review |
| The pull request is closed when a review is published | `failed` |
| It is merged by then | `succeeded` after a clean review, else `failed`. No repair starts |
| It has another head than the clean review read | `succeeded`, and the reason names both commits |

After `failed`, the candidate, the branch and the pull request stay. The reason says how many important findings are open, in the review of which commit, and links the comment. No text of a review stands in a reason, only the words of a reviewer that ends `blocked`.

A repair that reached its time limit with a change is [gone on from once](run-an-attempt.md#the-time-limit), on the same candidate.

## When it cannot be published

A failed try is made again after one minute and after five; `waiting` says when. The third failure ends the Work as `failed`. A try that a stop of the Host cut off can count as one.

These end it at the first try, because the next would meet them too:

- the pull request is closed or merged;
- somebody else moved or deleted the branch;
- the base branch already holds the head, as after a merge commit, so there is nothing left to review;
- a [login value](publish.md#what-refuses-it) is in what would be published;
- the change is larger than the Host looks through before a push.

A repair whose push is recorded is not pushed again: the next try updates the comment and reads the head, also of a pull request merged meanwhile with that commit. Closed, or merged without it, the Work fails and the reason names both. Once the branch of a merged pull request is gone, its head is the last one that the git host has. A change that a squash merged before its review still has a range and is reviewed.

A failed try keeps the number and address of the pull request that it found or opened. So while that is open you can submit a review or a repair of the ended Work; the repair is given the reviews of its head. `work publish` on the ended Work publishes what is due and starts no review.
