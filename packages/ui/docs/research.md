---
summary: What the page Research shows, and the form of the files of learning
covers: [packages/ui/src/learning.ts, packages/ui/src/page/script/research.js, packages/ui/src/page/script/schedules.js, packages/ui/src/page/script/answer.js, packages/ui/src/page/script/report.js, packages/ui/src/page/style/research.css, packages/ui/src/page/style/answer.css, packages/ui/src/page/style/report.css]
---
# Research

Part of [ui](../README.md). The list has "What is new", which holds every insight, the newest first, and then each Project with its topics: the short name and the day of the last answer or insight. A topic whose file of learning was left out has "Report not read" in the colour of a fault, and its page says why; a file whose name no topic has stands below the topics with the reason. Without the setting `schedules` there are no insights, reports, cadences or Questions, and a topic says that its report is not known. "What is new" says that what was learned is not known, then and where a file of learning was left out or not read, and why. Its row has the number of insights, but none where that would be 0 and a file was left out or not read.

A Worker wrote the answers and the notes, with words of websites. So HTML is shown as letters, and only an `http` or `https` address is a link. An answer shows the whole address of a link, a report its site.

**An answer** shows its text first. A quotation with the address of its source is not in it, whether the citation check could read that page or not: a small number stands at the end of the words before it, and a press on that opens the list at the source. "Sources" at the end has one line for the check, and each source with its passages, those with a passage not found first. It is open where a passage was not found, not opened or not checked. Each such passage says which, or their source does once where nothing of it was opened or checked. A quotation that the check does not list with a source stays in the text, and a line below the text counts those without an address, which are not checked. An answer from a Host that does not tell the passages is shown as it was written.

## A topic is its report

The report is the note of the topic. Its line says the day of the last answer or insight, and one minute for 220 words. A topic without a note says "No report yet." and shows all that belongs to it. Where its file was left out, or may be one that was not read, it says that the report and what was learned are not known, and why.

- **A heading stands beside its text** where the column of the report has 860 px or more, and else above it. One of level 3 stays in view while its text scrolls.
- **The contents** are the headings of the levels 2 and 3, with the one that is being read marked. From 1320 px on they stand beside the report, and else folded under its box.
- **A small number** is a footnote. A press on it, or a pointer that rests there, shows the source; one higher than the window scrolls. "Sources" at the end has them all, and each that has a number in the text leads back to the first.
- **Behind the report** stand Questions, Answers and Learned, each with its number, and each question and answer with its whole title, as far as two lines hold it: "3+" when more were not read, "not known" when none was. Questions that were not read count for each topic they may be of: all when the settings could not be read, and those of the same Project when a Schedule could not be read, has more than were read or is not in the settings. Each has an address of its own, as the topic has. None of the three is shown where no Schedule stands at the topic, no answer was read or is named in its file, and it has no insight, unless its questions are not known.

## Questions

A next time is "about" after the first, since a Question that fails is asked again. **A Question whose Task the Host refuses stops its Schedule**, since the Host asks that one again each time: the page says why. Correct it or rest it. Where the Questions of a Schedule could not be read, the row of its topic says so in place of the day.

## What belongs to a topic

- **A Question**: the topic that its file name gives, by the [rule of `reports`](../../reports/README.md#questions). A Schedule whose Questions are not known, or that has none, stands at the topic of its own name.
- **An insight and the note**: the file of learning, which also gives the title.
- **An answer**, the first that holds: the topic whose file names its Work in `answers`, of the Project of the answer where it has one; that of the Question in use of its Project with its title; the `topic` of `research.list`, unless that is a Schedule in use of its Project with Questions of other topics. Else it stands under "Other answers". The Questions of a paused or deleted Schedule are not read, so they place no answer. The Host gives the first 200 characters of a title: Questions of different topics that are the same up to there place none either.

What has no Project stands under "No project". The page reads the last 100 answers and says when there are older ones.

## The files of learning

`<Host home>/projects/<project>/learning/<topic>.yml` holds what the answers on one Topic taught. A pass outside the Host writes it, whole and by a rename; the page writes none.

| Key | Holds |
| --- | --- |
| `topic` | The name of the file without `.yml` |
| `title` | The title of the Topic |
| `answers` | May be left out: the IDs of the Works whose answers belong to the Topic, at most 500 |
| `updated` | When it was written, an ISO time |
| `work` | The ID of the Work that wrote it |
| `insights` | 0 to 3 of: `learned`, `why`, `do` (what to do, or `null`), `source` (an `https` address) and `since` (a day, `2026-01-14`) |
| `note` | Markdown: headings, lists, quotations, bold, tables, links and footnotes: [the forms](#the-forms-of-a-note) |

A file over 1 MiB, one that is a link, does not parse or has a wrong field is left out whole, and Research says why. At most 200 files of a Project are read. A file that only names a Topic has `topic` and `title`, and may have `answers`: the other four are then all left out.

## The forms of a note

| Part | Its form |
| --- | --- |
| The box at the top | A callout at the beginning, `> [!summary] Conclusion`, with its lines after `>`. Else what stands under the first heading, or before it |
| A heading | `##` and `###` are in the contents, deeper ones are not. `#` counts as `##` |
| A table | Any number of columns; a wide one scrolls in its frame |
| A footnote | `[^1]` in the text, and a line `[^1]: [title](https address), opened 2026-12-29`. The words before the day may be in any language |

A footnote of another form shows its text and its link as they stand. The numbers follow the order of the lines of the footnotes. A backslash before a sign of punctuation is not shown, except in code: `\$` reads "$", also in an answer.
