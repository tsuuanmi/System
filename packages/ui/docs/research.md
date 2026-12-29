---
summary: What the page Research shows, and the form of the files of learning
covers: [packages/ui/src/learning.ts, packages/ui/src/page/script/research.js, packages/ui/src/page/script/schedules.js, packages/ui/src/page/script/answer.js, packages/ui/src/page/style/research.css, packages/ui/src/page/style/answer.css]
---
# Research

Part of [ui](../README.md). The page is divided by Project, and in each by topic. A topic shows what its answers taught, its Questions as they come next, and its answers; with none chosen stand the newest insights of all. A Worker wrote the answers, with words of websites: HTML is shown as letters, and the address of a link is always seen. Without the setting `schedules` there are no insights, cadences or Questions.

A next time is "about" after the first, since a Question that fails is asked again. **A Question whose Task the Host refuses stops its Schedule**, since the Host asks that one again each time: the page says why. Correct it or rest it. Where the Questions of a Schedule could not be read, the row of its topic says so and gives no next time.

## What belongs to a topic

- **A Question**: the topic that its file name gives, by the [rule of `reports`](../../reports/docs/ask-a-question.md). A Schedule whose Questions are not known, or that has none, stands at the topic of its own name.
- **An insight and the note**: the file of learning, which also gives the title.
- **An answer**, the first that holds: the topic whose file names its Work in `answers`; that of the Question in use of its Project with its title; the `topic` of `research.list`, unless that is a Schedule in use of its Project with Questions of other topics. Else it stands under "Without a topic". The Questions of a paused or deleted Schedule are not read, so they place no answer. The Host gives the first 200 characters of a title: Questions of different topics that are the same up to there place none either.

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
| `note` | Markdown: headings, lists, quotations, bold, tables of at most 3 columns, and footnotes, `[^1]` with a line `[^1]: <text or link>` |

A file over 1 MiB, one that is a link, does not parse or has a wrong field is left out whole, and Research says why. At most 200 files are read. A file that only names a Topic has `topic` and `title`, and may have `answers`: the other four are then all left out.
