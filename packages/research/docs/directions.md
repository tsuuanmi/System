---
summary: How a session reads the directions, outlines and joined reports of research and hands in what the operator said, when the Host carries it out, and what refuses it
covers: [packages/research/src/words.ts, packages/research/src/directions.ts, packages/research/src/thread.ts, packages/research/src/learning.ts, packages/research/src/inbox.ts, packages/research/src/files.ts]
---
# Directions of research

The files are `projects/<project>/research/` and `projects/<project>/learning/` of the Host home ([their form](../src/learning.ts)). Where the Host asks the Questions, it writes the [state of a round](rounds.md), what a [judgement](judgement.md), the [limit of a point or a word of the operator](rounds.md#when-a-point-is-settled) makes of an outline, the [reports and what came of them](report.md#where-it-goes), and [what the operator said](#when-the-host-carries-a-word-out). It also writes the [first outlines](outlines.md) of a direction. Every file of another Project a program outside the Host writes. The [dashboard](../../ui/docs/what-it-shows.md#research) and these operations read them with one reader, and leave the operator's words with [one writer](../src/inbox.ts).

| Operation | It gives |
| --- | --- |
| `direction.list` | The directions and the results, of one Project or of all. `waiting` gives only what waits for the operator. `stands` says [what a look left undone](rounds.md#see-where-a-topic-stands), on every page of the list |
| `topic.show` | The outline and the joined report of a Topic, what was said about it, in `refused` the feedback on it that was not carried out, and in `flow` its [newest round](rounds.md#see-where-a-topic-stands) where the Host asks its Questions |
| `research.say` | One file in `inbox/`, for one thing the operator said |

**Only a session on the Host's machine has them:** a direction can hold what is private. `local` in the [table of operations](../../api/src/index.ts) keeps them from [other machines](../../host/docs/other-machines.md). The ID of a direction alone can reach one, as the [`goal` of an item](../../../docs/operations/coordinator-notes.md#from-another-device).

`topics` of a direction has the Topics that stand under it [on the page](../../ui/docs/what-it-shows.md#research): a direction that its outline names comes before those that list it, and of these one has it, by their states. With `project` the files of other Projects are not read, so what they say of its place is not known.

## What an answer leaves out

- `unread` names each file that could not be used, with why and in no word of it. Of many, some are named and `omitted` counts the others. What stands in such a file is not known. So `topic.show` names each one of `inbox/`, whose words may be of this Topic, and while there is one it does not say of an unknown Topic that it is not there.
- A field that the reader does not know, such as `private` of a direction, is not told. An email is `[email]`; the rest of an address of the web that holds one stays. What could be an email or a part of an address is taken out: `/htmx.org@latest.min.js` stays, for no domain ends in `js`, `mjs`, `cjs` or `css`, but `/htmx.org@latest.json` and `/ann@example.com.js` become `/[email]`. Such an address does not open.
- A text over 4,000 characters is cut, and so is a long list: the entry then has `cut`, or the list `omitted`. Of feedback, amendments, new directions that wait and words that were not carried out the newest stay. The text of a report is never cut: it comes in parts, the next one from `nextOffset`. When `updated` changed between two parts, begin again.
- The Host answers these three in a thread, one call after the other. A call that takes over 20 seconds there is refused, and one whose client is gone before its turn is not carried out.

## Hand in what the operator said

```sh
system direction list --project shop --waiting true
system research say --project shop --kind approve --direction orders --seen 0123456789ab
system research say --project shop --kind answer --topic retries --result O2 --said later --seen ba9876543210
system research say --project shop --kind answer --topic retries --result O4 --said used --seen cba987654321
system research say --project shop --kind feedback --topic retries --text 'Shorter, please.'
system research say --project shop --kind direction --goal 'Why do orders get lost?'
```

`takes` of a direction or result says what it takes in its state. `seen` stands for its title and state, and for the goal of a direction or the reason and level of a result: when one of these changed since the read, the call is refused, also where the change is in a part that was cut or in an email. For its other fields, such as `measure` and `feedback`, it does not stand. Read it again and ask the operator again.

**A result that was built is asked about once more.** One of the kind `development` or `operations` that is `done` takes `used` or `unused`, and after one of them the other too. Before it is `done` it takes neither. An insight never takes `unused`, and nothing once it is `done`. While the state is `done` and its `done_at`, a time beside it in `outcomes.yml`, is more than seven days ago, the result has `unused: true`: it counts as not used. That is worked out at each read and written nowhere, and the result still takes both answers. Without a `done_at` that is a time it is told as done only.

It writes [the file of a press](../../ui/docs/answer-research.md#the-file-of-a-press) with `by: session`, and is refused where a press is: for what is not there, an answer that the result does not take in its state, a text that is empty or over 1,000 characters, and with 50 files waiting in the Project. Then nothing is written. The Project needs its folder `research/`.

The file is written as `.<id>.tmp` first. Where a writer was ended before it removed that one, a later word handed in for the Project, here or on the page, removes it once it is a day old. Of over 200 some go with each word.

**A call sent twice can leave two files.** After a late or lost answer, look with `direction.list` or `topic.show` first: what waits stands there as done. `refused` has the words of the last week that were not carried out: in `direction.list` those of each kind, in `topic.show` the feedback on the Topic. A later word about the same thing ends it.

## When the Host carries a word out

In a Project that is [given to the Host](rounds.md#give-a-project-to-the-host), each look begins with the files that wait in `inbox/`, in the order of their `at`, and of one `at` by the names of the files. In another Project they wait for a program outside the Host.

| `kind` | What it changes |
| --- | --- |
| `direction` | Writes `directions/<name>.yml` with the goal, `state: approved`, `approved` and no Topic. Its title is the file's `title`, else the begin of the goal, and its name is made of the title, with `private` in the place of what [is private by its form](rounds.md#what-is-not-sent) |
| `approve`, `pause` | `state` of the direction, and for an approval `approved` |
| `feedback` | One more entry in `feedback` of the direction or of the outline of the Topic |
| `answer` | `state` and `answer` of the outcome. One of `held.yml` goes to `outcomes.yml`. What is offered is [chosen anew](report.md#what-is-offered) at the end of that look |

Every other field stays. The file then goes to `inbox/taken/` or `inbox/refused/` [with `taken` added](../../ui/docs/answer-research.md#the-file-of-a-press), and `research/events.jsonl` gets one line `said`. In that line an email, a path of a home and what else [is private by its form](rounds.md#what-is-not-sent) is `[private]`.

**A word is refused** where its form is wrong, a file of its name is in `taken/` already, what it is about is not there, has no plain name or one too long for a file, or is a link, the outcome does not take the answer in its state, or a direction of the same name is there. The next words are carried out.

**A file that may hold a pause is not refused.** The Host knows that a file holds none only when it is a JSON map whose `kind` is a text other than `pause`. Such a file with a fault in it is refused. Any other one that cannot be read stays where it is: text that is no JSON, a map without a `kind`, a pause without its `direction`, a file over 1 MiB, a link. The other words are carried out, and no Topic of the Project goes on until somebody mends or removes that file. `topic.show` names it in `unread`.

**A word waits** while the direction, outline or list that it is about is there and cannot be used, and an answer also while it would make the list of the outcomes larger than 1 MiB. `stands` of `direction.list` and of the Topics says so, and a look after that file was mended carries the word out. The words after it do not wait.

**Each word is done once.** Before its change is written the word stands in `research/state/.word.json`, and a look that finds that file ends the word first. Let a look finish it before you take the Project back or go back to an earlier release: nobody else reads that file.

An approval or a pause holds for the rounds of the same look, and also while its file has to wait. An approval, feedback and an answer also let the Topics of a direction that [holds](rounds.md#when-a-topic-holds) ask one more round.
