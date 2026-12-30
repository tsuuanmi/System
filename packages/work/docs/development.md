---
summary: How a Work that reviews its change ends, and when a finding is not counted
covers: [packages/work/workflows/development.yml]
related: ["[[packages/work/docs/repairs]]"]
---
# A change and its review

**A danger:** a finding in another form than the [`review` Workflow](../workflows/review.yml) asks for is not counted. A review that names no other beside `important=0` is then taken for clean.

## What ends the Work

A failed publication is tried again after one minute and after five, and the third failure ends the Work as `failed`. It ends at the first failure when no retry can help: the pull request is closed or merged, its branch moved or was deleted, the base already holds the head, a text holds a login value, or the change is too large to look through.

A clean review ends it as `succeeded`; when the pull request has another head by then, the reason names both commits. It is `failed` when:

- the review after the second repair still names an important finding;
- the writer changes nothing at all: read the answer in its report and decide;
- the Check fails after a repair, and the pull request stays at the commit before;
- two reviews in a row have no last line or ran out of their time;
- the pull request is closed, or merged before a clean review.

The candidate, the branch and the pull request stay.

While the pull request is open you can submit a review or a repair of the ended Work. `work publish` on it publishes what is due and starts no review.
