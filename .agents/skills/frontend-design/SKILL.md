---
name: frontend-design
description: Use in this repository before designing, changing or reviewing what a person sees of System - a page of the dashboard, a row, a dialog, its words, colours or layout - and when the operator says that a page is hard to read or has too many words.
---

# Frontend design

The dashboard is opened for seconds, often on a phone, by one person with several projects who wants to know what waits, what
runs and what was learned. Design for that glance: calm, few words, nothing to decode.

## 1. Look at what is there

Open the page with real data, at the sizes of [step 4](#4-look-then-take-away): made-up data hides the long title, the empty part
and the forty rows. Then read [what it shows](../../../packages/ui/docs/what-it-shows.md) and
[which file holds what](../../../packages/ui/docs/change-the-page.md).

## 2. Plan before code

Write down, in a few lines:

- **The question** that this page or dialog answers, and what the reader does next.
- **The groups as the reader has them in mind:** a Project, in it its topics or tasks, in those the single thing. The name of a
  Schedule, a file or a field is no heading.
- **One place for each fact.** Where it stands twice, one goes or becomes a link.
- **The order:** what asks for an answer, what is new, what can be looked up.

Would the same plan fit any admin panel? Then change it. Equal cards in a grid, a big number with a small label, a label over each
heading and three facts joined by dots are habits, and each needs a reason in the content.

**A new layout is seen before it is built.** The Coordinator draws two that really differ, with real data, for a phone and a
computer, and the operator picks. A fault repaired within a layout needs no choice. Such a picture shows private data: it goes to
the operator alone, never into a commit, a pull request or a published page.

## 3. Build from the parts

- **Colour and type** come from `style/base.css`, for light and dark. A colour tells a state, and a sign or a word tells it too.
  One thing on a page may be loud: what waits for the reader.
- **Few sizes of text:** a title, the text and the small text beside it, compact. Rank comes from weight and grey, not from size.
- **A row** is one short name and one fact, such as a time, with at most one sign before them. A name is the thing itself in a
  few words, not its first sentence. Take the row, the fold and the sign from `script/parts.js` and the other pages before you
  write one.
- **Few signs:** one stays only where it tells rows apart faster than the name does. A Project is a small pale dot, the same on
  every page, with its name where the reader filters. A heading of a group has words only, and a finished step no mark: only
  what failed or runs has a colour. A sign means one thing everywhere, and a screen reader and a resting pointer get its word.
- **The rest opens in layers:** the row, then on a press its details beside the list (from below on a phone), then a page of its
  own where there is much to read. Each layer adds; none repeats the one before.
- **Many things** stand in one list down the page, in groups that say what the reader does with them (waits for you, runs, done),
  each with its count and folded where it can wait.
- **A text to read**, such as a synthesis of research, is the opposite of a list: open from the start, at reading width, with
  its headings to jump by and the source of a citation one press away. What it was made from stands behind it.
- **Room:** on a computer a page fills the window and does not outgrow it: columns reach its bottom edge and each scrolls by
  itself. A line of text still ends near 80 characters, and what a finger presses is 44 px high.
- **A line, a border or a number** says something of the content, or is left out: room parts two rows as well as a line
  does, with more of it between groups than between rows. Movement only shows what a press did.
- **A new reading** leaves the open folds, the focus and what was typed.

The words are English, plain, with a capital only at the start:

- A thing has the name the operator uses for it. A button says what it does, and its result repeats the word: "Pause", "Paused".
- A state takes a word or two. If a part needs a sentence to explain it, change the part.
- A fault says what happened and what to do; an empty part, what will stand there. What was not read is
  [never told as none](../../../packages/ui/README.md#contract).

## 4. Look, then take away

Draw the page before and after with the same data, in light and dark, in the engine of the device it is read on (WebKit for Safari):
402 x 714 with touch for a phone, 1440 x 810, 1904 x 900 and half of that window for a computer, and each side of a width at which the layout changes.
See that:

- nothing that matters is cut, nothing scrolls sideways, and nothing in view is said twice;
- rows that begin alike can be told apart, and the longest title, no row, very many rows and a Host that does not
  answer still read well;
- the keyboard reaches each press, and its focus is seen, while a press of the mouse leaves no ring;
- the size you were not asked to change is as before.

Then take one thing away: a word, a line, a row. Without a browser, as in most Works, say in the report that nobody has looked; the
Coordinator looks before the merge.

The habits of step 2, a button that keeps its name and the last cut follow the skill `frontend-design` of
[anthropics/skills](https://github.com/anthropics/skills/tree/main/skills/frontend-design) (Apache-2.0), in our own words.
