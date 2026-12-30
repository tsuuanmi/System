---
summary: The form of the files that hold what the answers on a Topic taught, and of the note in them
covers: [packages/ui/src/learning.ts]
related: ["[[packages/ui/docs/research]]", "[[docs/operations/research-notes]]"]
---
# The files of learning

Part of [ui](../README.md). `<Host home>/projects/<project>/learning/<topic>.yml` holds what the answers on one Topic taught. A pass outside the Host writes it, whole and by a rename; [`topic.add`](../../api/docs/projects-and-topics.md#add-one) makes one that only names a topic. The page writes none.

| Key | Holds |
| --- | --- |
| `topic` | The name of the file without `.yml` |
| `title` | The title of the Topic |
| `answers` | May be left out: the IDs of the Works whose answers belong to the Topic, at most 500 |
| `updated` | When it was written, an ISO time |
| `looked` | May be left out: when new results were last looked at, an ISO time, also where the report stayed as it was |
| `next` | May be left out: when they are looked at next, an ISO time |
| `work` | The ID of the Work that wrote it |
| `insights` | 0 to 3 of: `learned`, `why`, `do` (what to do, or `null`), `source` (an `https` address) and `since` (a day, `2026-01-14`) |
| `note` | Markdown: headings, lists, quotations, bold, tables, links and footnotes: [the forms](#the-forms-of-a-note) |

A file over 1 MiB, one that is a link, does not parse or has a wrong field is left out whole, and Research says why. At most 200 files of a Project are read. A file that only names a Topic has `topic` and `title`, and may have `answers`, `looked` and `next`: the other four are then all left out.

## The forms of a note

| Part | Its form |
| --- | --- |
| The box at the top | A callout at the beginning, `> [!summary] Conclusion`, with its lines after `>`. Else what stands under the first heading, or before it |
| A heading | `##` and `###` are in the contents, deeper ones are not. `#` counts as `##` |
| A table | Any number of columns; a wide one scrolls in its frame |
| A footnote | `[^1]` in the text, and a line `[^1]: [title](https address), opened 2026-12-29`. The words before the day may be in any language |

A footnote of another form shows its text and its link as they stand. The numbers follow the order of the lines of the footnotes. A backslash before a sign of punctuation is not shown, except in code: `\$` reads "$", also in an answer.
