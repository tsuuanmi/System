---
summary: When the Host writes the report of a Topic, what it checks of it, where the page and its outcomes go, which outcomes are offered, and what to do when none is written
covers: [packages/research/src/report.ts, packages/research/src/outcomes.ts, packages/research/src/records.ts]
---
# The report of a Topic

For a Project that is [given to the Host](rounds.md#give-a-project-to-the-host), one Work of the Workflow `investigate` writes the report of a Topic from the claims that stand. A program checks it, adds how the research was made and which Questions were asked, and writes the page, its insights and the outcomes that wait for the operator. The Work gets [one Task](../src/report.ts) that holds all it needs, and runs [where the rounds are judged](judgement.md#say-where-it-runs).

## When one is written

A report begins only when the newest round is judged and none is out:

- **The first**, once at least half of the points are no longer open, or after the third round.
- **A later one**, when a round was judged since and the last report is from an earlier UTC day. An outline with `a_day` gets one after each round.
- **The last**, when the Topic is `done` and the last report was asked for before that.

The next round does not wait for it, and a report that is late or refused stops none. It tells what stood when it was asked for: what a round brings meanwhile is for the next one. For a Topic that is paused a report rests too.

## What is checked

An answer that breaks one of these is refused:

- One note that begins with its summary, has the section `Các phát hiện` and a source, and at most 3,200 words before its first footnote. The program counts them.
- Each address is one that a claim cites, the beginning of one or a page below one. Each footnote stands in the text and has its source, and there is no code, HTML, embedded file, hidden comment or link into a vault.
- At most three insights, each from a source of the claims. **One with a figure that does not say what it was measured on is left out**, and the report stands.
- Of each of the first four outcomes a kind, a reason and a point of the outline, and of a `development` what is measured. One that rests on open points alone is left out, unless it is a `development`, which can be a trial.
- The page as a whole, by [the reader of the dashboard](../src/learning.ts).

With the parts of the program a page stays under 20,000 characters. Where there is no room, the oldest Questions leave the appendix first, then the oldest changes of the outline, and a line says how many. What the outline or a title says stands there without marks that would make a link or code of it.

## Where it goes

| File of the Project | What is written |
| --- | --- |
| `learning/<topic>.yml` | The page, whole. A field that the program does not know stays |
| `research/outcomes.yml` | The outcomes that are offered, and those that have an answer |
| `research/held.yml` | The outcomes that wait behind them |
| `research/events.jsonl` | `report`, `outcome` for each new one, and `offer` for each that is offered or no longer is |

At most two new outcomes of a report are taken, and none where four of its Topic wait. One that says what another of the Project said is no new one, whatever became of that. A number is not given again while the old entry stands in one of the two files or among the last records.

## What is offered

At each look, of each direction at most three things to do and two insights wait for the operator:

1. The best of each Topic comes before the second of any, for things to do and for insights each.
2. Among these, and within a Topic, what was offered already comes before what is new, then the better evidence, then the older.
3. One of very low evidence, or one that says the same as another that is offered, is held.

A held one comes up when an answer makes room or its evidence gets better: its level is that of the weakest point it rests on. An entry stays where it is when it has no ID of its own or the outline of its Topic cannot be read.

A stop between the two files leaves `research/state/.outcomes.json`, and the next look at the Project finishes it. While that file is there, an outcome can be missing from both lists or stand in both: let a look finish it before you take the Project back.

## When none is written

An answer that is refused, or a Work that did not succeed, is asked for once more with the reason. After a second one the present page stays as it is. `stands` of `topic.show` says why, beside what it says of the round:

| In brackets | Do |
| --- | --- |
| A reason with a time | Nothing: it starts again with two new tries after the next round, or from that time on once no round is out. When it fails each time, read the answers of these Works with `work.list` and `artifact.read` |
| The row has no setting `judge`, or it names no commit | [Set it](judgement.md#say-where-it-runs), and start the Host again |
| The Host did not take the report | Do what the reason says. Each look asks again |
| No claim stands that names a source | Nothing: there is nothing to write it from |
| A file cannot be used | Mend that file. No Work is asked for until then |

`the new report is not yet in its place` says that a report was taken and a file could not be written: mend what the reason names, and the next look goes on. `what came of the reports is not sorted` says it of the two lists.
