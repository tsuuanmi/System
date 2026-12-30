---
summary: Keeps what each research result says and what became of it, and removes old raw text
covers: [packages/research/src/index.ts]
---
# research

For each `research` Work and each scheduled `brainstorm`. It starts no Work and judges no finding.

## How it works

A client asks for a result; the row reads it off the Work and keeps it once the Work has ended. A client [marks](docs/results.md#the-mark) what became of it with `research.change`. `research.cleanable` says which [raw text may go](docs/cleaning.md); `research.clean` removes it once the operator allows it.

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
