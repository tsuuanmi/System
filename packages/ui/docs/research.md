---
summary: What the page Research shows, and what belongs to a topic
covers: [packages/ui/src/page/script/research.js, packages/ui/src/page/script/schedules.js, packages/ui/src/page/script/answer.js, packages/ui/src/page/script/report.js, packages/ui/src/page/style/research.css, packages/ui/src/page/style/answer.css, packages/ui/src/page/style/report.css]
---
# Research

Part of [ui](../README.md). The list has "What is new", which holds every insight below its day, the newest first, and then each Project with its topics: the short name and the day of the last answer or insight. A topic whose file of learning was left out has "Report not read" in the colour of a fault, and its page says why; a file whose name no topic has stands below the topics with the reason. Without the setting `schedules` there are no insights, reports, cadences or Questions, and a topic says that its report is not known. "What is new" says that what was learned is not known, then and where a file of learning was left out or not read, and why. Its row has the number of insights, but none where that would be 0 and a file was left out or not read.

A Worker wrote the answers and the notes, with words of websites. So HTML is shown as letters, and only an `http` or `https` address is a link. An answer shows the whole address of a link, a report its site.

**An answer** shows its text first. A quotation with the address of its source is not in it, whether the citation check could read that page or not: a small number stands for it, and a press on that opens the list at the source. A quotation that the check does not list with a source stays in the text, and a line below counts those without an address, which are not checked. An answer that comes without a list of citations is shown as written.

**"Sources"** at its end has one line for the check, then each source with its passages, faults first. It is open where a passage was not found, not opened or not checked. Each such passage says which; where none of a source was opened, or none checked, the source says it once.

## A topic is its report

The report is the note of the topic. Its line says the day of the last answer or insight, and a minute for 220 words. A topic without a note says "No report yet." and shows all that belongs to it. Where its file was left out, or may be one that was not read, it says that the report and what was learned are not known, and why.

- **A heading stands beside its text** where the column of the report has 860 px or more, and else above it, also in "What is new" and behind the report. In the report one of level 3 stays in view.
- **The contents** are the headings of the levels 2 and 3, the one being read marked. From 1320 px on they stand beside the report, else folded under its box.
- **A small number** is a footnote. A press or a resting pointer shows the source; one higher than the window scrolls. "Sources" at the end has them all, and each that has a number in the text leads back to the first.
- **Behind the report** stand Questions, Answers and Learned, each with its number: "3+" when more were not read, "not known" when none was. A question or answer has its whole title, as far as two lines hold it, and Learned its days. Questions that were not read count for each topic they may be of: all when the settings could not be read, and those of the same Project when a Schedule could not be read, has more than were read or is not in the settings. Each part has an address.
- **None of the three** is shown where the topic has no Schedule, no insight and no answer, read or named in its file, unless its questions are not known.

## Questions

A next time is "about" after the first, since a Question that fails is asked again. **A Question whose Task the Host refuses stops its Schedule**, since the Host asks that one again each time: the page says why. Correct it or rest it. Where the Questions of a Schedule could not be read, the row of its topic says so in place of the day.

## What belongs to a topic

- **A Question**: the topic that its file name gives, by the [rule of `reports`](../../reports/docs/ask-a-question.md). A Schedule whose Questions are not known, or that has none, stands at the topic of its own name.
- **An insight and the note**: the [file of learning](files-of-learning.md), which also gives the title.
- **An answer**, the first that holds: the topic whose file names its Work in `answers`, of the Project of the answer where it has one; that of the Question in use of its Project with its title; the `topic` of `research.list`, unless that is a Schedule in use of its Project with Questions of other topics. Else it stands under "Other answers". The Questions of a paused or deleted Schedule are not read, so they place no answer. The Host gives the first 200 characters of a title: Questions of different topics that are the same up to there place none either.

What has no Project stands under "No project", but for an answer that a file of learning names. The page reads the last 100 answers and says when there are older ones.
