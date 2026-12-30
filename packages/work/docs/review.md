---
summary: How a review of a pull request is asked for
covers: [packages/work/workflows/review.yml]
---
# Review a pull request

<<<<<<< HEAD
Code: `admitReview` and `writersIn` in `src/index.ts`, `findingsOf` in `src/publish.ts`. A Coordinator [submits a `review`](../../../docs/operations/work-and-clients.md#ask-for-a-review) with `reviews`, the ID of a Work or a repair whose pull request is open; a `development` Work [asks for the same step itself](development.md).

The Host pins the head and its merge base: the review is about that head, whatever is pushed later. The reviewer gets a worktree there, its Task, the Memory, and one Artifact with the commits, the Check, and for the Work and each pushed repair the Task, the reports and the Verdict, within [the limits of a repair's record](repairs.md#what-the-worker-is-given).

## Who may read it

Nobody who wrote a part of the change. Barred are the login and the `ref` of each writer, and each Account that shares its login now. A login is a writer when it made an Attempt of a change step of:

- the reviewed Work or one of its repairs;
- a Work of this Host that an `Attempt:` line names in the message of a commit between the merge base and the head.

An Attempt does not count only when the record proves that it left nothing: it ended, and its change is the commit it was given. One that runs, was cancelled or `lost`, kept a change, or whose record names no change does count. When no other login is left the Work fails.

## What a program reads in the text

Near the end stands the short part, and right after it the last line:

```text
Short findings:
- important: <file>:<line>: <what is wrong>
- minor: <file>:<line>: <what is wrong>
Merge evidence: important=<number>; tests-weakened=<number>; always-asked=<kinds>
```

- Without a finding the short part is `Short findings:` and `- none`. **A finding counts only in exactly this form.**
- `important` leaves out faults older than the change. Where the short part names more, the higher number counts.
- `tests-weakened` counts tests that the change deleted, skipped, loosened or isolated, a changed time limit included.
- `always-asked` is `none`, or those of `credentials`, `permissions`, `merge-rule`, `check`, `ci` and `dependency` that the change touches, separated by a comma and a space. [The gate](../../gate/docs/conditions.md#the-review) reads them.

A review that `succeeded` brings [the comment](pull-request-text.md#the-comment-on-reviews-and-repairs) up to date; a failed one is published nowhere. When the update fails, `work.publish` tries again. A review is no Verdict, and the Host approves nothing.
=======
Code: `admitReview` and `writersIn` in `src/index.ts`. A Coordinator [submits a `review`](../../../docs/operations/work-and-clients.md#ask-for-a-review) with `reviews`, the ID of a Work or a repair whose pull request is open; a `development` Work [asks for the same step itself](../workflows/development.yml).
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8
