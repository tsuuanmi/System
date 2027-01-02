---
summary: When the Host writes the report of a Topic, what it checks of it, where the page and its outcomes go, which outcomes are offered, what becomes of an approved one, and what to do when none is written
covers: [packages/research/src/report.ts, packages/research/src/outcomes.ts, packages/research/src/records.ts]
---
# The report of a Topic

For a Project that is [given to the Host](rounds.md#give-a-project-to-the-host), one Work of the Workflow `investigate` writes the report of a Topic from the claims that stand. A program checks it, adds how the research was made and which Questions were asked, and writes the page, its insights and the outcomes that wait for the operator. The Work gets [one Task](../src/report.ts) that holds all it needs, with `[private]` in the place of [what is private](outlines.md#what-is-private-here), and runs [where the rounds are judged](judgement.md#say-where-it-runs).

## When one is written

A report begins only when the newest round is judged and none is out:

- **The first**, once at least half of the points are no longer open, or after the third round.
- **A later one**, when a round was judged since and the last report is from an earlier UTC day. An outline with `a_day` gets one after each round.
- **The last**, when the Topic is `done` and the last report was asked for before that.

The next round does not wait for it, and a report that is late or refused stops none. It tells what stood when it was asked for: what a round brings meanwhile is for the next one. For a Topic that is paused a report rests too.

**A page that somebody else writes meanwhile stays.** The page names in `work` the Work that wrote it. When that is another one than at the begin of a report, the report is dropped with its outcomes, and the rules above say whether a new one is due. This is for a Project that was taken back and is given again. Another change of the page, with the same `work`, is not noticed: the report takes its place.

## What is checked

An answer that breaks one of these is refused:

- One note that begins with its summary, has the section `Các phát hiện` and a source, and at most 3,200 words before its first footnote. The program counts them. The Task asks for at most 2,000.
- Each address is one that a claim cites, or of a page above or below it: the same host, and whole parts of the path. Marks of a sentence or of Markdown around it do not count. Each footnote stands in the text and has its source, and there is no code, HTML, embedded file, hidden comment or link into a vault. An address that the Task gave with `[private]` in it stands whole on the page.
- At most three insights, each from a source of the claims. **One with a figure that does not say what it was measured on is left out**, and the report stands.
- Of each of the first four outcomes a kind, a reason and a point of the outline, and of a `development` what is measured. One that rests on open points alone is left out, unless it is a `development`, which can be a trial.
- The page as a whole, by [the reader of the dashboard](../src/learning.ts).

With the parts of the program a page has fewer than 30,000 characters, and a report that would make it longer is refused. The appendix, the Questions and the changes of the outline, gets what the text and the section on the way of working leave of 19,900 characters: a page with a short text stays under 20,000. Where there is no room, the oldest Questions leave the appendix first, until their list has 3,000 characters, then the oldest changes of the outline, and a line says how many. The list of the Questions has room for these 3,000 below a text of any length. What the outline or a title says stands there without marks that would make a link or code of it.

## Where it goes

| File of the Project | What is written |
| --- | --- |
| `learning/<topic>.yml` | The page, whole. A field that the program does not know stays |
| `research/outcomes.yml` | The outcomes that are offered, and those that have an answer |
| `research/held.yml` | The outcomes that wait behind them |
| `research/events.jsonl` | `report`, `outcome` for each new one, and `offer` for each that is offered or no longer is |

At most two new outcomes of a report are taken, and none where four of its Topic wait. Each goes into `held.yml` first, and [the choice below](#what-is-offered) says whether it is offered. One that says what another of the Project said is no new one, whatever became of that. A number is not given again while the old entry stands in one of the two files or among the last records.

## What is offered

At each look, of each direction at most three things to do and two insights wait for the operator:

1. The best of each Topic comes before the second of any, for things to do and for insights each.
2. Among these, and within a Topic, what was offered already comes before what is new, then the better evidence, then the older.
3. One of very low evidence, or one that says the same as another that is offered, is held.

**An answer alone brings none up.** One that is held comes up where there is room, and

- its evidence got better: its level, that of the weakest point it rests on, is above the one it was held with; or
- nothing in its direction is `approved`, and it was found, or a result was done, after the last answer there. Before the first answer of a direction only an `approved` one without a time keeps it back. An `approved` one whose item was removed from the work list counts for nothing here; while the list cannot be read, it counts.

A result is done from its `done_at`, a time, or without one from its answer. One that was built and is answered with `used` or `unused` is still done, and that word is no answer that keeps the others back.

An entry stays where it is when it has no ID of its own or the outline of its Topic cannot be read. While an answered one stands under such a Topic, only better evidence brings one up.

A stop between the two files leaves `research/state/.outcomes.json`, and the next look at the Project finishes it. While that file is there, an outcome can be missing from both lists or stand in both: let a look finish it before you take the Project back.

## What the operator approved

At each look the Host puts each outcome that is `approved` on the [work list](../../../docs/operations/list-of-the-work.md) of its Project, once: the item `research-o4` for the outcome `O4`, `when: next`, with its words as the title and in `note` when it was approved, its Topic, its reason and what is measured. What is private by its form is `[private]` there. The outcome keeps the name of the item in `item`. One that has an `item` gets no other, also when somebody removed the item from the list.

**When the operator answers `dropped` or `later` after that**, the next look takes back the item:

- **Nobody began it:** it is removed from the list, and the outcome has no `item`. The [history of the item](../../../docs/operations/list-of-the-work.md#change-the-list) stays.
- **Somebody began it:** it stays, and its note gets one line with what the operator answered. Begun is an item with a Work, a pull request, `doing`, `release`, a question or an answer, or one that [is not to do](../../../docs/operations/list-of-the-work.md#the-state), such as one that waits. The outcome keeps `item`, and in `taken_back` the time of that answer. Whoever works on it decides with the operator what becomes of it: nothing is stopped.

Approved once more, the outcome is on the list again: as an item, or with one more line in the note of the one that stayed. The last such line is what holds.

**The outcome is `done` once its item is**, by a merged pull request, a release that serves or the word `done` on the list. A Work that changed no repository is not enough, though [the list](../../../docs/operations/list-of-the-work.md#the-state) takes its item for done: it read about the thing and did not make it. `done_at` is the time at which the list says the item was done, or that of the look where the list has the day alone.

`what was approved is not all on the work list`, in `stands` of `topic.show`, says why one is not there, may still be there though it is not approved any more, or its end is not known: an outcome without words or without an ID of its own such as `O1`, or a list that refused the item. Mend what it names. The next look tries again.

## When none is written

An answer that is refused, or a Work that did not succeed, is asked for once more with the reason. After a second one the present page stays as it is. `stands` of `topic.show` says why, beside what it says of the round:

| In brackets | Do |
| --- | --- |
| A reason with a time | Nothing: it starts again with two new tries after the next round, or from that time on once no round is out. When it fails each time, read the answers of these Works with `work.list` and `artifact.read` |
| The row has no setting `judge`, or it names no commit | [Set it](judgement.md#say-where-it-runs), and start the Host again |
| A file of a direction cannot be used, and it may list what is private | Mend that file: the reason names it |
| The Host did not take the report | Do what the reason says. Each look asks again |
| The answer of the report cannot be read | Nothing, unless it stays: each look tries again |
| No claim stands that names a source | Nothing: there is nothing to write it from |
| A file cannot be used | Mend that file. No Work is asked for until then |

`the new report is not yet in its place` says that a report was taken and a file could not be written: mend what the reason names, and the next look goes on. `what came of the reports is not sorted` says it of the two lists.
