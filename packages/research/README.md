---
summary: Keeps what each research result says and what became of it, removes old raw text, and reads the directions of research
covers: [packages/research/src/index.ts]
---
# research

For each `research` Work and each scheduled `brainstorm`. It starts no Work and judges no finding.

## How it works

A client asks for a result; the row reads it off the Work and keeps it once the Work has ended. A client [marks](docs/results.md#the-mark) what became of it with `research.change`. `research.cleanable` says which [raw text may go](docs/cleaning.md); `research.clean` removes it once the operator allows it.

It also reads the files of the [directions of research](docs/directions.md), for the operations and for the dashboard, and writes what the operator says of them.

## Contract

- The Work and its final text stay the evidence. The marks are kept nowhere else.
- No raw text is removed without `delete: true` both in the settings and in the call.
- Of the files of the directions it writes only a new one in `inbox/`, and changes none. Of its own it removes there [what a broken-off write left](docs/directions.md#hand-in-what-the-operator-said).
- Tasks, final results, reviews, reports of code Attempts, output of Checks and records are never removed.

## Find what you need

| You want to | Read |
| --- | --- |
| Mark a result | [Results and their marks](docs/results.md) |
| Read a direction or a Topic, or hand in what the operator said | [Directions of research](docs/directions.md) |
| Know what cleaning removes, and when | [Cleaning](docs/cleaning.md) |

## Settings

Row `research`. An edit applies when the Host starts again.

| Field | Default | Meaning |
| --- | --- | --- |
| `overdueDays` | `2` | Days after its end until a result without a mark is overdue |
| `keepDays` | `{ websiteLogs: 7, logs: 30, reports: 30 }` | Days that each kind of [raw text](docs/cleaning.md) is kept |
| `delete` | `false` | `true` lets `research.clean` remove text for good |
