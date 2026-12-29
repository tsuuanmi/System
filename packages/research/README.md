---
summary: Keeps what each research result says and what became of it, the findings and insights of a Project, and removes old raw text
covers: [packages/research/src/index.ts]
related: ["[[packages/api/README]]", "[[packages/artifacts/README]]", "[[packages/work/README]]"]
---
# research

Keeps what each `research` Work and each scheduled `brainstorm` found, and the findings and insights of each Project. It removes raw text that is no longer needed. It starts no Work and judges no finding.

## How it works

1. A client asks for a [result](docs/findings.md#results). The row reads its fields off the Work and keeps them once it has ended.
2. A Coordinator sorts the results and writes [findings and insights](docs/findings.md) with `research.record`.
3. The same call, or `research.change`, marks each result as handled. One without a mark is overdue after `overdueDays`.
4. `research.cleanable` says which [raw text may go](docs/cleaning.md); `research.clean` removes it once the operator allows it.

## Contract

- The Work and its final text stay the evidence. The marks, findings and insights are kept nowhere else.
- A write of findings, insights and marks is whole or not at all, also when a stop breaks it off.
- No finding or insight is deleted, and no number is used twice.
- A new finding without an ID is refused when a result it comes from is already handled, so two callers do not write it twice. Of two callers that write the same ID, the second is told, unless its `seen` holds all that the kept finding has: then its fields are written.
- Nothing is removed without `delete: true` both in the settings and in the call.
- Tasks, final results, reviews, reports of code Attempts, output of Checks and records are never removed.

## Find what you need

| You want to | Read |
| --- | --- |
| Write a finding or an insight, or read a result | [Findings and insights](docs/findings.md) |
| Know what cleaning removes, and when | [Cleaning](docs/cleaning.md) |

## Settings

Row `research`. An edit applies when the Host starts again.

| Field | Default | Meaning |
| --- | --- | --- |
| `overdueDays` | `2` | Days after its end until a result without a mark is overdue |
| `keepDays` | `{ websiteLogs: 7, logs: 30, reports: 30 }` | Days that each kind of [raw text](docs/cleaning.md) is kept |
| `delete` | `false` | `true` lets `research.clean` remove text for good |

## Code

| Path | Holds | Held by |
| --- | --- | --- |
| `src/index.ts` | The row, `ctx.research`, its store and the parts of a removal | `tests/clean.test.ts` |
| `src/results.ts` | Reads the fields of a result, and lists results | `tests/results.test.ts` |
| `src/findings.ts` | Checks, writes and lists findings and insights | `tests/findings.test.ts` |
| `src/clean.ts` | Chooses the raw text that may go | `tests/clean.test.ts` |

The store is the storage domain `system_research`. Test it: `node --test packages/research/tests/*.test.ts`.

## Connected

The [Host](../host/README.md) answers the [`research` operations](../api/docs/research-results.md) with it. It removes text through [artifacts](../artifacts/README.md). How results are sorted: [the `research` skill](../../.agents/skills/research/schedules.md#keep-the-findings-list).
