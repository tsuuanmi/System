---
summary: How to write a quotation, read the result of its check, and see why words were not found
covers: [packages/verification/src/citations.ts, packages/verification/src/index.ts]
related: ["[[packages/verification/docs/open-a-page]]", "[[packages/work/README]]"]
---
# Citations

Part of [verification](../README.md). The check shows that the words are on the page. It does not judge whether the claim follows from them.

## Write a quotation

```markdown
> Supporting words from
> the opened page.

Source: https://example.org/page
```

- Lines that follow each other and begin with `>` are one passage. An empty `>` line separates two passages of one quotation.
- `Source:` follows after at most one empty line. Quotations share the `Source:` after the last, unless prose or a second empty line parts them.
- A closed code fence holds no quotation, unless it is the whole text or its quotation has a `Source:` with an address.
- One check reads at most 40 quotations and 20 addresses.

## The three Workers

Which step runs them is in [work](../../work/workflows/research.yml).

- `citations.note` returns the text with the result behind it, and succeeds also with `fail`.
- `citations.gate` does the same, but a `fail` fails the step. No Workflow file names it: it serves stored Works that pinned it.
- `citations.quote` puts the found passages of the checked texts in place of their labels.

## Read the result

The block behind the text begins with `Citation check` and gives the verdict, the counts and a line for each passage or address. No other record has the verdict.

- `pass`: at least one quotation, and every one found.
- `fail`: a quotation is absent on an opened page that can prove it.
- `no verdict`: none is absent, but there is no quotation, or one is without a source, [not opened](open-a-page.md#not-opened) or beyond the limits.

`[<step id>:<n>]` is the label of a passage: `n` counts all passages of the text from 1. A quotation is found when each of its passages is. The nearest words of the page may follow an absent one.

## What `citations.quote` does with a label

- A quotation line with labels is replaced by those passages, with their `Source:` lines. What stands beside the labels on that line is dropped.
- A quotation of the text's own counts only when its words and address are those of a found passage. Otherwise it is treated as a wrong label.
- A wrong label is left out. When no found passage stands with it, the statement directly above, up to a blank line, gives way to a line that says so and names the labels. A heading, a table row, a code fence and a line that ends in a colon stay.
- A text that keeps no passage fails the step when the checks had found any.

## When words count as found

All words of a passage must stand on the page together, with nothing dropped between them. White space, the form of quotation marks and the marks `` ` ``, `*`, `|`, `[` and `]` do not count. Case, dashes and `_` do. Digits written side by side must stand so on the page: `35` is not found in two cells `3` and `5`.

A letter with its marks matches in composed and in decomposed form. With more than 30 combining marks on it, only the same spelling is sure to match: the check orders marks in groups of 30, so that its time follows the size of the text.

A match does not begin or end inside a word or a number: `5% of patients` is not found in `45% of patients`. A match may begin or end at an HTML element, also inside a word.

A passage that is absent as written is looked for again without a pair of double quotation marks around it, its `<br>` tags, and its closing punctuation where the page too has a mark or a break.

All passages of one check share one bound on searching. What is not decided within it is `not opened`.
