---
summary: Keeps what each research result says and what became of it, removes old raw text, reads the directions of research, and asks the rounds of a Topic
covers: [packages/research/src/index.ts, packages/research/src/private.ts]
---
# research

For each `research` Work and each scheduled `brainstorm`. It judges no finding, and starts a Work only for a Project that is [given to the Host](docs/rounds.md#give-a-project-to-the-host).

## How it works

A client asks for a result; the row reads it off the Work and keeps it once the Work has ended. A client [marks](docs/results.md#the-mark) what became of it with `research.change`. `research.cleanable` says which [raw text may go](docs/cleaning.md); `research.clean` removes it once the operator allows it.

It also reads the files of the [directions of research](docs/directions.md), for the operations and for the dashboard, and writes what the operator says of them.

The second row, `research-flow`, looks about once a minute at the Topics of the Projects that are given to the Host. It sends the Questions that wait as a [round](docs/rounds.md), follows them and writes down when the answers are there.

## Contract

- The Work and its final text stay the evidence. The marks are kept nowhere else.
- No raw text is removed without `delete: true` both in the settings and in the call.
- Of the files of the directions the operations write only a new one in `inbox/`, and change none. Of these they remove [what a broken-off write left](docs/directions.md#hand-in-what-the-operator-said).
- The row `research-flow` writes only `research/state/` and lines at the end of `research/events.jsonl`. The round is in the state before its first Work is submitted, and a kill asks no Question twice.
- No Task of a round goes out with [what is private](docs/rounds.md#what-is-not-sent), and no reason repeats a word of a file.
- Tasks, final results, reviews, reports of code Attempts, output of Checks and records are never removed.

## Find what you need

| You want to | Read |
| --- | --- |
| Mark a result | [Results and their marks](docs/results.md) |
| Read a direction or a Topic, or hand in what the operator said | [Directions of research](docs/directions.md) |
| Let the Host ask the Questions of a Topic, take that back, or see why a Topic stands still | [The rounds of a Topic](docs/rounds.md) |
| Know what cleaning removes, and when | [Cleaning](docs/cleaning.md) |

## Settings

An edit applies when the Host starts again. Row `research`:

| Field | Default | Meaning |
| --- | --- | --- |
| `overdueDays` | `2` | Days after its end until a result without a mark is overdue |
| `keepDays` | `{ websiteLogs: 7, logs: 30, reports: 30 }` | Days that each kind of [raw text](docs/cleaning.md) is kept |
| `delete` | `false` | `true` lets `research.clean` remove text for good |

Row `research-flow`:

| Field | Default | Meaning |
| --- | --- | --- |
| `everySeconds` | `60` | Seconds from one look at the Topics to the next, 1 to 86,400 |
