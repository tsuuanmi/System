---
summary: How the Host asks the Questions of a Topic round after round, how a Project is given to it and taken back, when a Topic holds for the operator, and why one stands still
covers: [packages/research/src/flow.ts, packages/research/src/rounds.ts, packages/research/src/turn.ts, packages/research/src/question.ts]
---
# The rounds of a Topic

A round is the Questions of a Topic that are asked together, each as a `research` Work. The Host sends them, follows them, writes down when the answers are there and has the round [judged](judgement.md); the judgement gives the Questions of the next one, [three of the Topic's own for a point at most](#when-a-point-is-settled). Until `ended` is in the state nothing more is asked under the Topic. Beside the rounds it has the [report](report.md) written. A Topic of which no Question waits stands still, and says so, or is [done](#when-a-point-is-settled): what waits stands in its state, and each judgement puts [up to two Questions](judgement.md#what-follows-from-an-answer) in the place of those.

## Give a Project to the Host

Write `projects/<project>/research/flow.yml` in the Host home:

```yaml
by: host
aDay: 6
```

`aDay` is how many of its own Questions each Topic may ask in a UTC day, 12 without it. An outline with `a_day` has its own number.

- **The Project then belongs to the Host alone.** A program outside the Host that asks the same Topics must leave the Project alone from that moment: two writers of one state, outline, page or list of outcomes lose what one of them wrote.
- **Take it back** by removing the file or writing another word after `by`. The file is read at each look, so neither needs a restart. A look that is going on may still send its Questions; Works that run go on. The state stays in its form, and the key of a Question is the same in both programs, so neither asks again what the other asked. Look first that [no word is half done](directions.md#when-the-host-carries-a-word-out) and [no outcome half moved](report.md#what-is-offered).
- A release of the Host without this row asks nothing, whatever the file says: take the Project back before you go back to one.

## What a look does

About once a minute the Host [carries out what the operator said](directions.md#when-the-host-carries-a-word-out), puts [what they approved on the work list](report.md#what-the-operator-approved), and then takes each Topic whose outline is `active` and whose direction is `approved` one step on. An approval or a pause that still waits in `inbox/` counts as done, of several the last one said:

1. **It follows the round that is open.** A Question without a Work is submitted, and the status and result of each Work are written down.
2. **It takes in what others asked under the Topic.** A Work asked by hand joins the open round or opens one. One of a Schedule joins an open round, and opens one when it waited for more than 6 hours and the Topic does not [hold](#when-a-topic-holds). The first round of a Topic takes in at most 12 results from before `since` of the outline, the newest of each title. It finds all of these [by the topic of their Work](#which-topic-a-result-is-of).
3. **It opens a round** where none is open and the Topic does not [hold](#when-a-topic-holds): with the Questions of `waiting`, as many as the day leaves. What was asked by hand or by a Schedule does not count. Before that it drops those over [the limit of their point](#when-a-point-is-settled), and may end the Topic.
4. **It writes `answered`** once every Work has ended, or 6 hours after a Worker began on the newest one that still runs: the start of the first Attempt of its Work counts. While a Work has no Attempt yet the round stays open, however long ago it was sent. A later answer is still written down, and counts where the round is not yet being judged or is [asked for anew](judgement.md#when-a-round-is-not-judged) after two refusals.
5. **It has the round judged**, over several looks, and goes on with the next one at the look after: [how](judgement.md).

In the same looks it has the [report](report.md) written, also of a Topic that is `done` until its last one is. After the Topics it sorts which outcomes of the Project are offered, and has the [first outlines](outlines.md) of an approved direction written.

`research/state/<topic>.json` holds the rounds. `research/events.jsonl` gets one line for each word of the operator, for each Question that is sent or taken in, [those of a judgement](judgement.md#what-follows-from-an-answer), [those of a report](report.md#where-it-goes) and [that of the first outlines](outlines.md#what-is-written). When somebody else writes the state during a look, the look ends there and the next one goes on from what they wrote.

## Which Topic a result is of

The one its Work was submitted with. A Schedule gives the Topic that [the file of the Question names](../../api/docs/schedules.md#change-a-question). **A scheduled Work that was admitted without a topic stands under the name of its Schedule**, also where the file of its Question names a Topic now: only a Topic of that name takes it in, or one whose outline lists that one in `from`.

## When a point is settled

A Topic asks at most three Questions of its own for one point, counted from the operator's last word on the Topic. Those of the running round and those that wait count. A Question by hand, of a Schedule or for a page read whole (`page`) does not, and has no such limit.

- **Once the three are judged** an open point becomes `not-found`. One that is partly answered keeps its answer and what is `missing`, and is settled too. So is one that is partly answered after it was asked for twice, by anybody, [in the wording it has](judgement.md#what-follows-from-an-answer).
- **A Topic is `done`** when nothing waits and each of its points is answered, not found or settled in this way. A judgement says so, or a look that finds no open round. While the Topic [holds](#when-a-topic-holds) with a Question waiting, that look changes nothing.
- **A word of the operator on the Topic**, in `feedback` of its outline, lets three more be asked for each point. What was not found is `open` again, and a `done` Topic with such a point or a partly answered one is `active`. A word on the direction does neither. The Host acts on a word once, at a look where the direction is approved, and not while it waits in `inbox/`.
- **The word asks nothing by itself:** a Topic that it opened stands still until a Question waits or is asked by hand.
- A new wording of a point gives it no new Questions.

The state keeps `heard`, the `at` of the word that was acted on, and `own_from`, the number of rounds there were then. A second word with the same `at`, such as the same day without a time, is not noticed. In a state without `heard`, a word that a round followed is an old one: it opens nothing, and the rounds since it count.

## When a Topic holds

Research rests while nobody uses what it found. A direction holds while at least three results of the kind `development` or `operations` are `proposed` under the Topics whose outline names it; the setting [`holdAt`](../README.md#settings) has another number. Each of these Topics then opens no round of its own Questions, unless the operator said something since its newest such round began. They stay in `waiting`. A [Schedule](../../schedule/docs/a-firing.md#when-a-direction-holds) passes over its Questions of these Topics by the same count, in any Project, and goes on as soon as fewer results wait: a word that answers no result changes nothing for it.

- **Each word of the operator lets every Topic of the direction ask one more round,** at the next look where the day leaves a Question, also while three results still wait: the approval of the direction, feedback on it or on one of its Topics, and an answer to a result of one, an insight too, also that a result which is `done` was used or not used. It counts from its `at`, also while its file waits in `inbox/`. A word that has only a day counts from the begin of that day in UTC.
- **No word** is the mark `done` on a result, which a session sets by itself, and a pause. A `done` result without a word on its use does not count among the results that hold the direction, and that it [counts as not used](directions.md#hand-in-what-the-operator-said) after seven days is no word either.
- A Topic that has asked no round of its own yet opens its first.
- **Never held** are a Work asked by hand, which opens or joins a round as ever, and the judgement of a round that is open. An answer of a Schedule that was asked before opens no round while the Topic holds, and joins the next one. A round by hand or of a Schedule's answers uses up no word.

## What is not sent

The Task of a Question that would hold one of these is not sent, and the Topic stands still until the text is changed: an email, a path of a home, a numeric address, the name of this machine, a login of the user the Host runs as, an Account, a Work ID, or a word that the direction lists under `private`. These are found by their form and as whole words: a name that is written in another way is not. A login is the name of that user before a machine, as `name@machine`, or as the owner of a home, as `~name`. The name alone is a word like any other, and stays. A claim, an answer to another point, a site that did not open or the title of an earlier Question is left out of the Task instead when it holds one, and the Question is sent. The [warning for each research](../../../docs/operations/ask-for-research.md) holds here too.

**The Task of a judgement, a report or the first outlines is sent all the same.** For these [the words of more directions](outlines.md#what-is-private-here) count, and none is sent while one of those cannot be read. In what it takes from the direction, the outline, the state, the answers, the outcomes and the present report, `[private]` stands in the place of each of these, and the sentence around it stays. The files keep their words, but what such a Worker writes anew, an answer of a point, a report or an outcome, can hold the mark. A path is taken out up to its closing quote, or without quotes up to the first white space that no `\` stands before: put one with a space in quotes. Give a point an ID that holds nothing private, for the judge names a point by its ID. A Topic without an outline whose name holds one is called by a number in the Task that asks for it, such as `topic-1`.

## See where a Topic stands

`topic.show` has `flow` for a Topic with an outline in such a Project: its newest round with each Question, its Work and its status, `answered`, and how many Questions are `waiting`. `judging` names the Work that judges that round now, and `judged` has of the last round that was judged how many claims came and how many of them stand. `reporting` names the Work that writes a report now, and `reported` says when the last one was written, a day where a program outside the Host wrote it, and after how many rounds. Of a long round `omitted` counts the Questions left out. `stands` says why nothing is asked, as the last look found it. What concerns no Topic alone stands in `stands` of `direction.list` too, so that it is told also where the Project has no outline: a word, an approval or the outcomes, by the Project, and [why a direction gets no outlines](outlines.md#when-none-is-written), by the direction.

| It says | Do |
| --- | --- |
| The round has its answers, and is not judged | [What the reason in brackets asks for](judgement.md#when-a-round-is-not-judged) |
| A file of a direction cannot be used, and it may list what is private | Mend that file: the reason names it, also where it is of another direction or Project. Until then no round of the Topic is judged and no report of it asked for |
| The round is judged, a point is settled, or a word of the operator opened the Topic | Nothing: the next look goes on |
| Nothing waits and every point is settled | Nothing, or [say something on the Topic](#when-a-point-is-settled) |
| The round is judged, but its results could not be marked | Do what the reason says. The next look tries again |
| No Question waits, or the number for the day is reached | Nothing |
| Results of its direction wait for the operator's answer | [Answer one](directions.md#hand-in-what-the-operator-said), or say something on the direction or a Topic of it: [each word opens one round](#when-a-topic-holds) |
| `research/outcomes.yml` cannot be used | Mend that file. How many results wait is not known, so a Topic that asked a round of its own before opens no other, and no Schedule asks a Question of a Topic with a direction |
| No new report is written, one is not yet in its place, or what came of the reports is not sorted | [What the reason in brackets asks for](report.md#when-none-is-written) |
| A word of the operator is not carried out yet | Mend the file that the reason names: [the word waits for it](directions.md#when-the-host-carries-a-word-out). The rounds go on |
| What was approved is not all on the work list | [What the reason asks for](report.md#what-the-operator-approved). The rounds go on |
| `research/inbox` cannot be used | Mend or remove the file in it that `topic.show` names in `unread`: it may be a pause, so no Topic of the Project goes on |
| The state file was changed by another writer, or the last turn did not come to its end | Nothing, unless it stays: the next look tries again |
| The outline, the direction or the state file cannot be used | Mend that file. The Host leaves a state that it cannot read as it is |
| A Question is not sent, or has no text in a field | Of a waiting Question, change it in the state, or what its Task takes from the outline or the direction. A Question of a round has its Task stored with it: change that one in the state. The number counts from 1 |
| The Host did not take a Question | Do what the reason says. The same Question is sent again at the next look |

A fault of `research/inbox` stops the Project, one of `research/outcomes.yml` the next own round of each of its Topics that asked one before, and a turn that did not come to its end every Topic. Any other stops its own Topic only.
