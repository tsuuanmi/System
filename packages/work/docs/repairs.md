---
summary: How a repair of a pull request is submitted
covers: [packages/work/workflows/development.yml]
---
# Repairs

A repair is a `development` Work with `repairs: <Work ID>`, or a step [inside a Work](../workflows/development.yml).

## Submit one

`repairs` names the original Work, with an open pull request. The Host pins the head of its branch, with the commits of others in it, as the base. Refused are `ref`, `branch` or `review` beside it, a replay, an unknown Work or one of another repository, a Work that still runs or has no destination, and another repair: name its original Work.

No review follows by itself: [ask for one](../../../docs/operations/work-and-clients.md#ask-for-a-review).
