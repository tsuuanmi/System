---
summary: When the words of a quotation count as found on a page, and why near words do not
covers: [packages/verification/src/citations.ts]
related: ["[[packages/verification/docs/citations]]", "[[packages/verification/docs/open-a-page]]"]
---
# Match a quotation

Part of [verification](../README.md). Code: `src/citations.ts`. A passage is found only when all its words stand on the page together, in one text. Nothing may be dropped between them. A match in the page text counts, and for a passage of several words one in the body as served too.

## What does not count

Before both sides are compared:

- characters are composed (NFC), and curly quotation marks become straight ones;
- white space, invisible format characters, backticks, `*`, `|`, `[` and `]` are removed.

A passage also matches with the Markdown marker at the start of each line taken off (`1.`, `-`, `#`), and with `[words](address)` read as `words`. Case, dashes and every other character count exactly.

## Where a match may begin and end

- **Not inside a word or a number.** `5% of patients` is not found in `45% of patients` or `4.5% of patients`, nor `effective` in `ineffective`. A letter beside a digit is an edge (`10` in `10mg`), and so is any place in a script without spaces, such as Chinese, Japanese or Thai.
- **At an HTML element it may**, whatever stands beside it: `We asked` is found in `<b>METHODS</b>We asked`.
- **Digits written side by side must stand so on the page.** `Deaths 35` is not found in the cells `Deaths`, `3` and `5`.

Two results of this are accepted. A word that an element cuts can match in part: `tension fell` in `<b>Hyper</b>tension fell`. And a year with its footnote number in plain text reads as a decimal: `in 2020` is not found in `in 2020.12 Then`.

## A second look

A passage that is absent as written is looked for again without these, and nothing else:

- one pair of double quotation marks around the whole passage;
- `<br>` tags, each read as a line break, unless one stands between two digits;
- the marks `.`, `,`, `;`, `:` and `…` it ends in, only in the text of the page, and only where a line break, the end or such marks and white space follow there. `the Pro plan.` is found in `the Pro plan, which`, not in `the Pro plan which`.

What is left must hold a letter or a digit.

## The nearest words

For the first 40 absent passages the `not found` line shows the nearest words of the page, when at least 70% of the words stand there in the same order. No nearest words does not prove that a quotation was invented: a jumbled copy of the words earlier on the page can hide the right place. The Verdict is the same either way.

## Limits

All passages of one check share one bound on searching, about 160 walks over a page of 8 MiB. What is not decided within it is `not opened` with the reason `search limit`, so many absent passages on one large page leave less for the pages after it.

The search runs in the process of the Host. On the worst pages of 8 MiB it held a loaded machine for 3 to 5 seconds, and the search for the nearest words for about 8.
