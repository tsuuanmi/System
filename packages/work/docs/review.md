---
summary: Which Account may review a pull request
covers: [packages/work/workflows/review.yml]
related: ["[[packages/gate/README]]"]
---
# Review a pull request

Code: `admitReview` and `writersIn` in `src/index.ts`. A Coordinator [submits a `review`](../../../docs/operations/work-and-clients.md#ask-for-a-review) with `reviews`, the ID of a Work or a repair whose pull request is open; a `development` Work [asks for the same step itself](development.md).

## Who may read it

Nobody who wrote a part of the change. Barred are the login and the `ref` of each writer, and each Account that shares its login now. A login is a writer when it made an Attempt of a change step of:

- the reviewed Work or one of its repairs;
- a Work of this Host that an `Attempt:` line names in the message of a commit between the merge base and the head.

An Attempt does not count only when the record proves that it left nothing: it ended, and its change is the commit it was given. One that runs, was cancelled or `lost`, kept a change, or whose record names no change does count. When no other login is left the Work fails.
