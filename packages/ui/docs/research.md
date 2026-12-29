---
summary: What the page Research shows, and the form of the files of learning
covers: [packages/ui/src/learning.ts, packages/ui/src/page/script/research.js, packages/ui/src/page/script/schedules.js, packages/ui/src/page/script/answer.js, packages/ui/src/page/style/research.css, packages/ui/src/page/style/answer.css]
---
# Research

Part of [ui](../README.md). The page shows what the answers taught, the Questions as they come next, and the answers. A Worker wrote those, with words of websites: HTML is shown as letters, and the address of a link is always seen. Without the setting `schedules` there are no insights, cadences or Questions.

A next time is "about" after the first, since a Question that fails is asked again. **A Question whose Task the Host refuses stops its Schedule**, since the Host asks that one again each time: the page says why. Correct it or rest it.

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

A file over 1 MiB, one that is a link, does not parse or has a wrong field is left out whole, and Research says why. At most 200 files of each Project are read.
