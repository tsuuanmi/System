---
summary: What the mark of a research result says, and how kept texts are read again
covers: [packages/research/src/results.ts]
related: ["[[packages/api/README]]"]
---
# Results and their marks

Part of [research](../README.md).

## The mark

`research.change` records what became of a result, and `no` takes the mark away:

| Mark | It means |
| --- | --- |
| `findings` | Its findings are in the [list of the Topic](../../../.agents/skills/research/schedules.md#keep-the-findings-list) |
| `repository` | A change to a repository came of it |
| `dropped` | Nothing in it is of use |

## Change how a text is read

Raise the number of that form in `readerOf`, so that texts already kept are read again. Their marks stay.
