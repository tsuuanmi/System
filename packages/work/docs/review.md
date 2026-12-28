---
summary: What a review of a pull request reads and gives, which Account may write it, and what a program reads in it
covers: [packages/work/workflows/review.yml]
related: ["[[packages/gate/README]]", "[[packages/work/docs/development]]", "[[packages/work/docs/pull-request-text]]", "[[packages/work/docs/routing]]"]
---
# Review a pull request

Part of [work](../README.md). Code: `admitReview`, `writersIn` and `evidenceFor` in `src/index.ts`, `findingsOf` in `src/publish.ts`. The Workflow `review` has one step, with the capability `review.finding`: a Worker reads the pull request at its head and writes a text. A Coordinator [submits it](../../../docs/operations/work-and-clients.md#ask-for-a-review) with `reviews`, the ID of the Work whose pull request is read. A `development` Work [asks for the same step itself](development.md). What the Worker is asked to judge is in [`review.yml`](../workflows/review.yml).

## Admission

`reviews` names a Work of this Host whose pull request is recorded, or a repair of one, and which is open on the git host now. Otherwise the Task is refused, with the reason, and so it is when a Task or Memory that the reviewer needs is missing from the store. The Host fetches the head and the base branch and pins the pull request, the head and their merge base. The review is about that head, whatever is pushed later. It uses a Slot, and makes no branch, commit or Check.

## What the Worker is given

The worktree at the head, the Task of the review, the Memory, and one Artifact, pinned at admission: the pull request, the head, the merge base, the `git diff` command between them, the command of the Check, and for the Work and each pushed repair the Task, the reports, the Verdict and the Worker.

The Tasks, reports and Verdicts have [the limits of a repair's record](repairs.md#what-the-worker-is-given). A Task or report that holds a login value is left out and named. The reviewer is told to report a criterion that is cut or left out as one that cannot be told.

## Who may read it

Nobody who wrote a part of the change. Barred are the login and the `ref` of each writer, and each Account that shares its login now. An Account keeps its `ref`, so it stays barred when the operator changes its login.

A login is a writer when it made an Attempt of a change step of:

- the reviewed Work or one of its repairs;
- a Work of this Host that an `Attempt:` line names in the message of a commit between the merge base and the head, such as an earlier Work that this one started from.

An Attempt does not count only when the record proves that it left nothing: it ended, and its change is the commit it was given. One that runs, was cancelled or `lost`, kept a change, or whose record names no change does count. A report alone is no writing. A commit that names no Work of this Host bars nobody.

Among the others, a login that has not read this head [comes first](routing.md#the-order). When none is left the Work fails, and the reason calls a writer `(wrote the change under review)`.

## What a program reads in the text

Near the end stands the short part, and right after it the last line:

```text
Short findings:
- important: <file>:<line>: <what is wrong>
- minor: <file>:<line>: <what is wrong>
Merge evidence: important=<number>; tests-weakened=<number>; always-asked=<kinds>
```

- Without a finding the short part is `Short findings:` and `- none`. A finding counts only in exactly this form.
- `important` counts the important findings, without faults older than the change. Where the short part names more, the higher number counts.
- `tests-weakened` counts tests that the change deleted, skipped, loosened or isolated, a changed time limit included. A test that only moved is none.
- `always-asked` is `none`, or those of `credentials`, `permissions`, `merge-rule`, `check`, `ci` and `dependency` that the change touches, separated by a comma and a space. [The gate](../../gate/README.md#what-it-reads) says what each leads to.

The Host takes the short part for [the comment](pull-request-text.md#the-comment-on-reviews-and-repairs) and the numbers for the way on of a `development` Work. A Work keeps the Workflow it was admitted with, so an old one can lack the short part or the line. One before version 8 was not told when to name `credentials`, nor which lines that name a skip to count.

## Its publication

A review that `succeeded` brings the comment up to date; its whole text stays the `result` Artifact. A failed review is published nowhere. A failed try leaves the Work as it ended, with `publication.reason`, and `work.publish` tries again. A review that holds a login value, or whose text can no longer be read, makes the try `failed`. The comment names it all the same, so that it calls no head `Clean` without this review.

`work show` has `reviews` (the Work, the head, the merge base) and `publication` (the number, the address, the comment). A review is no Verdict, and the Host approves nothing and requests no changes.
