---
summary: What each field of a research result means, and why one is missing
covers: [packages/research/src/results.ts]
related: ["[[packages/research/README]]", "[[packages/api/docs/operations]]"]
---
# A research result

Part of [api](../README.md). `research.list` and `research.show` read these fields off the Work's record, its Task and its final text, which is whole in the Artifact `result`.

| Field | What it says |
| --- | --- |
| `topic` | The `topic` the Work was submitted with. Else the [Schedule](../../schedule/README.md) or the Topic of a [`reports`](../../reports/README.md) command that asked, by the key. Absent when neither names one |
| `answeredBy` | The Workers whose report or idea steps succeeded |
| `outcome` | `change needed`, `no change needed` or `cannot tell`, from the line `Decision: ...` |
| `points` | `found`, `asked` and `missing`, from the line `Evidence: <n> of <m> found; missing: <point>; <point>` |
| `evidence`, `missing` | For a result whose form has no `points`: `found`, `partly found` or `not found`, and what is missing |
| `conclusion` | The prose before the `Evidence:` line or the next section |
| `findings` | The proposals of a Worker, not facts: the items and paragraphs of the section headed `Findings` |
| `citations` | One for each passage of a quotation: `quote`, `source` and `state` |
| `handled` | The [mark](../../research/docs/results.md#the-mark): when the result was marked as handled, what became of it, and a note where one was given |
| `overdue` | It succeeded, has no mark, and has waited longer than the row's `overdueDays` |
| `note` | Why fields are missing ([when](../../research/docs/results.md)) |

`research.list` cuts the `conclusion`, and gives only the numbers of `findings` and `citations`.

The `state` of a citation is `found`, `not found`, `not opened` (with the `reason`), or `unchecked` where the check does not name the passage. **`found` says that the words are on the page, not that the claim follows from them.**

## A line that gives no field

An absent `outcome` or `points` says only that its line could not be read; the Work is not worse for it. Read the `conclusion` or the Artifact then. A line is read only in exactly the form above, each followed by an empty line or the end, and `Decision:` first.
