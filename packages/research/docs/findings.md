---
summary: How findings and insights are written with `research.record`, and why a write is refused
covers: [packages/research/src/findings.ts]
related: ["[[packages/research/docs/results]]", "[[packages/api/README]]"]
---
# Findings and insights

Part of [research](../README.md). Code: `src/findings.ts`. A finding is one thing that results of a Topic say would change something. An insight is one claim that several findings support together, with its one next step.

```sh
system research findings --project System --state propose
system research record --project System --entries changes.yml
```

```yaml
# changes.yml
findings:
  - { id: queue/F3, state: closed, reason: The status shows the age since pull request 12., changed: 2026-12-27 }
```

This changes a kept finding. Give `changed`, or it keeps the day of the change before.

## What an entry holds

| | Finding | Insight |
| --- | --- | --- |
| ID, within its Project | `<topic>/F<number>` | `I<number>` |
| Without an ID | Give `topic` instead; it gets the next number | It gets the next number |
| With a known ID | Only the fields given change; `null` takes an optional one away | The same |
| With an unused ID | It must be whole, without `topic`. So a list kept elsewhere is brought in | It must be whole |

A new finding has `finding`, `state`, `reason`, `passage`, `change`, `done`, `admits`, `seen` (a list of Work IDs) and `changed` (a date). The [states](../../../.agents/skills/research/schedules.md#keep-the-findings-list) are those of the findings list. All fields are in `researchFinding` and `researchInsight` of [`packages/api/src/index.ts`](../../api/src/index.ts).

No entry is deleted: one that is settled is `closed`, with its reason. Insights are listed by `rank`, which the writer gives, then by number.

`handled` in the entries names the results they were sorted from, and marks them in the same write.

## Why a write is refused

Every entry is checked before the first is written, and nothing of a refused call is written.

| Refused | What to do |
| --- | --- |
| A new finding without an ID, when a result it comes from is already marked, whatever the mark: another session may have kept it | Look with `research.findings`. If it is there, send its ID with the whole `seen` and the new result added. If not, send it with an unused ID, or take the mark away first with `research.change` |
| A `seen` that leaves out a result of the kept finding | Read the finding again. For the same matter send the whole `seen` with yours added; for another one take an unused ID |
| An insight that names a finding that is not kept | Write the finding first, or in the same call |
| An ID that the same call gave to an entry without one | Write one of the two later |
| `not_found`: a Project with no workspace, no directory under `projects/` in the Host home, and no Work, finding or insight. `research.list`, `research.findings` and `research.insights` answer so too | Correct the name |

- A new finding comes from the Works in its `seen`, and also from all in `handled` when `seen` names none of those. One marked result is enough.
- A result cannot be taken out of `seen`. A change without `seen` leaves it as it is.
- **Not told:** a caller who takes an ID that another just used, when their `seen` holds all that the kept finding has, as when that one has none.

## A write that broke off

A call that a stop or the disk broke off is finished at the next start or write. Its error says that it was accepted: do not send it again. Until it can be finished, each further `research.record` and `research.change` is `refused`: that one was not accepted and changed nothing, so send it again later.
