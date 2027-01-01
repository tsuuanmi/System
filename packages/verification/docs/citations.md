---
summary: How to write a quotation that a program can check
covers: [packages/verification/src/citations.ts, packages/verification/src/pdf-text.ts, packages/verification/src/quotations.ts, packages/verification/src/index.ts]
---
# Citations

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

## What a check reads

A check asks for each address once, without a login and without running scripts, and follows up to five redirects. It reads a PDF, JSON and what the server calls text, such as HTML, of up to 8 MiB, also when the server sends them compressed with `gzip`, `br` or `deflate`; the size is that of the decoded page. A site that refuses a program, with an error or a browser check, is not read another way, with one exception.

**Papers of PubMed Central.** When the page of a paper there answers with a browser check, the check reads the paper from NCBI's service for programs, so cite the page as usual, but a passage is not found across two parts, such as two paragraphs or table cells, nor across a formula or an image.

**Superscripts and subscripts.** Write `10 6` for 10<sup>6</sup>, not `106`, in a PDF too, as a passage does not join two digits across a superscript or a subscript; a passage cut just before an exponent is still found, and in a PDF even a wrong number can be.

The report names each page that was not opened, with the reason.
