---
summary: How findings and insights are written, why a write is refused, and what counts as a result
covers: [packages/research/src/findings.ts, packages/research/src/results.ts]
related: ["[[packages/api/README]]"]
---
# Findings and insights

Part of [research](../README.md). A finding is one thing that results of a Topic say would change something. An insight is one claim that several findings support together, with its one next step.

```sh
system research findings --project garden --state propose
system research record --project garden --entries changes.yml
```

```yaml
# changes.yml
findings:
  - { id: soil/F3, state: closed, reason: The beds are drained., changed: 2030-01-31 }
```

Give `changed`, or a kept finding keeps the day of the change before.

## What an entry holds

| | Finding | Insight |
| --- | --- | --- |
| ID, within its Project | `<topic>/F<number>` | `I<number>` |
| Without an ID | Give `topic` instead; it gets the next number | It gets the next number |
| With a known ID | Only the fields given change; `null` takes an optional one away | The same |
| With an unused ID | It must be whole, without `topic` | It must be whole |

The fields are in `researchFinding` and `researchInsight` of [`packages/api/src/index.ts`](../../api/src/index.ts), the [states](../../../.agents/skills/research/schedules.md#keep-the-findings-list) in the skill. A settled entry is `closed`, with its reason.

`handled` names the results the entries were sorted from, and marks them in the same write.

## Why a write is refused

Nothing of a refused call is written.

| Refused | What to do |
| --- | --- |
| A new finding without an ID, when a result it comes from is already marked: another session may have kept it | Look with `research.findings`. If it is there, send its ID with the whole `seen` and the new result added. If not, send it with an unused ID |
| An insight that names a finding that is not kept | Record the finding first, or name one that is |
| A `seen` that leaves out a result of the kept finding | Read the finding again and send the whole `seen` with yours added; for another matter take an unused ID |

**Not told:** a caller who takes an ID that another just used, when their `seen` holds all that the kept finding has. Their fields then replace the other's.

## A write that broke off

A call that a stop or the disk broke off is finished at the next start or write. Its error says that it was accepted: do not send it again. Until it is finished, each further `research.record` and `research.change` is `refused` and changes nothing: send that one again later.

## Results

A result is a `research` Work, or a `brainstorm` that a Schedule asked for. A [replay](../../work/README.md) of one is not listed and never overdue, but can be read and marked by its Work ID. What each field is read from: [A research result](../../api/docs/research-results.md).

`research.change` records what became of a result, and `no` takes the mark away:

| Mark | It means |
| --- | --- |
| `findings` | Its findings are in the list of the Topic |
| `repository` | A change to a repository came of it |
| `dropped` | Nothing in it is of use |

`research.list` with `handled: overdue` names those that succeeded and have waited longer than `overdueDays`.

A field is missing when its line is not in its plain form. A `note` says when no finding or no text could be read.

**When you change how a text is read**, raise the number of that form in `readerOf`, so that texts already kept are read again. Their marks stay.
