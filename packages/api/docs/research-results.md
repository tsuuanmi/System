---
summary: What each field of a research result means, and why one is missing
covers: [packages/research/src/results.ts]
related: ["[[packages/research/README]]", "[[packages/api/docs/operations]]"]
---
# A research result

Part of [api](../README.md). Code: `packages/research/src/results.ts`. `research.list` and `research.show` read the fields off the Work's record, its Task and its final text. The [`research`](../../research/README.md) row keeps those of an ended Work, whenever it ended. The whole final text is the Artifact `result`.

| Field | What it says |
| --- | --- |
| `topic` | The [Schedule](../../schedule/README.md) that asked, or the Topic whose Question the [`reports`](../../reports/README.md) command asked. Absent for a Work submitted another way |
| `answeredBy` | The Workers whose report or idea steps succeeded |
| `outcome` | Of `research` from version 11: `change needed`, `no change needed` or `cannot tell`, from the line `Decision: ...` |
| `points` | Of `research` from version 11: `found`, `asked` and `missing`, the name of each point not found, from the line `Evidence: <n> of <m> found; missing: <point>; <point>` |
| `conclusion` | The prose before the `Evidence:` line or the next section, without the line that gave `outcome` |
| `evidence`, `missing` | Of every other result: `found`, `partly found` or `not found`, and what the `Evidence:` line says beside the last two. Absent without such a line in English, and when words follow `found` |
| `findings` | [The proposals of a Worker](#findings), not facts |
| `citations` | One for each passage of a quotation: `quote`, `source` and `state` |
| `handled` | The mark `research.change` or `research.record` made |
| `overdue` | It succeeded, has no mark, and has waited longer than the row's `overdueDays`. A replay never is |
| `note` | Why fields are missing: it succeeded and gives no finding that could be read, or only a line that ends in a colon, or a text of the Work could not be read ([when](../../research/docs/results.md)) |

The list cuts the `conclusion` to 400 characters, and the names of the missing points together too, so it can give fewer of them. Of `findings` and `citations` it gives the numbers.

The `state` of a citation is what the last citation check says: `found`, `not found`, `not opened` (with the `reason`), or `unchecked` where it does not name the passage, as up to version 4 of `citations`. **`found` says that the words are on the page, not that the claim follows from them.**

## Findings

They are the items and paragraphs of the section headed `Findings`, the first of the shallowest level. A heading with no further words comes before one with more.

- What is indented under an item belongs to it. Another paragraph below a list is one of its own.
- A heading with nothing below it but quotations and `Source:` lines is one, and so is a numbered one over a list.
- A paragraph that only leads into a list, and what stands inside a code fence, is none.
- A sentence that nothing should change counts as one; a statement that the Host left out does not.

## A line that gives no field

An absent `outcome` or `points` says only that its line could not be read; the Work is not worse for it. The line then stays in the `conclusion`, where that reaches it. Each of the two lines must have exactly the form above, with an empty line or the end of the text after it. `Decision:` is the first line, under any title. `points` is absent too when:

- the `Evidence:` line does not stand after the support and before the next heading, in any form of a heading: a `#` after spaces, or a line of `=` or `-` below a text, also below an item of a list;
- another line there begins with `Evidence:`;
- `found` and the names do not add up to `asked`, which is from 1 to 999;
- a mark in the names can be emphasis or half a code span. `src/**`, `**/*.ts` and `waiting_age` are given; `**cost**` and `**/etc/**` are not.
