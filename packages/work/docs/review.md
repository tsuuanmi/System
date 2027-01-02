---
summary: How a review of a pull request is asked for
covers: [packages/work/workflows/review.yml]
---
# Review a pull request

A Coordinator [submits a `review`](../../../docs/operations/work-and-clients.md#ask-for-a-review) with `reviews`, the ID of a Work or a repair whose pull request is open; a `development` Work [asks for the same step itself](../workflows/development.yml).

The Evidence of the review names the commit that an Attempt handed in and says whether it is on the pull request. Beside a criterion that the Attempt left to the Check stands the Verdict on that commit, or `not known` when its Work has none for it.

## The criterion verdicts

The reader of a change says of each acceptance criterion whether it is met. `work.show` gives that as the `reading` of the Attempt: the `commit` that was read, `verdicts`, and `important`, how many important findings its last line counts. The writer of the newest change never reads the change; [who wrote an older part may](routing.md#who-may-review), when nobody else can.

```text
Criteria:
- 5be90e6d/csv-output: met: packages/cli/tests/export.test.ts:41
```

- **The label** is the first eight digits of the ID of the Work whose Task has the criterion, and the criterion's ID. The Evidence of the review lists each one, also of a Task that it cuts or leaves out.
- **The word** is one of three:
  - `met`: the reader opened the evidence, and the criterion holds.
  - `not-met`: the criterion does not hold.
  - `unknown`: the reader could not tell or did not read it, as a criterion that a repair did not touch or that a later Task of the pull request replaced.
- **Behind it** stands what was opened, or why it is unknown. What is longer than 200 characters is cut.

A line of another form is left out, and so is each line whose label stands there twice. A review without the part is a review like any other, with no `verdicts` in the list. The list is absent when the text of the review cannot be read, and `omitted` counts those that an answer has no room for.

It is not the Verdict of a Check and decides no merge: the gate and a repair go by the findings, and `acceptance` stays `unverified`.
