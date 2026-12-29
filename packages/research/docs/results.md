---
summary: What counts as a research result, what its mark says, and when it is overdue
covers: [packages/research/src/results.ts]
related: ["[[packages/api/README]]"]
---
# Results and their marks

Part of [research](../README.md). A result is a `research` Work, or a `brainstorm` that a Schedule asked for. A [replay](../../work/README.md) of one is not listed and never overdue, but can be read and marked by its Work ID. What each field is read from: [A research result](../../api/docs/research-results.md).

A field is missing when its line is not in its plain form. A `note` says when no finding or no text could be read.

## The mark

`research.change` records what became of a result, and `no` takes the mark away:

| Mark | It means |
| --- | --- |
| `findings` | Its findings are in the [list of the Topic](../../../.agents/skills/research/schedules.md#keep-the-findings-list) |
| `repository` | A change to a repository came of it |
| `dropped` | Nothing in it is of use |

`research.list` with `handled: overdue` names those that succeeded and have waited longer than `overdueDays`.

## Change how a text is read

Raise the number of that form in `readerOf`, so that texts already kept are read again. Their marks stay.
