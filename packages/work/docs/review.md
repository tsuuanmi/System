---
summary: What a review reads and gives, which Account may write it, and what a reading of the diff alone is
covers: [packages/work/workflows/review.yml, packages/work/workflows/diff-review.yml, packages/work/src/diff-text.ts]
related: ["[[packages/gate/README]]"]
---
# Review a pull request

Code: `admitReview` and `writersIn` in `src/index.ts`, `findingsOf` in `src/publish.ts`, `src/diff-text.ts`. A Coordinator [submits a `review`](../../../docs/operations/work-and-clients.md#ask-for-a-review) with `reviews`, the ID of a Work or a repair whose pull request is open; a `development` Work [asks for the same step itself](development.md).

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
- `always-asked` is `none`, or those of `credentials`, `permissions`, `merge-rule`, `check`, `ci` and `dependency` that the change touches, separated by a comma and a space. [The gate](../../gate/docs/reviews.md) reads them.

A review that `succeeded` brings [the comment](pull-request-text.md#the-comment-on-reviews-and-repairs) up to date; a failed one is published nowhere. When the update fails, `work.publish` tries again. A review is no Verdict, and the Host approves nothing.

## Read a diff without a checkout

`diff-review` gives the change as one text to Workers without a checkout, such as a website. **It is no review**: the [gate](../../gate/README.md) does not count it. It has [one lane](workflows.md#lanes) for each provider of a regular Account that offers `review.diff`, which none does by default. The text is cut to what the smallest website takes, and names each changed file it does not show.

**What leaves the machine** is the Task of the reading, the Tasks of the Work and its repairs, and the diff; no Memory, report or Verdict. Lines of the Memory and absolute paths in the Tasks are [replaced](pull-request-text.md#paths-and-the-memory); in the diff only paths under the repository, the Host home, the home and the temporary directory are.

The same Accounts are barred. The submission is also refused when:

- the git host does not say that the repository is public. This is asked once, at admission;
- something secret stands in the title, a Task, the name of a changed file or the diff, also in a part that would not be shown. Each changed file is read whole too, before and after the change, but only for login values, private keys and forms over several lines: **a token on one line outside the diff is not found**;
- the title holds an absolute path;
- no part of the diff fits as text, or the names of the changed files alone do not fit;
- the diff, or the changed files read whole, are larger than 8 MiB.

**What counts as secret:** a [login value](publish.md#what-refuses-it) of 20 characters or more; the form of a token, a private key, or a URL with a user and a password; a name with a word such as password or token, then `=` or `:`, then a value of 8 characters or more. A value inside a call is not found, and one without quotes only when it has a letter and a digit or stands on a line `NAME=value`. The forms are `FORMS` in `src/diff-text.ts`.

Such a Work [closes the way back](../../../docs/operations/what-closes-the-way-back.md) to a release without this Workflow.
