---
summary: What counts as a research result, why a field of it is missing, and when it is overdue
covers: [packages/research/src/results.ts]
related: ["[[packages/api/README]]", "[[packages/research/docs/findings]]"]
---
# Results

Part of [research](../README.md). Code: `src/results.ts`. What each field is read from: [A research result](../../api/README.md#a-research-result).

| Work | Listed | Can be read and marked by its Work ID |
| --- | --- | --- |
| `research` | yes | yes |
| `brainstorm` that a Schedule asked for | yes | yes |
| `brainstorm` asked for by hand | no | no |
| A [replay](../../work/README.md) of one of the first two | no, and never overdue: nobody waits for its answer | yes |

## Handled

A result is handled once its findings are in the list of the Topic (`findings`), a change to a repository came of it (`repository`), or nothing in it is of use (`dropped`). `research.change` records which, and `no` takes the mark away. `research.list` with `handled: overdue` names those that succeeded and have waited longer than `overdueDays`.

## Why a field is missing

| You see | It means |
| --- | --- |
| No `outcome`, `points` or `evidence: found` | The line is not in its plain form or says more than the form allows. Words after `found` can take it back |
| A `note` that there is no section `Findings`, or no proposal in it | The result succeeded without a finding that could be read. A `brainstorm` can have it too, as its Workflow asks for no such section |
| A `note` that the section gives only a line that leads into something else | It holds only a line that ends in a colon. That line stays its one finding |
| A `note` that a text could not be read | Only the record of the Work is given. Nothing is kept, so each read tries again |
| A `note` that the text could not be searched | The result is listed because it may have the words |

When the store cannot take the fields, the Host says so on stderr and answers all the same; the next read tries again.

## When you change how a text is read

Raise the number of that form in `readerOf`. It is kept beside the fields, so those texts are read again. Their marks stay.
