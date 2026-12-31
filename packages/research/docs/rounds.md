---
summary: How the Host asks the Questions of a Topic round after round, how a Project is given to it and taken back, and why a Topic stands still
covers: [packages/research/src/flow.ts, packages/research/src/rounds.ts, packages/research/src/turn.ts, packages/research/src/question.ts]
---
# The rounds of a Topic

A round is the Questions of a Topic that are asked together, each as a `research` Work. The Host sends them, follows them, writes down when the answers are there and has the round [judged](judgement.md); the judgement gives the Questions of the next one. Until `ended` is in the state nothing more is asked under the Topic. Beside the rounds it writes the [report](report.md). **It thinks of no Question itself:** a Topic of which nothing waits stands still, and says so.

## Give a Project to the Host

Write `projects/<project>/research/flow.yml` in the Host home:

```yaml
by: host
aDay: 6
```

`aDay` is how many of its own Questions each Topic may ask in a UTC day, 12 without it. An outline with `a_day` has its own number.

- **The Project then belongs to the Host alone.** A program outside the Host that asks the same Topics must leave the Project alone from that moment: two writers of one state, outline, page or list of outcomes lose what one of them wrote.
- **Take it back** by removing the file or writing another word after `by`. The file is read at each look, so neither needs a restart. A look that is going on may still send its Questions; Works that run go on. The state stays in its form, and the key of a Question is the same in both programs, so neither asks again what the other asked. Look first that [no outcome is half moved](report.md#what-is-offered).
- A release of the Host without this row asks nothing, whatever the file says: take the Project back before you go back to one.

## What a look does

About once a minute the Host takes each Topic whose outline is `active` and whose direction is `approved` one step on. An approval or a pause that waits in [`inbox/`](directions.md#hand-in-what-the-operator-said) counts as done, of several the last one said, and its file stays there:

1. **It follows the round that is open.** A Question without a Work is submitted, and the status and result of each Work are written down.
2. **It takes in what others asked under the Topic.** A Work asked by hand joins the open round or opens one. One of a Schedule joins an open round, and opens one when it waited for more than 6 hours. The first round of a Topic takes in at most 12 results from before `since` of the outline, the newest of each title.
3. **It opens a round** where none is open: with the Questions of `waiting`, as many as the day leaves. What was asked by hand or by a Schedule does not count.
4. **It writes `answered`** once every Work has ended, or 6 hours after the newest one that still runs was sent. A later answer is still written down, and counts where the round is not yet being judged or is [asked for anew](judgement.md#when-a-round-is-not-judged) after two refusals.
5. **It has the round judged**, over several looks, and goes on with the next one at the look after: [how](judgement.md).

In the same looks it has the [report](report.md) written, also of a Topic that is `done` until its last one is, and then sorts which outcomes of the Project are offered.

`research/state/<topic>.json` holds the rounds. `research/events.jsonl` gets one line for each Question that is sent or taken in, [those of a judgement](judgement.md#what-follows-from-an-answer) and [those of a report](report.md#where-it-goes). When somebody else writes the state during a look, the look ends there and the next one goes on from what they wrote.

## What is not sent

A Task that would hold one of these is not sent, and the Topic stands still until the text is changed: an email, a path of a home, a numeric address, the name of this machine or of the user the Host runs as, an Account, a Work ID, or a word that the direction lists under `private`. These are found by their form and as whole words: a name that is written in another way is not. A claim, an answer to another point or a site that did not open is left out of the Task instead when it holds one, and the Question is sent. The [warning for each research](../../../docs/operations/ask-for-research.md) holds here too.

## See where a Topic stands

`topic.show` has `flow` for a Topic with an outline in such a Project: its newest round with each Question, its Work and its status, `answered`, and how many Questions are `waiting`. `judging` names the Work that judges that round now, and `judged` has of the last round that was judged how many claims came and how many of them stand. `reporting` names the Work that writes a report now, and `reported` says when the last one was written, a day where a program outside the Host wrote it, and after how many rounds. Of a long round `omitted` counts the Questions left out. `stands` says why nothing is asked, as the last look found it:

| It says | Do |
| --- | --- |
| The round has its answers, and is not judged | [What the reason in brackets asks for](judgement.md#when-a-round-is-not-judged) |
| The round is judged | Nothing: the next look goes on |
| The round is judged, but its results could not be marked | Do what the reason says. The next look tries again |
| No Question waits, or the number for the day is reached | Nothing |
| No new report is written, or one is not yet in its place | [What the reason in brackets asks for](report.md#when-none-is-written) |
| `research/inbox` cannot be used | Mend or remove the file in it that `topic.show` names in `unread`: it may be a pause, so no Topic of the Project goes on |
| The state file was changed by another writer, or the last turn did not come to its end | Nothing, unless it stays: the next look tries again |
| The outline, the direction or the state file cannot be used | Mend that file. The Host leaves a state that it cannot read as it is |
| A Question is not sent, or has no text in a field | Of a waiting Question, change it in the state, or what its Task takes from the outline or the direction. A Question of a round has its Task stored with it: change that one in the state. The number counts from 1 |
| The Host did not take a Question | Do what the reason says. The same Question is sent again at the next look |

A fault of `research/inbox` stops the Project, and a turn that did not come to its end every Topic. Any other stops its own Topic only.
