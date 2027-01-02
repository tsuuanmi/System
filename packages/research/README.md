---
summary: Keeps what each research result says and what became of it, removes old raw text, reads the directions of research, does what the operator says of them, has their first outlines written, asks the rounds of a Topic, has them judged and writes its report
covers: [packages/research/src/index.ts, packages/research/src/private.ts]
---
# research

For each `research` Work and each scheduled `brainstorm`. It starts a Work only for a Project that is [given to the Host](docs/rounds.md#give-a-project-to-the-host).

## How it works

A client asks for a result; the row reads it off the Work and keeps it once the Work has ended. A client [marks](docs/results.md#the-mark) what became of it with `research.change`. `research.cleanable` says which [raw text may go](docs/cleaning.md); `research.clean` removes it once the operator allows it.

It also reads the files of the [directions of research](docs/directions.md), for the operations and for the dashboard, and leaves what the operator says of them in a file each.

The second row, `research-flow`, looks about once a minute at the Projects that are given to the Host. It first [carries out what the operator said](docs/directions.md#when-the-host-carries-a-word-out) and puts [what they approved on the work list](docs/report.md#what-the-operator-approved). Then it takes the Topics: it sends the Questions that wait as a [round](docs/rounds.md), follows them, and has the round [judged](docs/judgement.md) once the answers are there: a Work says what stands, and the row writes that into the outline and asks what follows. Beside the rounds another Work writes the [report](docs/report.md) of the Topic, and the row puts it on its page and offers the best of what came of it. Last it has the [first outlines](docs/outlines.md) of an approved direction written by a Work, and puts them in their files.

## Contract

- The Work and its final text stay the evidence. The marks are kept nowhere else.
- No raw text is removed without `delete: true` both in the settings and in the call.
- Of the files of the directions the operations write only a new one in `inbox/`, and change none. Of these they remove [what a broken-off write left](docs/directions.md#hand-in-what-the-operator-said).
- The row `research-flow` writes `research/state/`, lines at the end of `research/events.jsonl`, the outline of a Topic whose round was judged, of which [a point is settled or opened again](docs/rounds.md#when-a-point-is-settled) or that got feedback, the marks of the results that the judgement read, and for a [report](docs/report.md#where-it-goes) the page in `learning/`, `research/outcomes.yml` and `research/held.yml`. For the [first outlines](docs/outlines.md#what-is-written) of a direction it writes new files in `research/topics/` and `outlined` in the direction. For a word of the operator it writes `research/directions/`, the two lists of outcomes and `inbox/taken/` or `inbox/refused/`, and for an approved outcome an item of the work list, which it [takes back](docs/report.md#what-the-operator-approved) when the operator turns the outcome down. It does this in no Project that is not given to the Host. A round, and each try of a judgement, a report or the first outlines, is in the state before its Work is submitted, and a kill asks for none twice.
- The answer of a judgement, a report or the first outlines is data: it changes what the rules of [the first](docs/judgement.md#what-follows-from-an-answer), [the second](docs/report.md#what-is-checked) and [the third](docs/outlines.md#what-an-answer-must-hold) name. It is refused whole where it breaks one, unless that rule leaves out a part alone.
- No Task of a round, a judgement, a report or the first outlines goes out with [what is private](docs/rounds.md#what-is-not-sent), and no reason repeats a word of a file.
- Tasks, final results, reviews, reports of code Attempts, output of Checks and records are never removed.

## Find what you need

| You want to | Read |
| --- | --- |
| Mark a result | [Results and their marks](docs/results.md) |
| Read a direction or a Topic, or hand in what the operator said | [Directions of research](docs/directions.md) |
| Let the Host ask the Questions of a Topic, take that back, or see why a Topic holds or stands still | [The rounds of a Topic](docs/rounds.md) |
| Know when a new direction gets its outlines, or see why it has none | [The first outlines](docs/outlines.md) |
| Know how a round is judged, say where, or see why it was not | [How a round is judged](docs/judgement.md) |
| Know when a report is written, what is offered of it, or see why none was | [The report of a Topic](docs/report.md) |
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
| `holdAt` | `3` | The number of results waiting for the operator from which a direction [holds](docs/rounds.md#when-a-topic-holds): its Topics open no round of their own, and a [Schedule](../schedule/docs/a-firing.md#when-a-direction-holds) asks none of its Questions of them. `0` holds nothing |
| `judge` | none | `{ repository, ref }`: [where the rounds are judged](docs/judgement.md#say-where-it-runs) and the reports and first outlines written. `ref` is `HEAD` without one |
