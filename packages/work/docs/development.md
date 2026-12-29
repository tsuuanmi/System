---
summary: How a change goes through its Check, its pull request, its review and its repairs, and how the Work ends
covers: [packages/work/workflows/development.yml]
related: ["[[packages/work/docs/repairs]]"]
---
# A change and its review

Code: `withRounds` in `src/workflows.ts`. The Workflow `development` has the steps `implement` and `check`. It goes on through a review when the workspace names a [`pullRequest`](../README.md#settings), and the Work is neither a repair nor a replay. Admission then refuses it when no Worker offers `review.finding`.

1. **Publish.** After a pass the Host opens the draft pull request. After a repair it pushes to that branch and updates [the comment](pull-request-text.md#the-comment-on-reviews-and-repairs).
2. **Review.** By the rules of [a review](review.md).
3. **Decide.** The Host reads [the end of the text](review.md#what-a-program-reads-in-the-text). Minor findings do not stop the Work.
4. **Repair.** With one, the writer is [sent back](repairs.md). It may show a finding wrong in its report and repair the others.
5. The repaired commit is checked, published and reviewed again.

**A danger:** a finding in another form than that page gives is not counted. A review that names no other beside `important=0` is then taken for clean.

## What ends the Work

A clean review ends it as `succeeded`; when the pull request has another head by then, the reason names both commits. It is `failed` when:

- the review after the second repair still names an important finding;
- the writer changes nothing at all: read the answer in its report and decide;
- the Check fails after a repair, and the pull request stays at the commit before;
- two reviews in a row have no last line or ran out of their time;
- the pull request is closed, or merged before a clean review.

The candidate, the branch and the pull request stay.

## When it cannot be published

A failed try is made again after one minute and after five. The third failure ends the Work as `failed`. These end it at the first try:

- the pull request is closed or merged;
- somebody else moved or deleted the branch;
- the base branch already holds the head;
- a [login value](publish.md#what-refuses-it) is in what would be published;
- the change is larger than the Host looks through before a push.

While the pull request is open you can submit a review or a repair of the ended Work. `work publish` on it publishes what is due and starts no review.
