---
summary: Keeps what each research result says and what became of it, and removes old raw text
covers: [packages/research/src/index.ts]
related: ["[[packages/api/README]]", "[[packages/artifacts/README]]", "[[packages/work/README]]"]
---
# research

Keeps what each `research` Work and each scheduled `brainstorm` found, and what became of it. It removes raw text that is no longer needed. It starts no Work and judges no finding.

## How it works

1. A client asks for a [result](../api/docs/research-results.md). The row reads its fields off the Work and keeps them once it has ended.
2. Once a result was used or set aside, a client [marks](docs/results.md#the-mark) it with `research.change`. One without a mark is overdue after `overdueDays`.
3. `research.cleanable` says which [raw text may go](docs/cleaning.md); `research.clean` removes it once the operator allows it.

## Contract

- The Work and its final text stay the evidence. The marks are kept nowhere else.
- Nothing is removed without `delete: true` both in the settings and in the call.
- Tasks, final results, reviews, reports of code Attempts, output of Checks and records are never removed.

## Find what you need

| You want to | Read |
| --- | --- |
| Mark a result | [Results and their marks](docs/results.md) |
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
| `src/clean.ts` | Chooses the raw text that may go | `tests/clean.test.ts` |

The store is the storage domain `system_research`. Test it: `node --test packages/research/tests/*.test.ts`.

## Connected

The [Host](../host/README.md) answers the [`research` operations](../api/docs/research-results.md) with it. It removes text through [artifacts](../artifacts/README.md), and reads quotations with the reader of the [citation check](../verification/docs/citations.md). How results are sorted: [the `research` skill](../../.agents/skills/research/schedules.md#keep-the-findings-list).
