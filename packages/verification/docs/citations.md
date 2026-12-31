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

**Papers of PubMed Central.** When the page of a paper, `https://pmc.ncbi.nlm.nih.gov/articles/PMC<digits>/` or `https://www.ncbi.nlm.nih.gov/pmc/articles/PMC<digits>/`, answers with a browser check, the check reads the paper from E-utilities, the service of NCBI for programs. Cite the page as usual. A passage is found across formatting inside a sentence, such as italics, a superscript, a link or a reference mark, whose own words count: write `both groups [1]` as the page shows it. It is not found across two parts, such as a title and its text, two paragraphs or two table cells, nor across a formula, an image or an element with no words of its own, such as an empty link or reference mark; a space in bold or italics is no such element. A passage that is not in that text counts as not opened, never as not found, as the web page can show more. A paper that the service gives without its body text stays "browser check". The checks of one Host share the limit of the service, three requests a second.

**Superscripts and subscripts.** A passage that runs across a superscript or a subscript between two digits, or in a paper across a reference mark, is not found unless it has a space or a bracket of its own there: for 10<sup>6</sup> write `10 6`, not `106`. A passage can begin and end at any formatting, so one cut before an exponent, `10` from 10<sup>6</sup>, is found: whether the words then still say what the page says is for a reader to see.

In a PDF the same holds for a digit beside a raised or lowered digit, told by the place and height of the words that `pdftotext` gives. A wrong number can still be found there where these do not tell: `pdftotext` can give a digit raised in the full size as one word with the digit before it, and the places may be missing or, in a PDF of many hundred pages, be read for the first part only.

The report names each page that was not opened, with the reason.
