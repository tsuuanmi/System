---
summary: How to write a quotation that a program can check
covers: [packages/verification/src/citations.ts, packages/verification/src/index.ts]
---
# Citations

What to do with the result: [Read a citation check](../../../docs/operations/ask-for-research.md#read-the-answer).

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
