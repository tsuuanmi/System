---
summary: How to write a quotation and read the result of its check
covers: [packages/verification/src/citations.ts, packages/verification/src/index.ts]
related: ["[[packages/work/README]]"]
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

## Read the result

The block behind the text begins with `Citation check` and gives the verdict, the counts and a line for each passage or address. No other record has the verdict.

- `pass`: at least one quotation, and every one found.
- `fail`: a quotation is absent on an opened page that can prove it.
- `no verdict`: none is absent, but there is no quotation, or one is without a source, not opened or beyond the limits.

`[<step id>:<n>]` is the label of a passage: `n` counts all passages of the text from 1. A quotation is found when each of its passages is. The nearest words of the page may follow an absent one.
