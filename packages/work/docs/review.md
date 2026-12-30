---
summary: How a review of a pull request is asked for
covers: [packages/work/workflows/review.yml]
---
# Review a pull request

Code: `admitReview` and `writersIn` in `src/index.ts`. A Coordinator [submits a `review`](../../../docs/operations/work-and-clients.md#ask-for-a-review) with `reviews`, the ID of a Work or a repair whose pull request is open; a `development` Work [asks for the same step itself](../workflows/development.yml).
