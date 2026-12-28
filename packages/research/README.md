---
summary: Keeps what each research result says and what became of it, the findings and insights of a Project, and removes old raw text
covers: [packages/research/src/index.ts]
related: ["[[packages/api/README]]", "[[packages/artifacts/README]]", "[[packages/work/README]]"]
---
# research

Keeps what each `research` Work and each scheduled `brainstorm` found, field by field, with the mark of what became of it. It also keeps the findings and insights of each Project, and removes raw text that is no longer needed. It starts no Work, sorts no result and judges no finding.

## How it works

1. A client asks for a [result](docs/results.md). The row reads its fields off the Work's record, Task and final text, and keeps them once the Work has ended.
2. A Coordinator, or a program of its own, sorts the results and writes [findings and insights](docs/findings.md) with `research.record`.
3. The same call, or `research.change`, marks each result as handled.
4. A result that succeeded and has no mark after `overdueDays` is overdue.
5. `research.cleanable` says which [raw text may go](docs/cleaning.md); `research.clean` removes it once the operator allows it.

## Contract

- The Work and its final text stay the evidence, and the kept fields can be read from them again. The marks, findings and insights are kept nowhere else.
- A write of findings, insights and marks is whole or not at all, also when a stop breaks it off.
- No finding or insight is deleted, and no number is used twice.
- Of two callers that sort the same result into a new finding, or add to one `seen`, the second is told.
- Nothing is removed without `delete: true` both in the settings and in the call.
- Tasks, final results, reviews, reports of code Attempts, output of Checks and records are never removed.

## Find what you need

| You want to | Read |
| --- | --- |
| Know what counts as a result, or why a field is missing | [Results](docs/results.md) |
| Write a finding or an insight, or see why a write was refused | [Findings and insights](docs/findings.md) |
| Know what cleaning removes, and when | [Cleaning](docs/cleaning.md) |

## Settings

Row `research`. These are the defaults. An edit applies when the Host starts again.

```yaml
- id: research
  config:
    overdueDays: 2
    keepDays: { websiteLogs: 7, logs: 30, reports: 30 }
    delete: false
```

| Field | Meaning |
| --- | --- |
| `overdueDays` | Days after its end until a result without a mark is overdue |
| `keepDays` | Days that each kind of [raw text](docs/cleaning.md) is kept |
| `delete` | `true` lets `research.clean` remove text for good |

## Code

| Path | Holds | Held by |
| --- | --- | --- |
| `src/index.ts` | The row, `ctx.research`, its store and the parts of a removal | `tests/clean.test.ts` |
| `src/results.ts` | Reads the fields of a result, and lists results | `tests/results.test.ts` |
| `src/findings.ts` | Checks, writes and lists findings and insights | `tests/findings.test.ts` |
| `src/clean.ts` | Chooses the raw text that may go | `tests/clean.test.ts` |

The store is the storage domain `system_research`. Test it: `node --test packages/research/tests/*.test.ts`, on made-up records and tables in memory. `packages/host/tests/work.test.ts` records, marks, cleans and backs up on a real Host.

## Connected

The [Host](../host/README.md) answers the [`research` operations](../api/README.md#a-research-result) with it. It reads Works from [work](../work/README.md) and removes text through [artifacts](../artifacts/README.md). How results are sorted: [the `research` skill](../../.agents/skills/research/schedules.md#keep-the-findings-list).
