---
summary: What the mark of a research result says, and how kept texts are read again
covers: [packages/research/src/results.ts]
---
# Results and their marks

## The mark

`research.change` records what became of a result, and `no` takes the mark away:

| Mark | It means |
| --- | --- |
| `findings` | Its conclusions are in the [findings list of the Topic](../../../.agents/skills/research/schedules.md#keep-the-findings-list), were told to the operator, or stand on a page. The note says where |
| `repository` | A change to a repository came of it |
| `dropped` | Nothing in it is of use |

A session on [another machine](../../host/docs/other-machines.md#what-a-machine-may-mark) may mark too. The Host marks the results of a round that it [had judged](judgement.md#what-follows-from-an-answer), but for one that has a mark. So a mark does not show that somebody used the result, and it does not say who made it.

## The note

It is stored as it was sent. `research.list` and `research.show` give it with `[email]` in place of each email address, to every client, and cut it at 100 KiB; in a list, the results of one page share these.

## Change how a text is read

Raise the number of that form in `readerOf`, so that texts already kept are read again. Their marks stay.
