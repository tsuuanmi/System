---
summary: How the Host has a round of research judged, which setting it needs, what follows from the answer, and what to do when a judgement fails
covers: [packages/research/src/judge.ts, packages/research/src/answers.ts, packages/research/src/think.ts]
---
# How a round is judged

Once a round has its answers, a program takes the claims out of them, one Work of the Workflow `investigate` says which of them their quotations carry, and a program turns that into the state of the points and the Questions of the next round. The Work gets [one Task](../src/judge.ts) that holds all it needs, and reads no file. The Task holds the title, the aim, `known`, `skip` and the feedback of the direction, the outline with its feedback and the answers of now, the claims, every Question of the Topic and the proposals. `[private]` stands there for what is private, [the words of other directions](outlines.md#what-is-private-here) too, and the answer is carried out on the files as they are.

## Say where it runs

`investigate` needs a repository that the row `work` [approves](../../host/docs/settings.md). Name it in `cordis.patch.yml` of the Host home:

```yaml
- id: research-flow
  config:
    judge:
      repository: /srv/research
      ref: bare
```

`ref` is a commit, a branch or a tag, and need not be the newest commit. What a repository tells its Workers is read with every Task, so a commit that holds almost no file costs least. The Work is listed under the Project of that repository, with the Topic of the round, and needs an Account with `investigate.report` and `tier.standard`. The [report](report.md) of a Topic and the [first outlines](outlines.md) of a direction are written there too. Without the setting the rounds are asked and answered, and rest there, and a direction gets no outlines.

## What is read

- **A claim** is the line above a quotation in the final text of a result. It is taken when the citation check found every passage of the quotation, or says of those it did not find or open that an earlier check of the Work found them, and its address is one of `https` without a bracket. Of two claims with the same words in the quotation the later counts. One answer gives at most 30, one from before the outline 12.
- **A proposal** is a line `NEXT` or `MEASURE` in the answer of a website Worker, two of an answer at most, and one that asks what another asks is left out.
- **The sites that could not be opened** come from the citation checks of these answers.

An answer of a website Worker whose text was [removed](cleaning.md) or cannot be read gives no proposal and no site. A final text that cannot be read is no empty one: the round rests until it can be.

## What follows from an answer

- **Each claim** stands as it is, or as the narrower one that its quotation carries: `told` then has the wider one. The others go to `dropped` of the round.
- **Each point** that the answer names gets its state, its answer, the claims and sources it rests on, what is `missing`, and a level that the program reckons from the kind of evidence and the doubts. An answer that calls a point open leaves one that is not. The other points with claims are weighed again.
- **A Question** of the next round is dropped, and counted in `refused`, when it serves no point, one that is answered or one that was [asked for three times](rounds.md#when-a-point-is-settled), lacks a part, is too long, holds [what is private](outlines.md#what-is-private-here) or the mark `[private]`, repeats one, or names a proposal that is not there. Two at most are kept, and they replace those that waited. The Task names the points that were asked for three times.
- **The outline** gets at most one amendment. One that would hold what is private, or the mark `[private]`, or whose `ask` is over 600 characters or `ask_en` over 299, is dropped and counted in `refused` too. The Task names these limits. `add` makes a new point with a new ID, whatever ID the answer names. `change` gives a point another `ask`. Both give it in Vietnamese, with `ask_en`, the same in English, which the judge and the websites read. An amendment without `ask_en` is taken with its `ask` alone; one without a `why`, with an `ask` or `ask_en` under 11 characters, or with an `ask` beside `ask_en` that is not Vietnamese, is left out and not counted. The point is then `open`, without its answer, claims, sources, level and what was `missing`, also where the same answer settles it; the claims stay in the state. Its [limit of three Questions](rounds.md#when-a-point-is-settled) counts on, so one that has had them becomes `not-found` at once. The same words again, by the English text where there is one, change nothing.
- **A point without an answer** that was asked for twice since the operator's last word on the Topic and since its `ask` was changed, is still `open` and is not asked again becomes `not-found`, and so does an open one that has had its three Questions. When nothing waits and [every point is settled](rounds.md#when-a-point-is-settled), the Topic becomes `done`.
- **The records** `claim`, `point` and `proposal` go to `research/events.jsonl`, and the results that were read are [marked](results.md#the-mark) `findings` with a note that names the Topic. A mark that is there stays.

The outline is written whole, with every field that the judgement does not set as it stands. When it changes while an answer is carried out, that look ends there and the next one judges with it. A field that somebody changes after the judgement is in the state, and before it is in the outline, stays as they wrote it.

## When a round is not judged

An answer that breaks a rule, or a Work that did not succeed, is asked for once more with the reason in the Task. After a second one nothing is changed: the claims, the outline and the waiting Questions stay. `stands` of `topic.show` says why:

| In brackets | Do |
| --- | --- |
| The row has no setting `judge`, or it names no commit | [Set it](#say-where-it-runs), and start the Host again |
| A file of a direction cannot be used, and it may list what is private | Mend that file. An answer that came meanwhile waits, and counts as none that was refused |
| The Host did not take the judgement | Do what the reason says. Each look asks again |
| A result or the answer cannot be read | Nothing, unless it stays: each look tries again |
| Another reason, with a time | Nothing: from that time on, 24 hours after the second refusal, a look starts it again with two new tries, and reads the answers anew. No file has to be mended. When it fails each time, look at the answers of these Works with `work.list` and `artifact.read` |

A judgement that hangs is a Work like any other: once it is [cancelled](../../../docs/operations/submit-and-follow.md), it counts as one that did not succeed.
