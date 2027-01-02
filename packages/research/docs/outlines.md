---
summary: When the Host has the first outlines of an approved direction written, what the answer must hold, what is written, and what to do when none is
covers: [packages/research/src/outlines.ts]
---
# The first outlines of a direction

For a Project that is [given to the Host](rounds.md#give-a-project-to-the-host), one Work of the Workflow `investigate` proposes the outline of each Topic of a direction that has none, and perhaps of a new one. A program checks the answer and writes the files. The Work gets [one Task](../src/outlines.ts) that holds all it needs: what the operator wrote in the direction and said of it, what is in place and what is not of interest, and of each Topic the Questions asked and the report of now. It runs [where the rounds are judged](judgement.md#say-where-it-runs), under the name of the direction as its Topic.

## When it is asked for

At the end of a look, after [the words of the operator](directions.md#when-the-host-carries-a-word-out) and the Topics, for each direction that is `approved` and can be read, where

- it lists a Topic without a file in `topics/`, or a Topic of another Project that no outline names in `from`; or
- it has no `outlined`.

A direction has at most two Topics that a program thought of: the outlines of it with `made`. Where it has two, a new one is not asked for, and a direction that lacks nothing else gets no Work. A Topic of another Project gets no outline itself: a new Topic here uses what it found, and names it in `from`.

An outline is not written over, also one that cannot be used.

## What an answer must hold

- One outline for each Topic that the Task names as one without, and at most as many new ones as there is room for. At least one new one, where a Topic of another Project is listed or no other outline is asked for.
- `title`, to 110 characters. `serves` in Vietnamese for the operator, and `serves_en`, the same in English for the Workers, to 600 each.
- Three to eight points, each with `ask` in Vietnamese, 11 to 600 characters, and `ask_en`, 11 to 399. A program knows a Vietnamese text by its letters, and does not compare the two.
- One to eight kinds of source in `accept` and in `reject`, to 300 characters each, and `why` to 600.
- Nothing that [is private](rounds.md#what-is-not-sent), and no `[private]`.
- For a new Topic a title that [a name can be made of](directions.md#when-the-host-carries-a-word-out), which is not that of another outline of the answer, nor of a Topic that has an outline, a state or a report.

An answer that breaks one is refused whole and asked for once more with the reason, and so is a Work that did not succeed. **After the second nothing is written, and no later look asks again until the direction says something else**, such as new feedback on it. An approval or a pause alone is no such change. When the direction changes while a Work runs, its answer is not used, and a new one is asked for.

## What is written

1. `topics/<topic>.yml` for each, with its points `open`, and `made` in a new one.
2. `outlined`, the time, in the file of the direction. Its other fields and comments stay.
3. One line `outline` in `research/events.jsonl`, with the Work and the Topics.

Until then `research/state/.outlines-<direction>.json` holds what was asked and what was taken, so a stop anywhere loses nothing and writes nothing twice. Nothing is written while the direction is not approved, or while a pause of it waits in `inbox/`: an answer that came is used once it is approved again.

The next look takes the new Topics as any other. It sends the Questions that wait and [takes in what was asked before](rounds.md#what-a-look-does). It plans none: a Topic with neither stands still, and says that no Question waits.

## When none is written

`stands` of `direction.list` names the direction and says why:

| It says | Do |
| --- | --- |
| The row has no setting `judge`, or it names no commit | [Set it](judgement.md#say-where-it-runs), and start the Host again |
| The Host did not take the outlines | Do what the reason says. Each look asks again |
| A reason, and that it is asked for again once the direction changes | Say on the direction what is wanted, with `research.say` and `feedback`: the next look asks anew |
| It has two Topics already that a program thought of | Name the Topic of the other Project in `from` of an outline, or take it out of the direction |
| An outline of the Project, `research/inbox` or what the direction lists cannot be used | Mend that file. `unread` of `direction.list` names one that cannot be read |
| What the Host remembers of them cannot be read | Remove `research/state/.outlines-<direction>.json`: the next look begins again |
