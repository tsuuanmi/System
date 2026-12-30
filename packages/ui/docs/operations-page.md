---
summary: The form of the files of the products in use, which the page Operations reads
covers: [packages/ui/src/operations.ts, packages/ui/src/page/script/operations.js, packages/ui/src/page/style/operations.css]
---
# Operations

Part of [ui](../README.md). The page shows whether a product in use keeps its limits. A program outside the Host measures each product, once a day, and writes one file; the page only reads it. Without the setting `schedules` no file is read, and the page says that what is measured is not known.

A limit on the page links to the task `broken-limit-<id>` where the work list of the Project has one that the page shows.

## The files of a product

`<Host home>/projects/<project>/operations/<product>.yml`, in YAML or JSON. Write it whole and put it in place by a rename.

| Key | Holds |
| --- | --- |
| `product` | The name of the file without `.yml` |
| `title` | The name that is shown |
| `stage` | `research`, `development` or `operations` |
| `updated` | When its numbers were measured, an ISO time |
| `next` | May be left out: when the next measurement is due, an ISO time |
| `failed` | Only where the latest measurement failed: when, an ISO time. The rest stays that of the last good one, which has no `failed` |
| `measures` | At most 50, each as below |
| `stops` | May be left out: at most 20 of `title`, a place, and `count`, how many tasks it stopped in the last week, a whole number of 0 or more |
| `perWriting` | May be left out: at most 20 of `title`, a kind of work, and `value`, a number of 0 or more: all that its tasks cost, with their reviews, their repairs and the tasks that failed, divided by what the first writing of the merged ones cost |

| Key of a measure | Holds |
| --- | --- |
| `id` | Lower-case letters, digits and single hyphens, once in a file |
| `title` | What is limited |
| `unit` | A text, which may be empty |
| `min` or `max` | The limit, a number: exactly one of the two |
| `value` | A number, or `null` where it is not known |
| `how` | May be left out: what is counted |
| `why` | May be left out: why the value is not known |
| `history` | May be left out: at most 400 pairs of a day, `2026-12-29`, and a number or `null`. Of a day that is there twice the last pair counts |

A key that may be left out is left out, not empty text or `null`: `"why": null` is a wrong field. Any other key is passed over. Which file is left out whole, and how many of a Project are read: as with [the files of learning](files-of-learning.md).
