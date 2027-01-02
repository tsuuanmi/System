---
name: frontend-design
description: Use in this repository before designing, changing or reviewing what a person sees of System - a page of the dashboard, a row, a dialog, its words, colours or layout - and when the operator says that a page is hard to read or has too many words.
---

# Frontend design

The dashboard is opened for seconds, often on a phone, by one person with several projects who wants to know what waits, what
runs and what was learned. Design for that glance: calm, few words, nothing to decode.

## 1. Look at what is there

A Coordinator that may read the dashboard opens the page with its real data, at the sizes of [step 4](#4-look-then-take-away).
A Worker, and whoever may not, draws it with made-up data that has the long title, the empty part and the forty rows. **A picture
of real data is private,** also one from step 4: it goes to the operator alone, never into a commit, a pull request or a published
page. Then read [what Home shows](../../../packages/ui/src/page/script/home.js) and
[which file holds what](../../../packages/ui/docs/change-the-page.md).

## 2. Plan before code

Write down, in a few lines:

- **The question** that this page or dialog answers, and what the reader does next.
- **The groups as the reader has them in mind:** a Project, in it its topics or tasks, in those the single thing. The name of a
  Schedule, a file or a field is no heading.
- **One place for each fact.** Where it stands twice, one goes or becomes a link.
- **The order:** what asks for an answer, what is new, what can be looked up.

Equal cards in a grid, a big number with a small label, a label over each heading and three facts joined by dots are habits, and
each needs a reason in the content.

**A new layout is seen before it is built.** The Coordinator draws two that really differ, for a phone and a computer, and the operator
picks. A fault repaired within a layout needs no choice.

## 3. Build from the parts

- **Colour, type, space and corners** come from [the standard](../../../packages/ui/docs/change-the-page.md#the-standard), for
  light and dark: a page only applies it. A colour tells a state, and a sign or a word tells it too. One thing on a page may be
  loud: what waits for the reader.
- **One plain face, and rank by weight and grey, not by size:** a report, an answer and a dialog have the sizes of every page.
- **A row** is one name and one fact, such as a time, with a sign or the dot of its Project before them. The page makes the name from the title
  ([the rule](../../../packages/ui/src/page/script/names.js)), and the whole title stands where the row opens.
  Take the row, the fold and the dot from the scripts of the page before you write one.
- **Few signs:** one in a row at most, for its state, beside the small pale dot of its Project, which is
  [the same on every page](../../../packages/ui/src/page/script/projects.js). The state is a word too, at the right. A
  heading of a group has small dim words with their number.
  A sign means one thing everywhere, and a screen reader and a resting pointer get its word.
- **The rest opens in layers:** the row, then on a press its details, beside the list or in a dialog (from below on a phone), then a
  page of its own where there is much to read. Each layer adds: of the one before it says again only the name.
- **Many things** stand in one list down the page. What runs, failed or waits for the reader has a row of its own, and what can
  wait is one row with its count, which opens as a list.
- **A text to read**, such as a synthesis of research, is the opposite of a list: open from the start, with its
  headings to jump by and the source of a citation one press away and all its sources open below it. What else it was made from
  stands behind it. A heading stands above its text, which is as wide as its column.
- **An opened thing** says its facts once, a small dim word above each value, then what happened. What failed is open, and
  an ID stands nowhere.
- **An opened task** fits one screen and nothing on it folds: two small lines of facts, its steps at once below them, then what
  failed and what waits for the operator as a whole, and of each long text two or three lines. The whole texts, the evidence and the
  figures of each step have a page of their own, one row away.
- **The steps of a task** are a timeline without any sign: at the left when each began, a thin line that joins them, then on one
  line its name and in a few words how it came out. One that only ended well has these words for a screen reader alone. A word
  says how a step stands, and only one that runs or failed has a colour. What the task used stands once, above.
- **A date is in numbers,** the day before the month: 08/01, with the year when it is another one. A time is 20:37, and both
  together are 20:37 08/01. No month and no day of the week has its name.
- **Room:** on a computer a page fills the window and does not outgrow it: a rail of the pages, a head, and at most two
  columns, the list and beside it the opened thing, that reach the bottom edge and each scroll by themselves. Within the opened thing
  nothing stands side by side but the cells of a table and the parts of one row: what belongs to it stands below it. A pane is no
  card: it has no border and no ground. What a finger presses is at least 44 px high.
- **A line, a border or a number** says something of the content, or is left out: room parts two rows as well as a line
  does, with more of it between groups than between rows. A soft ground shows the row under the
  pointer and the chosen one. Movement only shows what a press did.
- **A new reading** leaves the open folds, what was typed and the focus, which goes to the heading when its row is gone.

The words are English, plain, with a capital only at the start:

- A thing has the name the operator uses for it. A button says what it does, and its result repeats the word: "Pause", "Paused".
- A state takes a word or two. If a part needs a sentence to explain it, change the part.
- A fault says what happened and what to do; an empty part, what will stand there. What was not read is
  [never told as none](../../../packages/ui/README.md#contract).

## 4. Look, then take away

Draw the page before and after with the same data, in light and dark, in the engine of the device it is read on (WebKit for Safari):
402 x 714 with touch for a phone, 1440 x 810, 1918 x 926 and half of that window for a computer, and each side of a width at which the layout changes.
See that:

- nothing that matters is cut, the page does not scroll sideways, and no fact in view is said twice;
- rows that begin alike can be told apart, and the longest title, no row, very many rows and a Host that does not
  answer still read well;
- the keyboard reaches each press, and its focus is seen, while a press of the mouse leaves no ring;
- the size you were not asked to change is as before.

Then take one thing away from what you made: a word, a line, a row. Without a browser, as in most Works, say in the report that nobody has looked; the
Coordinator looks before the merge.

The habits of step 2, a button that keeps its name and the last cut follow the skill `frontend-design` of
[anthropics/skills](https://github.com/anthropics/skills/tree/main/skills/frontend-design) (Apache-2.0), in our own words.
