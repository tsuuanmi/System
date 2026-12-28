---
summary: How a report writes a quotation, which Worker checks it, and how to read the result
covers: [packages/verification/src/citations.ts, packages/verification/src/index.ts]
related: ["[[packages/verification/docs/open-a-page]]", "[[packages/verification/docs/match-a-quotation]]", "[[packages/work/README]]"]
---
# Citations

Part of [verification](../README.md). Code: `src/citations.ts`. The check shows that the words are on the page. It does not judge whether the claim follows from them.

## Write a quotation

```markdown
> Supporting words from
> the opened page.

Source: https://example.org/page
```

- Lines that follow each other and begin with `>` are one passage, joined by a space. An empty `>` line separates two passages of one quotation.
- `Source:` follows after at most one empty line. Quotations with at most one empty line between them share the `Source:` after the last. Prose or a second empty line ends the run, and a quotation without a source stays without one.
- Only the first HTTP(S) address on the line counts. It ends before white space, `<`, `>`, `[`, `]` or `"`, and closing punctuation is taken off as in a GitHub link.
- A closed code fence holds no quotation, unless it is the whole text, or a line in it begins with `>` and a `Source:` line with an address ends that paragraph.
- One check reads at most 40 quotations and 20 addresses.

## The three Workers

They have the runtime `citations`, offer every tier and use no model. Which step runs them is in [work](../../work/README.md#investigate-and-research).

| Worker | Reads | Does |
| --- | --- | --- |
| `citations.note` | The first text; the others only for what an earlier check found | Returns the text with the result behind it. Succeeds also with `fail` |
| `citations.gate` | The first text | The same, but a `fail` fails the step, with the counts and the first absent quotation |
| `citations.quote` | A text with labels, and the checked texts | Puts the found passages in place of their labels. Opens no page |

## Read the result

```text
---
Citation check (citations, version 6) of step <step id>, sha256 <hash>: <pass | fail | no verdict>
<n> quotations: <a> found, <b> not found, <c> not opened, <d> without a source.
- found: [<step id>:<n>] "<first words, at most 80 characters>"
- not found: [<step id>:<n>] "<words, at most 200 characters>" at <address>[ (redirected to <final address>)][; nearest on the page: "<words>"[ (the quotation goes on, and its further words differ from the page)]]
- not opened: <address> (<reason>)
The passages not found or not opened here were found by an earlier citation check of this Work.
This check shows the words are on the page, not that the report's claim follows from them.
```

| Verdict | When |
| --- | --- |
| `pass` | At least one quotation, and every one found |
| `fail` | A quotation is absent on an opened page that can prove it |
| `no verdict` | None is absent, but there is no quotation, or one is without a source, not opened or beyond the limits |

`[<step id>:<n>]` is the label of a passage: `n` counts all passages of the text from 1. A quotation is found when each of its passages is, in any order on the page. [Not opened](open-a-page.md) and [not found](match-a-quotation.md) have pages of their own. This block is the record of the Verdict; `work.show` has no field for it.

## What `citations.quote` does with a label

- A quotation line with labels is replaced by those passages, each as its report wrote it, with their `Source:` lines. What stands beside the labels on that line is dropped. Neighbours with one address share the line.
- Labels come only from the last result block of each checked text. A label for `x.report` is also read as `x`, and `x.citations` as `x.report`, when exactly one text fits.
- A quotation of the text's own counts when its words and address are those of a found passage. Otherwise it is treated as a wrong label.
- A wrong label is left out. When no found passage stands with it, the statement directly above gives way to a line that says a statement was left out and names the labels. That statement is all lines there up to a blank one, a whole list too. A heading, a table row, a code fence and a line that ends in a colon are never taken for it; then the line says that a passage was left out.
- Every other line is returned as written.
- A text that keeps no passage fails the step when the checks had found any. When they had found none, it succeeds.

A label can also stand in a list item (`- > words`), and a quotation line without a label can go on in lines without `>` when a `Source:` line ends them. The tests of `quote` in `tests/citations.test.ts` hold these forms.
