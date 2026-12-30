---
summary: What the page Operations shows, and the form of the files of the products in use
covers: [packages/ui/src/operations.ts, packages/ui/src/page/script/operations.js, packages/ui/src/page/style/operations.css]
---
# Operations

Part of [ui](../README.md). The page shows whether a product in use keeps its limits. A program outside the Host measures each product, once a day, and writes one file; the page only reads it. Without the setting `schedules` no file is read, and the page says that what is measured is not known.

## The list

- **Measured**: a row for each product, with one fact: "Not measured" where the latest measurement failed, was missed or is [too old](#a-product), else "3 of 11 broken", both in the colour of a fault, else "2 not known", else "All 11 kept". Products with a broken limit stand first.
- **Not measured**: the other Projects. One whose file was left out is not among them: the file is named with the reason, as [Research](research.md) names those of learning.

Without any file one sentence says that no product is measured yet.

## A product

It stands beside the list, until you choose one the first. In one column it has its own page, `#operations?product=<project>/<product>`, which names its Project unless the title does.

- **When it was measured**, and when it is next. In the colour of a fault, the first of these that is true:
  - `failed` is there: "The measurement at 06:00 failed. These numbers are from 06:00, 14 Jan".
  - `next` is over an hour ago: "The measurement due at 06:00 was missed", with the same second sentence.
  - `next` is not there and `updated` is over 26 hours ago: "Not measured since 06:00, 14 Jan".
- **Bottleneck this week**, where the file has stops: the place that stops the most tasks, and its count among all stops, "12 of 25". All that share the first place are named, "9 of 22 each". Without a count above 0 there is no row.
- **Its stage**, marked among Research, Development and Operations. Each is a link to its page, Development to Tasks.
- **Its limits**: the broken ones, then those without a value, then those kept. A value that is equal to its limit is kept. A press on one shows what is counted, why it is not known and the values of the last 14 days in its file, where there are two or more. It links to the task `broken-limit-<id>` where the work list of the Project has one that the page shows.
- **Where tasks stopped**, where the file has any.
- **Spent for each $1 of writing**, where the file has `perWriting`: a row for each kind of work, the highest first, with the value as the file has it, "3.7 USD".

## The files of a product

`<Host home>/projects/<project>/operations/<product>.yml`, in YAML or JSON. Write it whole and put it in place by a rename.

```json
{
  "product": "example",
  "title": "Example",
  "stage": "operations",
  "updated": "2026-12-29T14:25:41.956Z",
  "next": "2026-12-30T14:25:00Z",
  "measures": [
    {
      "id": "merged", "title": "Tasks done", "unit": "%", "min": 85, "value": 82.7,
      "how": "Merged tasks among those given",
      "history": [["2026-12-28", 84], ["2026-12-29", 82.7]]
    },
    {
      "id": "missed", "title": "Runs missed", "unit": "", "max": 0, "value": null,
      "why": "the record is younger than the window"
    }
  ],
  "stops": [{ "title": "First review", "count": 10 }],
  "perWriting": [{ "title": "Features", "value": 3.7 }]
}
```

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
