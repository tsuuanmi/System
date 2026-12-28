---
summary: What the page Research shows of insights, Questions and answers, and the form of the files of learning
covers: [packages/ui/src/learning.ts, packages/ui/src/page/script/research.js, packages/ui/src/page/script/schedules.js, packages/ui/src/page/script/answer.js, packages/ui/src/page/style/research.css, packages/ui/src/page/style/answer.css]
related: ["[[packages/ui/docs/change-schedules]]", "[[packages/schedule/README]]", "[[packages/ui/docs/what-it-shows]]"]
---
# Research

Part of [ui](../README.md). With several Projects a filter holds for all three parts.

- **Insight and Learning**, only with the setting `schedules`: what the answers taught, from the [files of `learning`](#the-files-of-learning), the newest first. A press shows why, what to do, the source and the note.
- **Questions**: a fold for each Schedule in use, the one that asks next first, with its Questions as they come next.
- **Answers**, newest first. A press reads the whole text. A Worker wrote it, with words of websites, so HTML in it is letters, characters that turn the direction of writing are taken out, and the address of a link is always seen.

Without `schedules` the page reads no file. A Schedule then has neither cadence nor Questions, and its Project is that of its last Work: "No project known" where that was not read.

## What a Schedule says of its Questions

A cadence is said in words where they are true of the expression, in the time zone of the Host, and else as it is written behind "Expression".

- **When it comes next** is "about" after the first, since a Question that fails is asked again and moves the others.
- **A time that cannot be told is left out**, and so is how often a Question comes back where the calendar does not tell it.
- **A Question whose Task the Host refuses** stops the Schedule, since the Host asks that one again each time. The page says why, and neither it nor any after it has a next time.
- Files that the Host does not ask are named. At most 200 files of a Schedule are read, and the rest counted.

Paused and deleted Schedules stand in a fold each, where they can be [taken up again or put back](change-schedules.md).

## The files of learning

`<Host home>/projects/<project>/learning/<topic>.yml` holds what the answers on one Topic taught. A pass outside the Host writes it, whole and by a rename; the page writes none.

| Key | Holds |
| --- | --- |
| `topic` | The name of the file without `.yml` |
| `title` | The title of the Topic |
| `updated` | When it was written, an ISO time |
| `work` | The ID of the Work that wrote it |
| `insights` | 0 to 3 of: `learned`, `why`, `do` (what to do, or `null`), `source` (an `https` address) and `since` (a day, `2026-01-14`) |
| `note` | Markdown: headings, lists, quotations, bold, tables of at most 3 columns, and footnotes, `[^1]` with a line `[^1]: <text or link>` |

- A file over 1 MiB, one that is a link, does not parse or has a wrong field is left out whole, and named on Research with why and no word of it. A field that is not listed here is passed over.
- A directory `learning` that is a link is not followed. Of one with over 200 files the first 200 by name are read, and Research says how many are not.
- A Topic without insights shows nothing.
- In a note, a wider table stands as it is written, and a quotation that begins with `[!word] Title` begins with the title in bold.
